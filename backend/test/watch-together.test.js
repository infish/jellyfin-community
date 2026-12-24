import test from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { deviceIdFrom, IdleGroups } from '../src/watchTogether.js';

const MINUTE = 60_000;
const group = (id, participants, State = 'Idle') => ({ GroupId: id, GroupName: `${id} group`, State, Participants: participants });
const device = (name, playing, DeviceId = `${name}-device`) => ({ UserName: name, DeviceId, ...(playing && { NowPlayingItem: { Id: playing } }) });

function setup() {
    const clock = { ms: 1_000_000 };
    const idle = new IdleGroups(() => clock.ms);
    // Let time pass the way the server sees it: every minute the apps that are in a group report, then a session check.
    const pass = (minutes, sessions = [], inGroup = []) => {
        for (let i = 0; i < minutes; i++) { clock.ms += MINUTE; inGroup.forEach(id => idle.ping(id)); idle.sessions(sessions); }
    };
    const visible = (...groups) => idle.filter(groups).map(g => g.GroupId);
    idle.sessions([]);
    return { clock, idle, pass, visible };
}

test('a group nobody watches in is hidden after 15 minutes', () => {
    const { pass, visible } = setup();
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
    pass(14);
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
    pass(1);
    assert.deepEqual(visible(group('a', ['Steven']), group('new', ['Martin'])), ['new']);
});

test('the 15 minutes start when the last member stops watching, and the group returns when they watch again', () => {
    const { pass, visible } = setup();
    const both = group('a', ['Steven', 'Martin'], 'Playing');
    visible(both);
    pass(120, [device('Martin', 'film')], ['Martin-device']);
    pass(14);
    assert.deepEqual(visible(both), ['a']);
    pass(1);
    assert.deepEqual(visible(both), []);
    pass(1, [device('Martin', 'film')], ['Martin-device']);
    assert.deepEqual(visible(both), ['a']);
});

test('a member watching alone, in an app that is not in the group, does not keep it listed', () => {
    const { pass, visible } = setup();
    // The group got stuck while it was playing; David's desktop app never reports.
    const stuck = group('a', ['Steven', 'David'], 'Playing');
    visible(stuck);
    pass(15, [device('David', 'doctor who')]);
    assert.deepEqual(visible(stuck), []);
    pass(60, [device('David', 'doctor who')]);
    assert.deepEqual(visible(stuck), []);
});

test('an app that is in the group but left open without playing does not keep it listed', () => {
    const { pass, visible } = setup();
    visible(group('a', ['Steven']));
    pass(15, [device('Steven')], ['Steven-device']);
    assert.deepEqual(visible(group('a', ['Steven'])), []);
});

test('a member whose app plays the video under another device ID still counts', () => {
    const { pass, visible } = setup();
    visible(group('a', ['Steven'], 'Playing'));
    pass(30, [device('Steven', null, 'tablet page'), device('Steven', 'film', 'tablet player')], ['tablet page']);
    assert.deepEqual(visible(group('a', ['Steven'], 'Playing')), ['a']);
});

test('members who bypass the gateway keep the group listed while they play the same thing', () => {
    const { pass, visible } = setup();
    const both = group('a', ['Steven', 'Martin'], 'Playing');
    visible(both);
    pass(30, [device('Steven', 'film'), device('Martin', 'film')]);
    assert.deepEqual(visible(both), ['a']);
    pass(15, [device('Steven', 'film'), device('Martin', 'other')]);
    assert.deepEqual(visible(both), []);
});

test('every group is shown when it is unknown who is playing', () => {
    const { clock, visible } = setup();
    visible(group('a', ['Steven']));
    clock.ms += 60 * MINUTE; // the session check has been failing
    assert.deepEqual(visible(group('a', ['Steven'])), ['a']);
});

function server(answer, sessions = []) {
    const clock = { ms: Date.now() }, seen = [];
    const store = new Store(':memory:', () => clock.ms);
    const app = buildServer({
        config: { databasePath: ':memory:', mockUpstreams: false, jellyfinUrl: 'http://jellyfin', jellyfinLibraryApiKey: 'key', statsPollIntervalMs: 5 },
        store, logger: false,
        fetch: async (address, options) => {
            const url = new URL(address);
            if (url.pathname === '/Sessions') return Response.json(sessions);
            if (['/SyncPlay/List', '/SyncPlay/Ping'].includes(url.pathname)) { seen.push({ url, headers: options.headers, method: options.method, body: options.body }); return answer(url.pathname); }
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

test('reports from apps in a group are passed on to Jellyfin and keep the group listed', async t => {
    const { app, clock, seen } = server(path => path === '/SyncPlay/Ping' ? new Response(null, { status: 204 }) : Response.json([group('a', ['Steven'], 'Playing')]),
        [device('Steven', 'film', 'a+b=')]);
    t.after(() => app.close());
    const list = async () => (await app.inject({ method: 'GET', url: '/SyncPlay/List' })).json().length;
    assert.equal(await list(), 1);
    clock.ms += 20 * MINUTE;
    const authorization = 'MediaBrowser Client="Web", DeviceId="a%2Bb%3D", Token="t"';
    const ping = await app.inject({ method: 'POST', url: '/SyncPlay/Ping', headers: { authorization }, payload: { Ping: 12 } });
    assert.equal(ping.statusCode, 204);
    assert.deepEqual([seen.at(-1).method, seen.at(-1).body, seen.at(-1).headers.authorization], ['POST', '{"Ping":12}', authorization]);
    await new Promise(resolve => setTimeout(resolve, 50)); // let the session check run
    assert.equal(await list(), 1);
});

test('the device ID is read from the sign-in header', () => {
    assert.equal(deviceIdFrom({ authorization: 'MediaBrowser Device="x", DeviceId="a%2Bb"' }), 'a+b');
    assert.equal(deviceIdFrom({ 'x-emby-authorization': 'MediaBrowser DeviceId=abc, Token=t' }), 'abc');
    assert.equal(deviceIdFrom({}), null);
});
