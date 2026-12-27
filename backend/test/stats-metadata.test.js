import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { StatsStore } from '../src/stats/statsStore.js';
import { StatsMetadata } from '../src/stats/metadata.js';

const H = 3600000;
const setup = (responses, { key = 'k"ey\\1', t = { v: 1_000_000_000 } } = {}) => {
    const logs = [];
    const db = new DatabaseSync(':memory:'), stats = new StatsStore(db, () => t.v), calls = [];
    const json = async (url, options) => {
        calls.push({ url, options });
        const r = typeof responses === 'function' ? responses(url, calls.length) : responses;
        if (r instanceof Error) throw r;
        return r;
    };
    const md = new StatsMetadata({ stats, json, jellyfinUrl: 'http://jf', apiKey: () => key, now: () => t.v, log: e => logs.push(e) });
    return { db, stats, calls, md, t, logs };
};
// Answers for a refresh where nobody has watched anything: no users, and the library from `items`.
const library = items => url => url.endsWith('/Users') ? [] : typeof items === 'function' ? items(url) : { Items: items };
const movie = (o = {}) => ({
    Id: 'a1', Type: 'Movie', Name: 'Film', ProductionYear: 2020, RunTimeTicks: 72_000_000_000, DateCreated: '2021-01-02T03:04:05.0000000Z',
    Genres: ['Drama', 'Sci-Fi'], Studios: [{ Name: 'S1' }, { Name: 'S2' }],
    MediaSources: [{ Size: 100, MediaStreams: [{ Type: 'Audio', Codec: 'aac' }, { Type: 'Video', Height: 800, Width: 1920, Codec: 'h264' }] }, { Size: 50 }],
    People: [...Array.from({ length: 20 }, (_, i) => ({ Id: `act${i}`, Name: `Actor ${i}`, Type: 'Actor' })), { Id: 'd1', Name: 'Dir', Type: 'Director' }, { Id: 'w1', Name: 'Wri', Type: 'Writer' }, { Id: 'p9', Name: 'Prod', Type: 'Producer' }],
    ...o,
});

test('flush maps genres, people, height and size', async () => {
    const { db, stats, calls, md } = setup({ Items: [movie(), { Id: 'e1', Type: 'Episode', Name: 'Ep', SeriesId: 's1', SeriesName: 'Show', ParentIndexNumber: 2, IndexNumber: 3, MediaStreams: [{ Type: 'Video', Height: 720, Codec: 'hevc' }] }] });
    md.queue('a1'); md.queue('e1'); await md.flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://jf/Items?Ids=a1,e1&Fields=Genres,People,Studios,MediaSources,MediaStreams,DateCreated,ProductionYear&EnableImages=false');
    assert.equal(calls[0].options.headers.Authorization, 'MediaBrowser Client="Jellyfin Community", Device="Analytics", DeviceId="community-analytics", Version="0.1.0", Token="key1"');
    const i = db.prepare('SELECT * FROM stat_items WHERE item_id=?').get('a1');
    assert.equal(i.type, 'Movie'); assert.equal(i.year, 2020); assert.equal(i.runtime_ms, 7_200_000); assert.equal(i.size_bytes, 150);
    assert.equal(i.video_height, 800); assert.equal(i.video_width, 1920); assert.equal(i.video_codec, 'h264'); assert.equal(i.date_added, Date.parse('2021-01-02T03:04:05.0000000Z'));
    assert.deepEqual(JSON.parse(i.studios), ['S1', 'S2']); assert.equal(i.fetched_at, 1_000_000_000);
    assert.deepEqual(db.prepare('SELECT genre FROM stat_item_genres WHERE item_id=? ORDER BY genre').all('a1').map(r => r.genre), ['Drama', 'Sci-Fi']);
    const people = db.prepare('SELECT * FROM stat_item_people WHERE item_id=?').all('a1');
    assert.equal(people.filter(p => p.role === 'Actor').length, 15);
    assert.ok(people.some(p => p.person_id === 'act14') && !people.some(p => p.person_id === 'act15'));
    assert.equal(people.length, 17); assert.ok(!people.some(p => p.person_id === 'p9'));
    const e = db.prepare('SELECT * FROM stat_items WHERE item_id=?').get('e1');
    assert.equal(e.series_id, 's1'); assert.equal(e.series_name, 'Show'); assert.equal(e.season, 2); assert.equal(e.episode, 3);
    assert.equal(e.video_height, 720); assert.equal(e.size_bytes, null);
    assert.equal(stats.itemFetchedAt('a1'), 1_000_000_000);
});

