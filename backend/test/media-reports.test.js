import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const itemId = '44f933ddf7e4bc28732da4b342224ff1';
const viewerId = 'd55a7fb733a64bf19e35919610990981';
const reportId = 'media-report-fixture-a';
const screenshot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+p0u0AAAAASUVORK5CYII=';
const url = '/api/community/reports';
const users = {
    admin: { Id: '17d34ecbddbd45cabe7ae97cb252b88c', Name: 'Administrator', Policy: { IsAdministrator: true } },
    viewer: { Id: viewerId, Name: 'Test viewer', Policy: { IsAdministrator: false } },
    other: { Id: '0b6c1f0e5d2a4c7f9e8d3b2a1c0f9e8d', Name: 'Other viewer', Policy: { IsAdministrator: false } }
};

function setup() {
    const upstreamCalls = [];
    const clock = { now: Date.UTC(2026, 11, 1) };
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        store: new Store(':memory:', () => clock.now),
        logger: false,
        fetch: async (address, options) => {
            const location = new URL(address);
            upstreamCalls.push({ location, options });
            if (location.pathname === '/Users/Me') {
                const role = options.headers.Authorization.match(/Token="(\w+)"/)?.[1];
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            if (location.pathname === `/Items/${itemId}`) {
                return Response.json({
                    Id: itemId, Type: 'Episode', Name: 'Pilot', SeriesName: 'Example show', ParentIndexNumber: 1, IndexNumber: 2
                });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = (method, path, role, payload) => app.inject({
        method, url: path, headers: role ? { authorization: `Bearer ${role}` } : {}, payload
    });
    return { app, call, upstreamCalls, clock };
}

test('media reports use the viewer-scoped Jellyfin item and keep the inbox and image bytes private', async t => {
    const { app, call, upstreamCalls } = setup();
    t.after(() => app.close());
    const payload = { id: reportId, itemId, message: 'Subtitles drift.', screenshots: [screenshot], title: 'Forged title' };
    assert.equal((await call('POST', url, undefined, payload)).statusCode, 401);
    assert.equal((await call('POST', url, 'viewer', payload)).statusCode, 201);
    const mediaRequest = upstreamCalls.find(({ location }) => location.pathname.startsWith('/Items/'));
    assert.equal(mediaRequest.location.searchParams.get('userId'), viewerId);
    assert.match(mediaRequest.options.headers.Authorization, /Token="viewer"/);
    assert.equal(mediaRequest.options.redirect, 'manual');
    assert.equal((await call('POST', url, 'viewer', payload)).statusCode, 200);
    assert.equal((await call('POST', url, 'viewer', { ...payload, message: 'Different description' })).statusCode, 409);
    assert.equal((await call('GET', url, 'viewer')).statusCode, 403);
    assert.equal((await call('GET', `${url}/${reportId}/screenshots/0`, 'other')).statusCode, 404);
    assert.equal((await call('GET', `${url}/${reportId}`, 'other')).statusCode, 404);
    assert.equal((await call('GET', `${url}/${reportId}/screenshots/0`, 'viewer')).statusCode, 200);
    const listed = await call('GET', url, 'admin');
    assert.equal(listed.headers['cache-control'], 'private, no-store');
    assert.deepEqual(listed.json().items.map(({ itemTitle, message, screenshotCount }) => ({ itemTitle, message, screenshotCount })), [
        { itemTitle: 'Example show · S01E02 · Pilot', message: 'Subtitles drift.', screenshotCount: 1 }
    ]);
    const attachment = await call('GET', `${url}/${reportId}/screenshots/0`, 'admin');
    assert.equal(attachment.headers['content-type'], 'image/png');
    assert.equal(attachment.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(attachment.rawPayload, Buffer.from(screenshot, 'base64'));
});

test('unavailable media and non-image attachments do not leave saved reports', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    const payload = { id: reportId, itemId, message: 'Playback issue' };
    const invalidImage = Buffer.from('<html>this is not a screenshot</html>').toString('base64');
    assert.equal((await call('POST', url, 'viewer', { ...payload, screenshots: [invalidImage] })).statusCode, 400);
    assert.equal((await call('POST', url, 'viewer', { ...payload, itemId: 'f'.repeat(32) })).statusCode, 404);
    assert.deepEqual((await call('GET', url, 'admin')).json(), { items: [], nextCursor: null });
});

test('reports become two-way tickets with statuses, replies and reporter unread badges', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    const update = (role, action, message) => call('POST', `${url}/${reportId}/updates`, role, { action, message });
    assert.equal((await call('POST', url, 'viewer', { id: reportId, itemId, message: 'Audio is out of sync.' })).statusCode, 201);
    assert.deepEqual((await call('GET', `${url}/summary`, 'admin')).json(), { unread: 0, open: 1 });
    assert.deepEqual((await call('GET', `${url}/summary`, 'viewer')).json(), { unread: 0, open: null });

    assert.equal((await update('viewer', 'fixed')).statusCode, 400);
    assert.equal((await update('other', 'reply', 'Me too')).statusCode, 404);
    assert.equal((await update('admin', 'ask')).statusCode, 400);
    assert.equal((await update('admin', 'ask', 'Which device were you using?')).json().status, 'waiting');
    assert.deepEqual((await call('GET', `${url}?status=open`, 'admin')).json().items, []);
    assert.equal((await call('GET', `${url}?status=bogus`, 'admin')).statusCode, 400);
    assert.deepEqual((await call('GET', `${url}/summary`, 'viewer')).json(), { unread: 1, open: null });
    const mine = (await call('GET', `${url}/mine`, 'viewer')).json().items;
    assert.deepEqual(mine.map(({ status, unread, replyCount }) => ({ status, unread, replyCount })),
        [{ status: 'waiting', unread: true, replyCount: 1 }]);

    const ticket = (await call('GET', `${url}/${reportId}`, 'viewer')).json();
    assert.deepEqual(ticket.actions, ['reply', 'cancel']);
    assert.deepEqual(ticket.events.map(({ authorName, fromAdmin, action, status, body }) => ({ authorName, fromAdmin, action, status, body })),
        [{ authorName: 'Administrator', fromAdmin: true, action: 'ask', status: 'waiting', body: 'Which device were you using?' }]);
    assert.deepEqual((await call('GET', `${url}/summary`, 'viewer')).json(), { unread: 0, open: null });

    assert.equal((await update('viewer', 'reply', 'The living room TV.')).json().status, 'open');
    assert.deepEqual((await call('GET', `${url}/summary`, 'viewer')).json(), { unread: 0, open: null });
    assert.equal((await update('admin', 'fixed', 'Replaced the file.')).json().status, 'fixed');
    assert.equal((await update('viewer', 'reply', 'Thanks')).statusCode, 409);
    assert.deepEqual((await call('GET', `${url}/${reportId}`, 'viewer')).json().actions, ['reopen']);
    assert.equal((await update('viewer', 'reopen')).statusCode, 400);
    assert.equal((await update('viewer', 'reopen', 'Still drifting after 20 minutes.')).json().status, 'open');
    assert.equal((await update('viewer', 'cancel')).json().status, 'closed');
    assert.deepEqual((await call('GET', `${url}/${reportId}`, 'admin')).json().actions, ['reply', 'reopen']);
    assert.deepEqual((await call('GET', `${url}?status=closed`, 'admin')).json().items.map(({ id }) => id), [reportId]);
});

test('reporters can reopen fixed reports for 14 days and closed screenshots are removed after 30 days', async t => {
    const { app, call, clock } = setup();
    t.after(() => app.close());
    const day = 24 * 60 * 60 * 1000;
    const update = (role, action, message) => call('POST', `${url}/${reportId}/updates`, role, { action, message });
    await call('POST', url, 'viewer', { id: reportId, itemId, message: 'Wrong episode.', screenshots: [screenshot] });
    await update('admin', 'fixed');
    clock.now += 15 * day;
    assert.deepEqual((await call('GET', `${url}/${reportId}`, 'viewer')).json().actions, []);
    assert.equal((await update('viewer', 'reopen', 'Still wrong.')).statusCode, 409);
    app.pruneMediaReportScreenshots();
    assert.equal((await call('GET', `${url}/${reportId}/screenshots/0`, 'admin')).statusCode, 200);
    clock.now += 16 * day;
    app.pruneMediaReportScreenshots();
    assert.equal((await call('GET', `${url}/${reportId}/screenshots/0`, 'admin')).statusCode, 404);
    const ticket = (await call('GET', `${url}/${reportId}`, 'admin')).json();
    assert.deepEqual({ screenshotCount: ticket.screenshotCount, screenshotsRemoved: ticket.screenshotsRemoved, message: ticket.message },
        { screenshotCount: 0, screenshotsRemoved: true, message: 'Wrong episode.' });
});
