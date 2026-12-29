import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CzechTitles, LOOKUPS_PER_RUN } from '../src/czechTitles.js';
import { Upstreams } from '../src/upstreams.js';
import { buildServer } from '../src/server.js';

const JF = 'http://jf';
const film = (Id, extra = {}) => ({ Id, Type: 'Movie', Name: `${Id} in English`, Overview: 'Plot', LockData: false, ProviderIds: { Tmdb: `1${Id.length}` }, ...extra });

// A small stand-in for Jellyfin and TMDB: it stores items, and records what was changed and refreshed.
function setup(items, { tmdb = {}, tmdbToken = 'token', key = 'key', db = new DatabaseSync(':memory:') } = {}) {
    const library = new Map(items.map(item => [item.Id, item]));
    const state = { saved: [], refreshed: [], lookups: [], broken: null, logs: [] };
    const json = async (address, options = {}) => {
        const url = new URL(address), method = options.method ?? 'GET';
        if (state.broken?.(url, method)) throw new Error('unreachable');
        if (url.host === 'api.themoviedb.org') {
            assert.equal(options.headers.Authorization, `Bearer ${tmdbToken}`);
            state.lookups.push(url.pathname);
            const language = tmdb[url.pathname.replace('/3/', '')];
            if (!language) throw Object.assign(new Error('Upstream returned 404'), { statusCode: 404 });
            return { original_language: language };
        }
        assert.match(options.headers.Authorization, new RegExp(`Token="${key}"`));
        if (url.pathname === '/Users') return [{ Id: 'viewer', Policy: {} }, { Id: 'admin', Policy: { IsAdministrator: true } }];
        if (url.pathname === '/Items') {
            const start = Number(url.searchParams.get('StartIndex')), limit = Number(url.searchParams.get('Limit'));
            // Jellyfin shows a collection instead of the titles in it, unless told not to.
            const listed = [...library.values()].filter(item => !item.inCollection || url.searchParams.get('CollapseBoxSetItems') === 'false');
            // The list leaves most fields out, like Jellyfin does.
            return { Items: listed.slice(start, start + limit).map(({ Overview, ...item }) => item) };
        }
        const [, , id, action] = url.pathname.split('/');
        if (action === 'Refresh') { state.refreshed.push({ id, ...Object.fromEntries(url.searchParams) }); return null; }
        if (method === 'POST') { const body = JSON.parse(options.body); state.saved.push(body); library.set(id, body); return null; }
        assert.equal(url.searchParams.get('userId'), 'admin');
        return library.get(id);
    };
    const titles = new CzechTitles({ db, json, jellyfinUrl: JF, apiKey: () => key, tmdbToken: () => tmdbToken, log: err => state.logs.push(err) });
    return { titles, library, state, db };
}

test('a Czech title is switched to Czech and refreshed with new texts and pictures', async () => {
    const { titles, state } = setup([film('kolya', { OriginalLanguage: 'cs' }), film('fightclub', { OriginalLanguage: 'en' })]);
    await titles.run();
    assert.equal(state.saved.length, 1);
    // Jellyfin clears whatever is missing from an edit, so the whole item has to be sent back.
    assert.deepEqual(state.saved[0], film('kolya', { OriginalLanguage: 'cs', PreferredMetadataLanguage: 'cs', PreferredMetadataCountryCode: 'CZ' }));
    assert.deepEqual(state.refreshed, [{ id: 'kolya', metadataRefreshMode: 'FullRefresh', imageRefreshMode: 'FullRefresh', replaceAllMetadata: 'true', replaceAllImages: 'true' }]);
    assert.deepEqual(state.lookups, []);
});

test('titles in a collection are found too', async () => {
    const { titles, state } = setup([film('kolya', { OriginalLanguage: 'cs', inCollection: true })]);
    await titles.run();
    assert.deepEqual(state.refreshed.map(r => r.id), ['kolya']);
});

test('genres stay in English, so the genre lists do not split in two', async () => {
    const { titles, state } = setup([film('kolya', { OriginalLanguage: 'cs', Genres: ['Comedy'], LockedFields: ['Cast'] })]);
    await titles.run();
    assert.deepEqual(state.saved[0].LockedFields, ['Cast', 'Genres']);
});

test('locked titles and titles with a language already chosen are left alone', async () => {
    const { titles, state } = setup([film('locked', { OriginalLanguage: 'cs', LockData: true }), film('chosen', { OriginalLanguage: 'cs', PreferredMetadataLanguage: 'en' })]);
    await titles.run();
    assert.deepEqual([state.saved, state.refreshed], [[], []]);
});

test('a title locked after the list was read is left alone', async () => {
    const { titles, state, library } = setup([film('kolya', { OriginalLanguage: 'cs' })]);
    state.broken = url => { if (url.pathname === '/Users') library.get('kolya').LockData = true; return false; };
    await titles.run();
    assert.deepEqual([state.saved, state.refreshed], [[], []]);
});

test('when Jellyfin has no original language, TMDB is asked once', async () => {
    const items = [film('a', { ProviderIds: { Tmdb: '61313' } }), film('b', { Type: 'Series', ProviderIds: { Tmdb: '92391' } }), film('c', { ProviderIds: { Tmdb: '550' } }), film('d', { ProviderIds: {} })];
    const { titles, state } = setup(items, { tmdb: { 'movie/61313': 'cs', 'tv/92391': 'cs', 'movie/550': 'en' } });
    await titles.run(); await titles.run();
    assert.deepEqual(state.lookups, ['/3/movie/61313', '/3/tv/92391', '/3/movie/550']);
    assert.deepEqual(state.refreshed.map(r => r.id), ['a', 'b']);
});