test('flush skips items fetched within 24 h and keeps queue on error', async () => {
    const r = setup({ Items: [movie()] });
    r.md.queue('a1'); await r.md.flush(); assert.equal(r.calls.length, 1);
    r.t.v += 23 * H; r.md.queue('a1'); await r.md.flush(); assert.equal(r.calls.length, 1);
    r.t.v += 2 * H; r.md.queue('a1'); await r.md.flush(); assert.equal(r.calls.length, 2);
    const f = setup(() => new Error('down'));
    f.md.queue('x'); await f.md.flush(); assert.equal(f.calls.length, 1);
    await f.md.flush(); assert.equal(f.calls.length, 2);
});

test('flush batches 50 ids per request', async () => {
    const r = setup({ Items: [] });
    for (let i = 0; i < 120; i++) r.md.queue(`i${i}`);
    await r.md.flush(); await r.md.flush(); await r.md.flush();
    assert.deepEqual(r.calls.map(c => new URL(c.url).searchParams.get('Ids').split(',').length), [50, 50, 20]);
});

test('missing item keeps existing row', async () => {
    const r = setup({ Items: [] });
    r.stats.upsertItem({ itemId: 'a1', type: 'Movie', name: 'Old', fetchedAt: 1 });
    r.md.queue('a1'); await r.md.flush();
    assert.equal(r.db.prepare('SELECT name FROM stat_items WHERE item_id=?').get('a1').name, 'Old');
    assert.equal(r.stats.itemFetchedAt('a1'), 1);
});

test('refreshLibrary pages until fewer than 500 items', async () => {
    const page = n => ({ Items: Array.from({ length: n }, (_, i) => ({ Id: `m${n}-${i}`, Type: 'Movie', Name: 'N', DateCreated: '2020-01-01T00:00:00Z', MediaSources: [{ Size: 10 }, { Size: 5 }] })) });
    const r = setup(library(url => url.includes('StartIndex=0') ? page(500) : page(3)));
    await r.md.refreshLibrary();
    assert.equal(r.calls.length, 3);
    assert.equal(r.calls[0].url, 'http://jf/Items?Recursive=true&IncludeItemTypes=Movie,Episode&CollapseBoxSetItems=false&Fields=DateCreated,MediaSources&EnableImages=false&StartIndex=0&Limit=500');
    assert.ok(r.calls[1].url.includes('StartIndex=500'));
    const rows = r.db.prepare('SELECT * FROM stat_library').all();
    assert.equal(rows.length, 503); assert.equal(rows[0].size_bytes, 15);
    const f = setup((url, n) => { if (n === 2) return new Error('x'); return page(500); });
    f.db.exec("INSERT INTO stat_library(item_id) VALUES ('keep')");
    await f.md.refreshLibrary();
    assert.deepEqual(f.db.prepare('SELECT item_id FROM stat_library').all().map(x => x.item_id), ['keep']);
});

test('no api key means no request', async () => {
    const r = setup({ Items: [] }, { key: '' });
    r.md.queue('a1'); await r.md.flush(); await r.md.refreshLibrary();
    assert.equal(r.calls.length, 0);
});

