import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { IdleGroups } from '../src/watchTogether.js';

const MINUTE = 60_000;
const group = (id, participants, State = 'Idle') => ({ GroupId: id, GroupName: `${id} group`, State, Participants: participants });
const playing = name => ({ UserName: name, NowPlayingItem: { Id: 'x' } });

function setup() {
    const clock = { ms: 1_000_000 };
    const idle = new IdleGroups(() => clock.ms);
    // Let time pass the way the server sees it: a session check every minute.
    const pass = (minutes, sessions = []) => { for (let i = 0; i < minutes; i++) { clock.ms += MINUTE; idle.sessions(sessions); } };
    const visible = (...groups) => idle.filter(groups).map(g => g.GroupId);
    idle.sessions([]);
    return { clock, idle, pass, visible };
}

test('a group nobody plays in is hidden after 15 minutes', () => {
    const { pass, visible } = setup();
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
    pass(14);
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
    pass(1);
    assert.deepEqual(visible(group('a', ['Steven']), group('new', ['Martin'])), ['new']);
});

test('the 15 minutes start when the last member stops playing', () => {
    const { pass, visible } = setup();
    visible(group('a', ['Steven', 'Martin'], 'Playing'));
    pass(120, [playing('Martin')]);
    pass(14);
    assert.deepEqual(visible(group('a', ['Steven', 'Martin'])), ['a']);
    pass(1);
    assert.deepEqual(visible(group('a', ['Steven', 'Martin'])), []);
});

test('a hidden group returns when it plays again, not when a member watches alone', () => {
    const { pass, visible } = setup();
    visible(group('a', ['Steven']));
    pass(15);
    assert.deepEqual(visible(group('a', ['Steven'])), []);
    pass(1, [playing('Steven')]);
    assert.deepEqual(visible(group('a', ['Steven'], 'Idle')), []);
    assert.deepEqual(visible(group('a', ['Steven'], 'Playing')), ['a']);
});

test('other people playing does not keep a group listed', () => {
    const { pass, visible } = setup();
    visible(group('a', ['Steven'], 'Playing'));
    pass(15, [playing('Martin')]);
    assert.deepEqual(visible(group('a', ['Steven'], 'Playing')), []);
});

test('every group is shown when it is unknown who is playing', () => {
    const { clock, visible } = setup();
    visible(group('a', ['Steven']));
    clock.ms += 60 * MINUTE; // the session check has been failing
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
});

function server(answer) {
    const clock = { ms: Date.now() }, seen = [];
    const store = new Store(':memory:', () => clock.ms);
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin', jellyfinLibraryApiKey: 'key', statsPollIntervalMs: 5 },
        store, logger: false,
        fetch: async (address, options) => {
            const url = new URL(address);
            if (url.pathname === '/Sessions') return Response.json([]);
            if (url.pathname === '/SyncPlay/List') { seen.push({ url, headers: options.headers }); return answer(); }
            return new Response(null, { status: 404 });
        }
    });
    return { app, clock, seen };
}

test('the group list goes through Jellyfin with the caller\'s sign-in, minus abandoned groups', async t => {
    const { app, clock, seen } = server(() => Response.json([group('a', ['Steven'])]));
    t.after(() => app.close());
    const list = () => app.inject({ method: 'GET', url: '/SyncPlay/List?ApiKey=abc', headers: { authorization: 'MediaBrowser Token="t"' } });
    assert.equal((await list()).json().length, 1);
    assert.equal(seen[0].headers.authorization, 'MediaBrowser Token="t"');
    assert.equal(seen[0].url.searchParams.get('ApiKey'), 'abc');
    clock.ms += 15 * MINUTE;
    await new Promise(resolve => setTimeout(resolve, 50)); // let the session check run
    assert.deepEqual((await list()).json(), []);
});

test('errors and unexpected answers from Jellyfin are passed on', async t => {
    let answer = () => new Response('nope', { status: 401 });
    const { app } = server(() => answer());
    t.after(() => app.close());
    const list = () => app.inject({ method: 'GET', url: '/SyncPlay/List' });
    assert.equal((await list()).statusCode, 401);
    answer = () => new Response('not json', { headers: { 'content-type': 'text/plain' } });
    assert.equal((await list()).body, 'not json');
});
