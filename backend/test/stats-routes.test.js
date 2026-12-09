import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const MIN = 60000;
const NOW = Date.now();
const users = {
    admin: { Id: '17d34ecbddbd45cabe7ae97cb252b88c', Name: 'Administrator', Policy: { IsAdministrator: true } },
    viewer: { Id: 'd55a7fb733a64bf19e35919610990981', Name: 'Test viewer', Policy: { IsAdministrator: false } }
};
const movie = '44f933ddf7e4bc28732da4b342224ff1';
const root = '/api/community/admin/stats';
const paths = ['status', 'overview', 'insights', `titles/${movie}`, `viewers/${users.viewer.Id}`].map(p => `${root}/${p}`);

function setup(config = {}) {
    const store = new Store(':memory:', () => NOW);
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin', statsPollIntervalMs: 0, ...config },
        store, logger: false,
        fetch: async (address, options) => {
            if (new URL(address).pathname === '/Users/Me') {
                const role = options.headers.Authorization.match(/Token="(\w+)"/)?.[1];
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = (path, role = 'admin') => app.inject({ method: 'GET', url: path, headers: { authorization: `Bearer ${role}` } });
    return { app, store, call };
}

const seed = store => {
    store.stats.upsertItem({ itemId: movie, type: 'Movie', name: 'Heat', year: 1995 });
    const p = { id: 'p1', sessionId: 's', userId: users.viewer.Id, userName: 'Test viewer', itemId: movie, startedAt: NOW - 60 * MIN, lastSeenAt: NOW - 60 * MIN,
        watchedMs: 60 * MIN, maxPositionMs: 60 * MIN, runtimeMs: 100 * MIN, playMethod: 'DirectPlay', transcodeReasons: [], videoHeight: 1080, client: 'Web', device: 'TV' };
    store.stats.upsertOpenPlay(p); store.stats.closePlay(p.id, p.lastSeenAt, false);
};

test('non-admin gets 403 on every stats route', async t => {
    const { app, call } = setup(); t.after(() => app.close());
    for (const path of paths) {
        const res = await call(path, 'viewer');
        assert.equal(res.statusCode, 403, path);
        assert.equal(res.headers['cache-control'], 'private, no-store');
    }
});

test('disabled flag returns 503', async t => {
    const { app, call } = setup({ statsEnabled: false }); t.after(() => app.close());
    for (const path of paths) assert.equal((await call(path)).statusCode, 503, path);
});

test('bad range returns 400', async t => {
    const { app, call } = setup(); t.after(() => app.close());
    for (const path of paths.slice(1)) assert.equal((await call(`${path}?range=bogus`)).statusCode, 400, path);
});

test('admin overview returns setupNeeded when no key', async t => {
    const { app, call } = setup(); t.after(() => app.close());
    const res = await call(`${root}/overview?range=7d`);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.equal(res.json().setupNeeded, true);
    const status = (await call(`${root}/status`)).json();
    assert.deepEqual(status, { enabled: true, setupNeeded: true, collecting: false, since: null, health: { lastPollAt: null, lastError: null, lastLibraryRefreshAt: null } });
    assert.deepEqual(res.json().health, status.health);
    app.requestBoard.libraryApiKey = 'key';
    assert.equal((await call(`${root}/overview?range=7d`)).json().setupNeeded, false);
});

test('admin overview returns seeded totals', async t => {
    const { app, store, call } = setup(); t.after(() => app.close());
    seed(store);
    const res = await call(`${root}/overview?range=30d`);
    assert.equal(res.json().totals.plays, 1);
    assert.equal(res.json().totals.watchMs, 60 * MIN);
    assert.equal((await call(`${root}/status`)).json().since, NOW - 60 * MIN);
    assert.equal((await call(`${root}/titles/${movie.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-').toUpperCase()}`)).statusCode, 200);
    assert.equal((await call(`${root}/viewers/${users.viewer.Id}`)).statusCode, 200);
});

test('unknown title id returns 404', async t => {
    const { app, call } = setup(); t.after(() => app.close());
    assert.equal((await call(`${root}/titles/${'a'.repeat(32)}`)).statusCode, 404);
    assert.equal((await call(`${root}/titles/not-an-id`)).statusCode, 404);
    assert.equal((await call(`${root}/viewers/${'b'.repeat(32)}`)).statusCode, 404);
});
