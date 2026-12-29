import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CzechTitles } from '../src/czechTitles.js';
import { CzechCollections, FILMS, FAIRY_TALES } from '../src/czechCollections.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const film = (Id, extra = {}) => ({ Id, Type: 'Movie', Name: Id, OriginalLanguage: 'cs', Genres: ['Comedy'], ProviderIds: {}, DateCreated: '2020-01-01T00:00:00Z', ...extra });

// A small stand-in for Jellyfin and TMDB, with films and collections of film ids.
function setup(items, { sets = { [FILMS]: [], [FAIRY_TALES]: [] }, tmdb = {}, key = 'key' } = {}) {
    const state = { sets, posts: 0, lookups: [], logs: [], broken: null, now: NOW };
    const json = async (address, options = {}) => {
        const url = new URL(address);
        if (state.broken?.(url, options.method)) throw new Error('unreachable');
        if (url.host === 'api.themoviedb.org') { state.lookups.push(url.pathname); return { original_language: tmdb[url.pathname.split('/').at(-1)] }; }
        if (url.pathname === '/Users') return [{ Id: 'admin', Policy: { IsAdministrator: true } }];
        const add = url.pathname.match(/^\/Collections\/(.+)\/Items$/);
        if (add) {
            assert.equal(options.method, 'POST');
            state.posts++; state.sets[decodeURIComponent(add[1])].push(...url.searchParams.get('ids').split(','));
            return null;
        }
        assert.equal(url.pathname, '/Items');
        if (url.searchParams.get('IncludeItemTypes') === 'BoxSet') return { Items: Object.keys(state.sets).map(name => ({ Id: name, Name: name })) };
        const parent = url.searchParams.get('ParentId');
        if (parent) return { Items: state.sets[parent].map(Id => ({ Id })) };
        return { Items: items };
    };
    const db = new DatabaseSync(':memory:');
    const titles = new CzechTitles({ db, json, jellyfinUrl: 'http://jf', apiKey: () => key, tmdbToken: () => 'token' });
    const collections = new CzechCollections({ db, titles, tmdbToken: () => 'token', now: () => state.now, log: err => state.logs.push(err) });
    return { collections, titles, state, items };
}

test('Czech fairy tales and other Czech films go to their own collection', async () => {
    const { collections, state } = setup([film('kolya'), film('honza', { Genres: ['Family', 'Fantasy'] }), film('diehard', { OriginalLanguage: 'en' }), film('show', { Type: 'Series' })]);
    await collections.run();
    assert.deepEqual(state.sets, { [FILMS]: ['kolya'], [FAIRY_TALES]: ['honza'] });
    assert.deepEqual(state.logs, []);
});

test('a film already in either collection is left alone, and nothing is taken out', async () => {
    const { collections, state } = setup([film('princezna'), film('asterix', { OriginalLanguage: 'fr' })], { sets: { [FILMS]: ['asterix'], [FAIRY_TALES]: ['princezna'] } });
    await collections.run();
    assert.equal(state.posts, 0);
});

test('a film removed or moved by hand stays that way', async () => {
    const { collections, state } = setup([film('added'), film('byhand')], { sets: { [FILMS]: ['byhand'], [FAIRY_TALES]: [] } });
    await collections.run();
    assert.deepEqual(state.sets[FILMS], ['byhand', 'added']);
    state.sets[FILMS] = [];
    await collections.run();
    assert.deepEqual(state.sets[FILMS], []);
});

test('TMDB is asked once when the original language is missing, also for locked films', async () => {
    const old = (id, tmdb) => film(id, { OriginalLanguage: undefined, LockData: true, ProviderIds: { Tmdb: tmdb } });
    const { collections, state, items } = setup([old('kytice', '1'), old('nemo', '2')], { tmdb: { 1: 'cs', 2: 'en', 3: 'cs' } });
    await collections.run(); await collections.run();
    assert.deepEqual(state.lookups, ['/3/movie/1', '/3/movie/2']);
    assert.deepEqual(state.sets[FILMS], ['kytice']);
    items[1].ProviderIds.Tmdb = '3'; // matched to another film
    await collections.run();
    assert.deepEqual(state.sets[FILMS], ['kytice', 'nemo']);
});

test('what the Czech titles check found is reused', async () => {
    const { collections, titles, state, items } = setup([film('a', { OriginalLanguage: undefined, ProviderIds: { Tmdb: '1' } }), film('b', { OriginalLanguage: undefined, ProviderIds: { Tmdb: '2' } })]);
    titles.remember(items[0], 'done'); titles.remember(items[1], 'other');
    await collections.run();
    assert.deepEqual([state.lookups, state.sets[FILMS]], [[], ['a']]);
});

test('a new film without genres waits a day for them', async () => {
    const { collections, state } = setup([film('new', { Genres: [], DateCreated: '2026-12-29T11:00:00Z' })]);
    await collections.run();
    assert.equal(state.posts, 0);
    state.now += 86_400_000;
    await collections.run();
    assert.deepEqual(state.sets[FILMS], ['new']);
});

test('films wait while their collection does not exist', async () => {
    const { collections, state } = setup([film('kolya'), film('honza', { Genres: ['Fantasy'] })], { sets: { 'české filmy': [] } });
    await collections.run();
    assert.deepEqual(state.sets, { 'české filmy': ['kolya'] });
    state.sets[FAIRY_TALES] = [];
    await collections.run();
    assert.deepEqual(state.sets[FAIRY_TALES], ['honza']);
});

test('a failed add is tried again, and does not stop the other collection', async () => {
    const { collections, state } = setup([film('kolya'), film('honza', { Genres: ['Fantasy'] })]);
    state.broken = url => decodeURIComponent(url.pathname).includes(`/${FILMS}/`);
    await collections.run();
    assert.deepEqual([state.sets, state.logs.length], [{ [FILMS]: [], [FAIRY_TALES]: ['honza'] }, 1]);
    state.broken = null;
    await collections.run();
    assert.deepEqual(state.sets[FILMS], ['kolya']);
});

test('nothing is added when a collection cannot be read', async () => {
    const { collections, state } = setup([film('kolya')]);
    state.broken = url => url.searchParams.get('ParentId') === FAIRY_TALES;
    await collections.run();
    assert.deepEqual([state.posts, state.logs.length], [0, 1]);
});

test('nothing is asked without a Jellyfin key', async () => {
    const { collections, state } = setup([film('kolya')], { key: '' });
    await collections.run();
    assert.deepEqual([state.posts, state.logs], [0, []]);
});
