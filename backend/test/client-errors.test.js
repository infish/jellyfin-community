import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = '/api/community/client-errors';
const users = {
    admin: { Id: '17d34ecbddbd45cabe7ae97cb252b88c', Name: 'Administrator', Policy: { IsAdministrator: true } },
    viewer: { Id: 'd55a7fb733a64bf19e35919610990981', Name: 'Test viewer', Policy: { IsAdministrator: false } }
};

function setup({ store = new Store(':memory:'), logger = false } = {}) {
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        store,
        logger,
        fetch: async (address, options) => {
            if (new URL(address).pathname === '/Users/Me') {
                const role = options.headers.Authorization.match(/Token="(\w+)"/)?.[1];
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = async (method, role, payload, address = url) => {
        const response = await app.inject({ method, url: address, headers: role ? { authorization: `Bearer ${role}` } : {}, payload });
        return { status: response.statusCode, body: response.body ? response.json() : null };
    };
    return { app, call };
}

test('a signed-in TV can report errors and only an admin can read them', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    const sent = await call('POST', 'viewer', { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/38.0.2125.122', page: '#/details', entries: [
        { kind: 'error', message: 'TypeError: undefined is not a function', stack: 'at play (main.js:1:2)', source: 'main.js:1:2', at: '2026-12-10T13:40:00Z' },
        { kind: 'weird', message: 'x'.repeat(5000) }
    ] });
    assert.equal(sent.status, 204);
    assert.equal((await call('GET', 'viewer')).status, 403);
    const read = await call('GET', 'admin');
    assert.equal(read.status, 200);
    assert.equal(read.body.items.length, 2);
    const [latest, first] = read.body.items;
    assert.equal(first.message, 'TypeError: undefined is not a function');
    assert.equal(first.userName, 'Test viewer');
    assert.match(first.userAgent, /Web0S/);
    assert.equal(latest.kind, 'error');
    assert.equal(latest.message.length, 1000);
});

test('reports need a signed-in user and at least one entry', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    assert.equal((await call('POST', null, { entries: [{ message: 'x' }] })).status, 401);
    assert.equal((await call('POST', 'viewer', { entries: [] })).status, 400);
});

test('the list shows the newest 200 by default and more on request', async t => {
    const { app, call } = setup();
    t.after(() => app.close());
    for (let batch = 0; batch < 11; batch++) {
        const entries = Array.from({ length: 20 }, (_, i) => ({ message: `e${batch * 20 + i}` }));
        assert.equal((await call('POST', 'viewer', { entries })).status, 204);
    }
    const items = (await call('GET', 'admin')).body.items;
    assert.equal(items.length, 200);
    assert.equal(items[0].message, 'e219');
    assert.equal(items.at(-1).message, 'e20');
    assert.equal((await call('GET', 'admin', undefined, `${url}?limit=1000`)).body.items.length, 220);
});

test('reports survive a server restart', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'client-errors-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'community.db');
    const first = setup({ store: new Store(path) });
    assert.equal((await first.call('POST', 'viewer', { entries: [{ message: 'before restart' }] })).status, 204);
    await first.app.close();
    const second = setup({ store: new Store(path) });
    t.after(() => second.app.close());
    const items = (await second.call('GET', 'admin')).body.items;
    assert.deepEqual(items.map(item => item.message), ['before restart']);
});

test('reports older than 90 days are deleted automatically', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'client-errors-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'community.db');
    const day = 24 * 60 * 60 * 1000;
    let now = Date.parse('2026-01-01T00:00:00Z');
    const first = setup({ store: new Store(path, () => now) });
    await first.call('POST', 'viewer', { entries: [{ message: 'old' }] });
    now += 60 * day;
    await first.call('POST', 'viewer', { entries: [{ message: 'newer' }] });
    await first.app.close();
    now += 31 * day;
    const second = setup({ store: new Store(path, () => now) });
    t.after(() => second.app.close());
    const items = (await second.call('GET', 'admin')).body.items;
    assert.deepEqual(items.map(item => item.message), ['newer']);
});

test('server warnings and errors are saved, survive a restart and only admins can read them', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'server-logs-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'community.db');
    const quiet = () => ({ level: 'info', stream: { write() {} } });
    const first = setup({ store: new Store(path), logger: quiet() });
    first.app.log.info('just information');
    first.app.log.warn({ upstream: 'jellyfin' }, 'Jellyfin is slow');
    first.app.log.error({ err: new Error('database is locked') }, 'request failed');
    await first.call('POST', 'viewer', { entries: [{ message: 'TV crash' }] });
    await first.app.close();

    const second = setup({ store: new Store(path), logger: quiet() });
    t.after(() => second.app.close());
    assert.equal((await second.call('GET', 'viewer', undefined, '/api/community/server-logs')).status, 403);
    const read = await second.call('GET', 'admin', undefined, '/api/community/server-logs');
    assert.equal(read.status, 200);
    const [error, warning, ...rest] = read.body.items;
    assert.equal(rest.length, 0, 'info lines and TV crash reports are not copied here');
    assert.equal(error.level, 'error');
    assert.equal(error.message, 'request failed');
    assert.match(error.details, /database is locked/);
    assert.equal(warning.level, 'warn');
    assert.equal(warning.message, 'Jellyfin is slow');
    assert.match(warning.details, /jellyfin/);
});
