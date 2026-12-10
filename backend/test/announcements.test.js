import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const url = '/api/community/announcements';
const users = {
    admin: { Id: '17d34ecbddbd45cabe7ae97cb252b88c', Name: 'Administrator', Policy: { IsAdministrator: true } },
    viewer: { Id: 'd55a7fb733a64bf19e35919610990981', Name: 'Test viewer', Policy: { IsAdministrator: false } },
    other: { Id: '0b6c1f0e5d2a4c7f9e8d3b2a1c0f9e8d', Name: 'Other viewer', Policy: { IsAdministrator: false } }
};

function setup() {
    const clock = { now: Date.UTC(2026, 11, 10) };
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        store: new Store(':memory:', () => clock.now),
        logger: false,
        fetch: async (address, options) => {
            if (new URL(address).pathname === '/Users/Me') {
                const role = options.headers.Authorization.match(/Token="(\w+)"/)?.[1];
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = async (method, path, role, payload) => {
        const response = await app.inject({ method, url: path, headers: role ? { authorization: `Bearer ${role}` } : {}, payload });
        return { status: response.statusCode, body: response.body ? response.json() : null };
    };
    return { app, call, clock };
}

const reports = { title: 'New: report a problem', body: 'Use the menu on any title.\nReplies show under My reports.', action: 'my-reports' };

test('each person sees the announcement once, on any device', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement, null);

    const created = await call('POST', url, 'admin', reports);
    assert.equal(created.status, 201);
    const { id } = created.body.announcement;
    assert.deepEqual(created.body.announcement.button, { action: 'my-reports', label: 'Show me', path: '#/my-reports' });

    // The author does not get their own popup.
    assert.equal((await call('GET', `${url}/current`, 'admin')).body.announcement, null);

    const shown = (await call('GET', `${url}/current`, 'viewer')).body.announcement;
    assert.equal(shown.id, id);
    assert.equal(shown.body, reports.body);
    assert.equal((await call('PUT', `${url}/${id}/dismiss`, 'viewer')).status, 200);
    assert.equal((await call('PUT', `${url}/${id}/dismiss`, 'viewer')).status, 200);
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement, null);
    assert.equal((await call('GET', `${url}/current`, 'other')).body.announcement.id, id);

    const admin = (await call('GET', `${url}/admin`, 'admin')).body;
    assert.equal(admin.announcement.id, id);
    assert.deepEqual(admin.people, [
        { name: 'Administrator', seen: true }, { name: 'Other viewer', seen: false }, { name: 'Test viewer', seen: true }
    ]);
});

test('unseen announcements queue oldest first, and ending one skips it', async t => {
    const { app, call, clock } = setup();
    t.after(() => app.close());
    const first = (await call('POST', url, 'admin', reports)).body.announcement;
    await call('PUT', `${url}/${first.id}/dismiss`, 'viewer');
    clock.now += 1000;
    const second = (await call('POST', url, 'admin', { title: 'Another', body: 'Second news', action: 'none' })).body.announcement;
    assert.equal(second.button, null);
    // Someone who saw the first only gets the second; someone who saw neither gets both, in order.
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement.id, second.id);
    assert.equal((await call('GET', `${url}/current`, 'other')).body.announcement.id, first.id);
    await call('PUT', `${url}/${first.id}/dismiss`, 'other');
    assert.equal((await call('GET', `${url}/current`, 'other')).body.announcement.id, second.id);
    await call('PUT', `${url}/${second.id}/dismiss`, 'other');
    assert.equal((await call('GET', `${url}/current`, 'other')).body.announcement, null);
    // The admin panel follows the newest one.
    assert.equal((await call('GET', `${url}/admin`, 'admin')).body.announcement.id, second.id);
    assert.equal((await call('POST', `${url}/${second.id}/end`, 'admin')).status, 200);
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement, null);
    assert.equal((await call('GET', `${url}/admin`, 'admin')).body.announcement.id, first.id);
    assert.equal((await call('POST', `${url}/${first.id}/end`, 'admin')).status, 200);
    assert.equal((await call('GET', `${url}/admin`, 'admin')).body.announcement, null);
});

test('announcements older than 30 days are no longer shown', async t => {
    const { app, call, clock } = setup();
    t.after(() => app.close());
    const old = (await call('POST', url, 'admin', reports)).body.announcement;
    clock.now += 31 * 86400000;
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement, null);
    const fresh = (await call('POST', url, 'admin', { title: 'Fresh', body: 'New', action: 'none' })).body.announcement;
    assert.notEqual(fresh.id, old.id);
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement.id, fresh.id);
});

test('only administrators publish, and input is checked', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    assert.equal((await call('GET', `${url}/current`)).status, 401);
    assert.equal((await call('POST', url, 'viewer', reports)).status, 403);
    assert.equal((await call('GET', `${url}/admin`, 'viewer')).status, 403);
    assert.equal((await call('POST', url, 'admin', { ...reports, title: ' ' })).status, 400);
    assert.equal((await call('POST', url, 'admin', { ...reports, body: 'x'.repeat(601) })).status, 400);
    assert.equal((await call('POST', url, 'admin', { ...reports, action: 'javascript:alert(1)' })).status, 400);
    assert.equal((await call('POST', url, 'admin', { ...reports, action: 'toString' })).status, 400);
    const { id } = (await call('POST', url, 'admin', reports)).body.announcement;
    assert.equal((await call('POST', `${url}/${id}/end`, 'viewer')).status, 403);
    assert.equal((await call('PUT', `${url}/00000000-0000-0000-0000-000000000000/dismiss`, 'viewer')).status, 404);
    assert.equal((await call('PUT', `${url}/not-an-id/dismiss`, 'viewer')).status, 404);
});

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+p0u0AAAAASUVORK5CYII=';

test('announcements can carry screenshots and their own button labels', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    const created = await call('POST', url, 'admin', { ...reports, buttonLabel: 'Ukaž mi to', closeLabel: 'Rozumím', images: [png, png] });
    assert.equal(created.status, 201);
    const shown = (await call('GET', `${url}/current`, 'viewer')).body.announcement;
    assert.equal(shown.button.label, 'Ukaž mi to');
    assert.equal(shown.closeLabel, 'Rozumím');
    assert.deepEqual(shown.images, [`${url}/${shown.id}/images/0`, `${url}/${shown.id}/images/1`]);
    const image = await app.inject({ method: 'GET', url: shown.images[1], headers: { authorization: 'Bearer viewer' } });
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.equal(image.rawPayload.toString('base64'), png);
    assert.equal((await call('GET', `${url}/${shown.id}/images/2`, 'viewer')).status, 404);
    assert.equal((await call('GET', shown.images[0])).status, 401);

    const plain = (await call('POST', url, 'admin', reports)).body.announcement;
    assert.equal(plain.closeLabel, 'Got it');
    assert.deepEqual(plain.images, []);
    assert.equal((await call('POST', url, 'admin', { ...reports, images: [png, png, png, png] })).status, 400);
    assert.equal((await call('POST', url, 'admin', { ...reports, images: ['PHN2Zz48L3N2Zz4='] })).status, 400);
    assert.equal((await call('POST', url, 'admin', { ...reports, buttonLabel: 'x'.repeat(31) })).status, 400);
});
