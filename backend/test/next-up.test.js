import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const users = {
    alice: { Id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', Name: 'Alice', Policy: { IsAdministrator: false } },
    bob: { Id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', Name: 'Bob', Policy: { IsAdministrator: false } }
};
const series = id => id.repeat(32);
const episode = id => `e${id}`.padEnd(32, '0');
const nextUpItem = (s, e) => ({ Id: episode(e), SeriesId: series(s), Type: 'Episode' });

function setup({ nextUp, failMe = false } = {}) {
    const state = { nextUp: nextUp || {}, seen: [], meCalls: 0 };
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        store: new Store(':memory:'),
        logger: false,
        fetch: async (address, options) => {
            const url = new URL(address);
            const role = (options.headers.Authorization || options.headers.authorization || options.headers['x-emby-token'] || '')
                .match(/(?:Token="|^)(\w+)"?$/)?.[1] || url.searchParams.get('api_key');
            if (url.pathname === '/Users/Me') {
                state.meCalls++;
                if (failMe) throw new Error('Jellyfin down');
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            if (url.pathname === '/Shows/NextUp') {
                state.seen.push(url);
                if (!users[role]) return new Response('nope', { status: 401 });
                const all = state.nextUp[role] || [];
                const limit = Number(url.searchParams.get('Limit') || url.searchParams.get('limit')) || all.length;
                return Response.json({ Items: all.slice(0, limit), TotalRecordCount: all.length, StartIndex: 0 });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = async (method, url, role, payload) => {
        const response = await app.inject({ method, url, headers: role ? { authorization: `MediaBrowser Client="Web", Token="${role}"` } : {}, payload });
        return { status: response.statusCode, body: (() => { try { return JSON.parse(response.body); } catch { return null; } })(), raw: response.body };
    };
    return { app, call, state };
}

test('a hidden show disappears from Next Up only for that person', async t => {
    const both = [nextUpItem('1', '1'), nextUpItem('2', '2'), nextUpItem('3', '3')];
    const { app, call, state } = setup({ nextUp: { alice: both, bob: both } });
    t.after(() => app.close());

    assert.equal((await call('GET', '/Shows/NextUp?Limit=2', 'alice')).body.Items.length, 2);
    assert.equal((await call('POST', '/api/community/next-up/hidden', 'alice', { seriesId: series('1'), episodeId: episode('1') })).status, 200);

    const alice = (await call('GET', '/Shows/NextUp?Limit=2', 'alice')).body;
    // Still a full row of 2: one extra was asked for, then the hidden show was removed.
    assert.deepEqual(alice.Items.map(item => item.SeriesId), [series('2'), series('3')]);
    assert.equal(state.seen.at(-1).searchParams.get('Limit'), '3');
    assert.equal(alice.TotalRecordCount, 2);

    const bob = (await call('GET', '/Shows/NextUp?Limit=2', 'bob')).body;
    assert.deepEqual(bob.Items.map(item => item.SeriesId), [series('1'), series('2')]);
});

test('the show comes back when Next Up moves on to another episode', async t => {
    const { app, call, state } = setup({ nextUp: { alice: [nextUpItem('1', '1'), nextUpItem('2', '2')] } });
    t.after(() => app.close());
    await call('POST', '/api/community/next-up/hidden', 'alice', { seriesId: series('1'), episodeId: episode('1') });
    assert.deepEqual((await call('GET', '/Shows/NextUp', 'alice')).body.Items.map(item => item.SeriesId), [series('2')]);

    // Alice watches episode 1 after all; Jellyfin now suggests episode 4 of the same show.
    state.nextUp.alice = [nextUpItem('1', '4'), nextUpItem('2', '2')];
    assert.deepEqual((await call('GET', '/Shows/NextUp', 'alice')).body.Items.map(item => item.SeriesId), [series('1'), series('2')]);
    // And it stays back, even if Jellyfin later suggests episode 1 again.
    state.nextUp.alice = [nextUpItem('1', '1'), nextUpItem('2', '2')];
    assert.equal((await call('GET', '/Shows/NextUp', 'alice')).body.Items.length, 2);
});

test('a hidden show can be shown again', async t => {
    const { app, call } = setup({ nextUp: { alice: [nextUpItem('1', '1')] } });
    t.after(() => app.close());
    await call('POST', '/api/community/next-up/hidden', 'alice', { seriesId: series('1'), episodeId: episode('1') });
    assert.equal((await call('GET', '/Shows/NextUp', 'alice')).body.Items.length, 0);
    assert.equal((await call('DELETE', `/api/community/next-up/hidden/${series('1')}`, 'alice')).status, 200);
    assert.equal((await call('GET', '/Shows/NextUp', 'alice')).body.Items.length, 1);
});

test('hiding needs a signed-in person and real ids', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    assert.equal((await call('POST', '/api/community/next-up/hidden', null, { seriesId: series('1'), episodeId: episode('1') })).status, 401);
    assert.equal((await call('POST', '/api/community/next-up/hidden', 'alice', { seriesId: 'x', episodeId: episode('1') })).status, 400);
    assert.equal((await call('POST', '/api/community/next-up/hidden', 'alice', {})).status, 400);
});

test('Next Up passes through unchanged when nothing is hidden or the user lookup fails', async t => {
    const { app, call, state } = setup({ nextUp: { alice: [nextUpItem('1', '1')] }, failMe: true });
    t.after(() => app.close());
    const result = await call('GET', '/Shows/NextUp?Limit=5&Fields=PrimaryImageAspectRatio', 'alice');
    assert.equal(result.status, 200);
    assert.equal(result.body.Items.length, 1);
    assert.equal(state.seen.at(-1).searchParams.get('Fields'), 'PrimaryImageAspectRatio');
    assert.equal(state.seen.at(-1).searchParams.get('Limit'), '5');
});

test('Jellyfin errors and other sign-in styles are passed on', async t => {
    const { app, call, state } = setup({ nextUp: { alice: [nextUpItem('1', '1')] } });
    t.after(() => app.close());
    assert.equal((await call('GET', '/Shows/NextUp', 'nobody')).status, 401);
    await call('POST', '/api/community/next-up/hidden', 'alice', { seriesId: series('1'), episodeId: episode('1') });
    const viaQuery = await app.inject({ method: 'GET', url: '/Shows/NextUp?api_key=alice' });
    assert.equal(JSON.parse(viaQuery.body).Items.length, 0);
    const viaHeader = await app.inject({ method: 'GET', url: '/Shows/NextUp', headers: { 'x-emby-token': 'alice' } });
    assert.equal(JSON.parse(viaHeader.body).Items.length, 0);
    assert.ok(state.meCalls >= 2);
});