test('a title matched to another film later is looked up again', async () => {
    const { titles, state, library } = setup([film('a', { ProviderIds: { Tmdb: '550' } })], { tmdb: { 'movie/550': 'en', 'movie/784': 'cs' } });
    await titles.run();
    library.get('a').ProviderIds = { Tmdb: '784' };
    await titles.run();
    assert.deepEqual(state.refreshed.map(r => r.id), ['a']);
});

test('a title switched back by hand stays that way', async () => {
    const { titles, state, library } = setup([film('kolya', { OriginalLanguage: 'cs' })]);
    await titles.run();
    library.get('kolya').PreferredMetadataLanguage = '';
    await titles.run();
    assert.equal(state.refreshed.length, 1);
});

test('a refresh that failed is tried again, also after a restart', async () => {
    const first = setup([film('kolya', { OriginalLanguage: 'cs' })]);
    first.state.broken = url => url.pathname.endsWith('/Refresh');
    await first.titles.run();
    assert.equal(first.state.logs.length, 1);
    const second = setup([...first.library.values()], { db: first.db });
    await second.titles.run(); await second.titles.run();
    assert.equal(second.state.refreshed.length, 1);
    assert.equal(second.state.saved.length, 0);
});

test('an edit that Jellyfin finished after we stopped waiting still gets its refresh', async () => {
    const { titles, state, library } = setup([film('kolya', { OriginalLanguage: 'cs' })]);
    state.broken = (url, method) => {
        if (method !== 'POST' || state.refreshed.length || library.get('kolya').PreferredMetadataLanguage) return false;
        library.get('kolya').PreferredMetadataLanguage = 'cs';
        return true;
    };
    await titles.run();
    assert.equal(state.refreshed.length, 0);
    await titles.run();
    assert.deepEqual([state.saved.length, state.refreshed.length], [0, 1]);
});

test('an edit that failed is sent again', async () => {
    const { titles, state } = setup([film('kolya', { OriginalLanguage: 'cs' })]);
    state.broken = (url, method) => method === 'POST';
    await titles.run();
    state.broken = null;
    await titles.run();
    assert.deepEqual([state.saved.length, state.refreshed.length], [1, 1]);
});

test('one title going wrong does not stop the others', async () => {
    const { titles, state } = setup([film('bad', { OriginalLanguage: 'cs' }), film('good', { OriginalLanguage: 'cs' })]);
    state.broken = url => url.pathname === '/Items/bad';
    await titles.run();
    assert.deepEqual(state.refreshed.map(r => r.id), ['good']);
});

test('TMDB lookups are spread over runs, and stop for this run when TMDB is down', async () => {
    const many = Array.from({ length: LOOKUPS_PER_RUN + 5 }, (_, i) => film(`f${i}`, { ProviderIds: { Tmdb: `${i + 1}` } }));
    const tmdb = Object.fromEntries(many.map((_, i) => [`movie/${i + 1}`, 'en']));
    const { titles, state } = setup(many, { tmdb });
    await titles.run();
    assert.equal(state.lookups.length, LOOKUPS_PER_RUN);
    await titles.run();
    assert.equal(state.lookups.length, many.length);

    const down = setup(many);
    let tries = 0;
    down.state.broken = url => url.host === 'api.themoviedb.org' && ++tries > 0;
    await down.titles.run();
    assert.equal(tries, 1);
});

test('a title TMDB does not know does not hold up the rest', async () => {
    const { titles, state } = setup([film('a', { ProviderIds: { Tmdb: '1' } }), film('b', { ProviderIds: { Tmdb: '2' } })], { tmdb: { 'movie/2': 'cs' } });
    await titles.run();
    assert.deepEqual(state.refreshed.map(r => r.id), ['b']);
});

test('without a TMDB token the titles Jellyfin already knows are still handled', async () => {
    const { titles, state } = setup([film('a'), film('kolya', { OriginalLanguage: 'cs' })], { tmdbToken: '' });
    await titles.run();
    assert.deepEqual([state.lookups, state.refreshed.map(r => r.id)], [[], ['kolya']]);
});

test('nothing is asked without a Jellyfin key', async () => {
    const { titles, state } = setup([film('kolya', { OriginalLanguage: 'cs' })], { key: '' });
    await titles.run();
    assert.deepEqual([state.saved, state.logs], [[], []]);
});

test('Jellyfin answers edits with an empty 204', async () => {
    const upstreams = new Upstreams({ upstreamTimeoutMs: 1000 }, async () => new Response(null, { status: 204 }));
    assert.equal(await upstreams.json(`${JF}/Items/a`, { method: 'POST' }), null);
});

test('the server runs the checks on start, unless they are turned off', async () => {
    for (const [czechTitlesEnabled, czechCollectionsEnabled, expected] of [[true, false, ['/Items']], [false, true, ['/Users']], [false, false, []]]) {
        const asked = [];
        const fetch = async url => { asked.push(new URL(url).pathname); return Response.json(asked.at(-1) === '/Users' ? [] : { Items: [] }); };
        const app = buildServer({ fetch, logger: false, config: { databasePath: ':memory:', jellyfinUrl: JF, jellyfinLibraryApiKey: 'key', requestSyncIntervalMs: 0, statsEnabled: false, czechTitlesEnabled, czechCollectionsEnabled, czechTitlesIntervalMs: 60_000 } });
        await app.ready();
        await new Promise(resolve => setTimeout(resolve, 20));
        await app.close();
        assert.deepEqual(asked, expected);
    }
});
