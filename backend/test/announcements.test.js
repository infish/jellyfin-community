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

test('publishing replaces the old announcement and ending stops it', async t => {
    const { app, call, clock } = setup();
    t.after(() => app.close());
    const first = (await call('POST', url, 'admin', reports)).body.announcement;
    await call('PUT', `${url}/${first.id}/dismiss`, 'viewer');
    clock.now += 1000;
    const second = (await call('POST', url, 'admin', { title: 'Another', body: 'Second news', action: 'none' })).body.announcement;
    assert.equal(second.button, null);
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement.id, second.id);
    assert.equal((await call('POST', `${url}/${second.id}/end`, 'admin')).status, 200);
    assert.equal((await call('GET', `${url}/current`, 'viewer')).body.announcement, null);
    assert.equal((await call('GET', `${url}/admin`, 'admin')).body.announcement, null);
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
