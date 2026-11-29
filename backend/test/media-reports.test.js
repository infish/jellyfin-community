import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';

const itemId = '44f933ddf7e4bc28732da4b342224ff1';
const viewerId = 'd55a7fb733a64bf19e35919610990981';
const reportId = 'media-report-fixture-a';
const screenshot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+p0u0AAAAASUVORK5CYII=';
const url = '/api/community/reports';

function setup() {
    const upstreamCalls = [];
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        logger: false,
        fetch: async (address, options) => {
            const location = new URL(address);
            upstreamCalls.push({ location, options });
            if (location.pathname === '/Users/Me') {
                const isAdmin = options.headers.Authorization.includes('Token="admin"');
                return Response.json({
                    Id: isAdmin ? '17d34ecbddbd45cabe7ae97cb252b88c' : viewerId,
                    Name: isAdmin ? 'Administrator' : 'Test viewer',
                    Policy: { IsAdministrator: isAdmin }
                });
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
    return { app, call, upstreamCalls };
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
    assert.equal((await call('GET', `${url}/${reportId}/screenshots/0`, 'viewer')).statusCode, 403);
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