test('flush queues the series of a fetched episode once', async () => {
    const r = setup(url => ({ Items: url.includes('Ids=e1') ? [{ Id: 'e1', Type: 'Episode', Name: 'Ep', SeriesId: 'sr1', SeriesName: 'Show' }] : [{ Id: 'sr1', Type: 'Series', Name: 'Show', ProductionYear: 2011, Genres: ['Drama'] }] }));
    r.md.queue('e1'); await r.md.flush(); assert.equal(r.calls.length, 1);
    await r.md.flush(); assert.equal(r.calls.length, 2);
    assert.ok(r.calls[1].url.includes('Ids=sr1'));
    assert.equal(r.db.prepare('SELECT year FROM stat_items WHERE item_id=?').get('sr1').year, 2011);
    await r.md.flush(); r.md.queue('e1'); await r.md.flush(); assert.equal(r.calls.length, 2);
});

test('failures are logged and recorded; success records the library refresh time', async () => {
    const f = setup(() => new Error('down'));
    f.md.queue('x'); await f.md.flush(); await f.md.refreshLibrary();
    assert.equal(f.logs.length, 2); assert.equal(f.md.lastError.message, 'down'); assert.equal(f.md.lastError.at, 1_000_000_000); assert.equal(f.md.lastLibraryRefreshAt, null);
    const ok = setup(library([]));
    ok.t.v += 5; await ok.md.refreshLibrary();
    assert.equal(ok.md.lastLibraryRefreshAt, 1_000_000_005); assert.equal(ok.md.lastError, null);
});

test('tick retries an empty library on every flush tick and stops once it has rows', async () => {
    const r = setup((url, n) => n === 1 ? new Error('boom') : library([{ Id: 'm1', Type: 'Movie', Name: 'N' }])(url));
    await r.md.tick(); assert.equal(r.calls.length, 1); assert.equal(r.md.lastLibraryRefreshAt, null);
    await r.md.tick(); assert.equal(r.calls.length, 3); assert.equal(r.md.lastLibraryRefreshAt, 1_000_000_000);
    await r.md.tick(); assert.equal(r.calls.length, 3);
    const none = setup({ Items: [] }, { key: '' }); await none.md.tick(); assert.equal(none.calls.length, 0);
});

test('library rows keep the series name', async () => {
    const r = setup(library([{ Id: 'e1', Type: 'Episode', Name: 'Ep', SeriesId: 'sr1', SeriesName: 'Show' }]));
    await r.md.refreshLibrary();
    assert.equal(r.db.prepare('SELECT series_name FROM stat_library').get().series_name, 'Show');
});

test('refreshLibrary marks what any user has played or started in Jellyfin', async () => {
    const answers = new Map([['u1 IsPlayed', ['m1']], ['u2 IsResumable', ['m2']]]);
    const respond = url => {
        if (url.endsWith('/Users')) return [{ Id: 'u1' }, { Id: 'u2' }];
        const query = new URL(url).searchParams;
        assert.equal(query.get('CollapseBoxSetItems'), 'false');
        const ids = query.has('userId') ? answers.get(`${query.get('userId')} ${query.get('Filters')}`) ?? [] : ['m1', 'm2', 'm3'];
        return { Items: ids.map(Id => ({ Id, Type: 'Movie', Name: Id })) };
    };
    const r = setup(respond);
    await r.md.refreshLibrary();
    assert.deepEqual(r.db.prepare('SELECT item_id, ever_played FROM stat_library ORDER BY item_id').all().map(x => [x.item_id, x.ever_played]), [['m1', 1], ['m2', 1], ['m3', 0]]);
    // A failing history request keeps the previous snapshot instead of calling everything unwatched.
    const f = setup(url => url.includes('userId=u2') ? new Error('down') : respond(url));
    f.db.exec("INSERT INTO stat_library(item_id, ever_played) VALUES ('keep', 1)");
    await f.md.refreshLibrary();
    assert.deepEqual(f.db.prepare('SELECT item_id FROM stat_library').all().map(x => x.item_id), ['keep']);
});
