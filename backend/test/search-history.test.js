import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

const url = '/api/community/search-history';
const users = {
    alice: { Id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', Name: 'Alice', Policy: { IsAdministrator: false } },
    bob: { Id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', Name: 'Bob', Policy: { IsAdministrator: false } }
};

function setup() {
    const clock = { now: Date.UTC(2026, 11, 17) };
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
    const search = async (role, term) => {
        clock.now += 1000;
        return call('POST', url, role, { term });
    };
    return { app, call, search };
}

test('keeps the last 5 searches, newest first, per person', async t => {
    const { app, call, search } = setup();
    t.after(() => app.close());
    assert.deepEqual((await call('GET', url, 'alice')).body.searches, []);
    for (const term of ['one', 'two', 'three', 'four', 'five', 'six']) assert.equal((await search('alice', term)).status, 200);
    await search('bob', 'pelíšky');

    assert.deepEqual((await call('GET', url, 'alice')).body.searches, ['six', 'five', 'four', 'three', 'two']);
    assert.deepEqual((await call('GET', url, 'bob')).body.searches, ['pelíšky']);
});

test('searching the same words again moves them to the top instead of repeating', async t => {
    const { app, call, search } = setup();
    t.after(() => app.close());
    await search('alice', 'Star Wars');
    await search('alice', 'Batman');
    await search('alice', '  star   wars ');
    assert.deepEqual((await call('GET', url, 'alice')).body.searches, ['star wars', 'Batman']);
});

test('clearing removes only that person\'s searches', async t => {
    const { app, call, search } = setup();
    t.after(() => app.close());
    await search('alice', 'Batman');
    await search('bob', 'Batman');
    assert.equal((await call('DELETE', url, 'alice')).status, 200);
    assert.deepEqual((await call('GET', url, 'alice')).body.searches, []);
    assert.deepEqual((await call('GET', url, 'bob')).body.searches, ['Batman']);
});

test('rejects empty or very long searches and requires sign-in', async t => {
    const { app, call, search } = setup();
    t.after(() => app.close());
    assert.equal((await search('alice', '   ')).status, 400);
    assert.equal((await search('alice', 'x'.repeat(101))).status, 400);
    assert.equal((await search('alice', 42)).status, 400);
    assert.equal((await call('GET', url)).status, 401);
    assert.deepEqual((await call('GET', url, 'alice')).body.searches, []);
});
