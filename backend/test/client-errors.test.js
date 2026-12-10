import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const url = '/api/community/client-errors';
const users = {
    admin: { Id: '17d34ecbddbd45cabe7ae97cb252b88c', Name: 'Administrator', Policy: { IsAdministrator: true } },
    viewer: { Id: 'd55a7fb733a64bf19e35919610990981', Name: 'Test viewer', Policy: { IsAdministrator: false } }
};

function setup() {
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin' },
        store: new Store(':memory:'),
        logger: false,
        fetch: async (address, options) => {
            if (new URL(address).pathname === '/Users/Me') {
                const role = options.headers.Authorization.match(/Token="(\w+)"/)?.[1];
                return users[role] ? Response.json(users[role]) : new Response(null, { status: 401 });
            }
            return new Response(null, { status: 404 });
        }
    });
    const call = async (method, role, payload) => {
        const response = await app.inject({ method, url, headers: role ? { authorization: `Bearer ${role}` } : {}, payload });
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

test('only the newest 200 reports are kept', async t => {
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
});
