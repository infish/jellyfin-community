import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { StatsStore } from '../src/stats/statsStore.js';
import { StatsQueries } from '../src/stats/queries.js';

const MIN = 60000, DAY = 86400000;
const NOW = new Date(2026, 11, 9, 12).getTime(); // 9 Dec 2026 noon local
const at = (daysAgo, hour = 12) => new Date(2026, 11, 9 - daysAgo, hour).getTime();
let n = 0;
const play = (o = {}) => ({ id: `p${++n}`, sessionId: 's', userId: 'u1', userName: 'Ann', itemId: 'm1', startedAt: at(1), lastSeenAt: at(1), watchedMs: 60 * MIN, maxPositionMs: 60 * MIN,
    runtimeMs: 100 * MIN, playMethod: 'DirectPlay', transcodeReasons: [], videoHeight: 1080, audioLanguage: 'eng', subtitleLanguage: null, client: 'Web', device: 'TV', ...o });

function setup() {
    const s = new StatsStore(new DatabaseSync(':memory:'), () => NOW);
    const q = new StatsQueries(s.db, () => NOW);
    const add = (o, close = true) => { const p = play(o); s.upsertOpenPlay(p); if (close) s.closePlay(p.id, p.endedAt ?? p.lastSeenAt, p.maxPositionMs >= 0.9 * p.runtimeMs); return p; };
    return { s, q, add };
}

test('plays under 2 minutes are excluded', () => {
    const { q, add } = setup();
    add({ watchedMs: 119999 }); add({ watchedMs: 120000 });
    const o = q.overview('7d');
    assert.equal(o.totals.plays, 1); assert.equal(o.totals.watchMs, 120000);
});

test('invalid range throws 400', () => {
    const { q } = setup();
    assert.throws(() => q.overview('bogus'), e => e.statusCode === 400);
    assert.throws(() => q.viewer('u1', 'x'), e => e.statusCode === 400);
});

test('overview totals, perDay, viewers, genres, people, resolution, method, devices, previous window', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat', year: 1995 }, ['Crime', 'Drama'], [{ id: 'a1', name: 'Pacino', role: 'Actor' }, { id: 'd1', name: 'Mann', role: 'Director' }]);
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'Pilot', seriesId: 'sr1', seriesName: 'Show' }, ['Drama']);
    add({ itemId: 'm1' });
    add({ itemId: 'e1', userId: 'u2', userName: 'Bob', watchedMs: 30 * MIN, maxPositionMs: 100 * MIN, startedAt: at(2), playMethod: 'Transcode', videoHeight: 2160, device: 'Phone' });
    add({ itemId: 'm1', startedAt: at(10), userId: 'u1', watchedMs: 10 * MIN }); // previous window (7..14 days ago)
    add({ itemId: 'm1', startedAt: at(20), watchedMs: 10 * MIN });
    add({ itemId: 'zz', userId: 'u3', userName: 'Cy', startedAt: at(3), watchedMs: 5 * MIN, videoHeight: null, playMethod: 'DirectStream' });
    const o = q.overview('7d');
    assert.deepEqual(o.totals, { watchMs: 95 * MIN, plays: 3, activeViewers: 3, titles: 3, movies: 2, episodes: 1 });
    assert.equal(o.previousWatchMs, 10 * MIN);
    assert.equal(q.overview('all').previousWatchMs, null);
    assert.equal(q.overview('30d').totals.plays, 5);
    const dk = n => new Date(at(n)).toLocaleDateString('sv');
    assert.deepEqual(o.perDay, [7, 6, 5, 4, 3, 2, 1, 0].map(n => ({ day: dk(n), movieMs: n === 3 ? 5 * MIN : n === 1 ? 60 * MIN : 0, seriesMs: n === 2 ? 30 * MIN : 0 })));
    assert.deepEqual(o.viewers.map(v => [v.userId, v.name, v.watchMs, v.plays, v.topGenre]), [['u1', 'Ann', 60 * MIN, 1, 'Crime'], ['u2', 'Bob', 30 * MIN, 1, 'Drama'], ['u3', 'Cy', 5 * MIN, 1, null]]);
    assert.deepEqual(o.titles.map(t => [t.itemId, t.name, t.type, t.plays, t.viewers, t.finishedPct]), [['m1', 'Heat', 'Movie', 1, 1, 0], ['sr1', 'Show', 'Series', 1, 1, 100], ['zz', 'Unknown title', null, 1, 1, 0]]);
    assert.deepEqual(o.genres, [{ genre: 'Crime', watchMs: 60 * MIN }, { genre: 'Drama', watchMs: 90 * MIN }].sort((a, b) => b.watchMs - a.watchMs));
    assert.deepEqual(o.actors, { shows: [], movies: [{ name: 'Pacino', watchMs: 60 * MIN, titles: 1 }] });
    assert.deepEqual(o.directors, { shows: [], movies: [{ name: 'Mann', watchMs: 60 * MIN, titles: 1 }] });
    assert.deepEqual(o.resolution, { '4K': 30 * MIN, '1080p': 60 * MIN, '720p': 0, SD: 0 });
    assert.deepEqual(o.playMethod, { DirectPlay: 60 * MIN, DirectStream: 5 * MIN, Transcode: 30 * MIN });
    assert.deepEqual(o.devices, [{ device: 'TV', watchMs: 65 * MIN }, { device: 'Phone', watchMs: 30 * MIN }]);
});

test('top people split into shows and movies; episodes without own people borrow the series people', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Matrix' }, [], [{ id: 'a1', name: 'Reeves', role: 'Actor' }, { id: 'd1', name: 'Wachowski', role: 'Director' }]);
    s.upsertItem({ itemId: 'sr1', type: 'Series', name: 'SG-1' }, [], [{ id: 'a2', name: 'Tapping', role: 'Actor' }, { id: 'a1', name: 'Reeves', role: 'Actor' }]);
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'SG-1' }, [], [{ id: 'a3', name: 'Shanks', role: 'Actor' }, { id: 'd2', name: 'DeLuise', role: 'Director' }]);
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'SG-1' }); // no own people: borrows SG-1 actors
    add({ itemId: 'm1', watchedMs: 50 * MIN }); add({ itemId: 'e1', watchedMs: 40 * MIN }); add({ itemId: 'e2', watchedMs: 30 * MIN });
    const o = q.overview('7d');
    assert.deepEqual(o.actors, {
        shows: [{ name: 'Shanks', watchMs: 40 * MIN, titles: 1 }, { name: 'Reeves', watchMs: 30 * MIN, titles: 1 }, { name: 'Tapping', watchMs: 30 * MIN, titles: 1 }],
        movies: [{ name: 'Reeves', watchMs: 50 * MIN, titles: 1 }] });
    assert.deepEqual(o.directors, { shows: [{ name: 'DeLuise', watchMs: 40 * MIN, titles: 1 }], movies: [{ name: 'Wachowski', watchMs: 50 * MIN, titles: 1 }] });
});

test('series titles roll up episodes', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'Show' });
    add({ itemId: 'e1' }); add({ itemId: 'e2', userId: 'u2', userName: 'Bob' });
    const o = q.overview('7d');
    assert.equal(o.titles.length, 1);
    assert.deepEqual(o.titles[0], { itemId: 'sr1', name: 'Show', type: 'Series', plays: 2, watchMs: 120 * MIN, viewers: 2, finishedPct: 0 });
    assert.equal(o.totals.titles, 2); assert.equal(o.totals.episodes, 2);
});

test('year range starts on 1 January local time', () => {
    const now = new Date(2026, 2, 1, 12).getTime();
    const s = new StatsStore(new DatabaseSync(':memory:'), () => now);
    const q = new StatsQueries(s.db, () => now);
    s.upsertOpenPlay(play({ startedAt: new Date(2025, 9, 1).getTime() }));
    s.upsertOpenPlay(play({ startedAt: new Date(2025, 11, 31, 23, 30).getTime() }));
    s.upsertOpenPlay(play({ startedAt: new Date(2026, 0, 1, 0, 30).getTime() }));
    assert.equal(q.overview('year').totals.plays, 1);
    assert.equal(q.overview('all').totals.plays, 3);
    assert.equal(q.overview('year').previousWatchMs, 60 * MIN);
});

test('insights', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat', year: 1995 });
    s.upsertItem({ itemId: 'm2', type: 'Movie', name: 'Abandoned', year: 2004 });
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    s.replaceLibrary([
        { itemId: 'm1', type: 'Movie', name: 'Heat', dateAdded: at(1), sizeBytes: 5 },
        { itemId: 'm2', type: 'Movie', name: 'Abandoned', dateAdded: at(40), sizeBytes: 6 },
        { itemId: 'm3', type: 'Movie', name: 'Big', dateAdded: at(2), sizeBytes: 900 },
        { itemId: 'm4', type: 'Movie', name: 'Small', dateAdded: at(50), sizeBytes: 1 },
        { itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show', dateAdded: at(40), sizeBytes: 7 },
        { itemId: 'e8', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'Show', dateAdded: at(40), sizeBytes: 8 },
        { itemId: 'e2', type: 'Episode', name: 'C', seriesId: 'sr2', seriesName: 'Other', dateAdded: at(3), sizeBytes: 400 },
        { itemId: 'e3', type: 'Episode', name: 'D', seriesId: 'sr2', seriesName: 'Other', dateAdded: at(4), sizeBytes: 600 }]);
    add({ itemId: 'm1', playMethod: 'Transcode', transcodeReasons: ['AudioCodecNotSupported', 'ContainerNotSupported'], subtitleLanguage: 'eng' });
    add({ itemId: 'm1', playMethod: 'Transcode', userId: 'u2', userName: 'Bob', transcodeReasons: ['AudioCodecNotSupported'], audioLanguage: 'fra', startedAt: at(1, 12), lastSeenAt: at(1, 13) });
    add({ itemId: 'm2', maxPositionMs: 10 * MIN }); add({ itemId: 'm2', userId: 'u2', userName: 'Bob', maxPositionMs: 20 * MIN, startedAt: at(2) });
    add({ itemId: 'e1', startedAt: at(5) });
    const i = q.insights('7d');
    assert.equal(i.neverWatched.count, 3); assert.equal(i.neverWatched.total, 6); // m3, m4 and series sr2; sr1 has a counted play
    assert.deepEqual(i.neverWatched.biggest, [{ name: 'Other', sizeBytes: 1000 }, { name: 'Big', sizeBytes: 900 }, { name: 'Small', sizeBytes: 1 }]);
    assert.deepEqual(i.givenUp, [{ itemId: 'm2', name: 'Abandoned' }]);
    assert.equal(i.newAdditionsWatchedPct, 33); // titles added in range: m1, m3, sr2 (two episodes count once); only m1 watched
    assert.deepEqual(i.seriesFollowing, { started: 1, continuing: 1 });
    assert.deepEqual(i.transcodeReasons, [{ reason: 'AudioCodecNotSupported', pct: 100 }, { reason: 'ContainerNotSupported', pct: 50 }]);
    assert.deepEqual(i.decades, [{ decade: '1990s', pct: 50 }, { decade: '2000s', pct: 50 }]);
    assert.deepEqual(i.audioLanguages, [{ lang: 'eng', pct: 80 }, { lang: 'fra', pct: 20 }]);
    assert.equal(i.subtitlesOnPct, 20);
});

test('peak counts overlapping plays', () => {
    const { q, add } = setup();
    const t = at(2, 20);
    add({ startedAt: t, lastSeenAt: t + 60 * MIN, playMethod: 'Transcode' });
    add({ startedAt: t + 10 * MIN, lastSeenAt: t + 70 * MIN });
    add({ startedAt: t + 20 * MIN, lastSeenAt: t + 80 * MIN });
    add({ startedAt: t + 90 * MIN, lastSeenAt: t + 150 * MIN });
    assert.deepEqual(q.insights('7d').peak, { streams: 3, at: t + 20 * MIN, transcoding: 1 });
});

test('title dropoff for a single half-watched play is 100 for the first 10 buckets and 0 after', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat', year: 1995 }, ['Crime']);
    add({ itemId: 'm1', maxPositionMs: 50 * MIN });
    const t = q.title('m1', '7d');
    assert.deepEqual(t.dropoff, [...Array(10).fill(100), ...Array(10).fill(0)]);
    assert.equal(t.item.name, 'Heat'); assert.equal(t.plays, 1); assert.equal(t.finishedPct, 0);
    assert.equal(t.who[0].name, 'Ann'); assert.equal(t.who[0].progressPct, 50); assert.equal(t.who[0].device, 'TV');
    assert.equal(t.perWeek.length, 1); assert.equal(t.perWeek[0].plays, 1);
    assert.equal(q.title('nope', '7d'), null);
});

test('title aggregates a series id', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'Show' });
    add({ itemId: 'e1', maxPositionMs: 100 * MIN }); add({ itemId: 'e2', userId: 'u2', userName: 'Bob' });
    const t = q.title('sr1', 'all');
    assert.equal(t.plays, 2); assert.equal(t.viewers, 2); assert.equal(t.finishedPct, 50); assert.equal(t.item.name, 'Show');
    assert.equal(t.who.find(w => w.name === 'Ann').finishedCount, 1);
});

test('viewer', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat' }, ['Crime']);
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' }, ['Drama']);
    // Dec 9 2026 is a Wednesday: 1 day ago is Tuesday (row 1), noon is bucket 4.
    add({ itemId: 'm1' });
    add({ itemId: 'e1', startedAt: at(0, 9), lastSeenAt: at(0, 9), watchedMs: 20 * MIN, device: 'Phone' }); // Wednesday row 2, bucket 3
    add({ itemId: 'm1', userId: 'u2', userName: 'Bob', watchedMs: 20 * MIN });
    assert.equal(q.viewer('ghost', '7d'), null);
    const v = q.viewer('u1', '7d');
    assert.equal(v.name, 'Ann'); assert.equal(v.watchMs, 80 * MIN); assert.equal(v.sharePct, 80); assert.equal(v.plays, 2);
    assert.equal(v.movies, 1); assert.equal(v.episodes, 1); assert.equal(v.topGenre, 'Crime');
    assert.equal(v.heatmap.length, 7); assert.ok(v.heatmap.every(r => r.length === 8));
    assert.equal(v.heatmap[1][4], 60 * MIN); assert.equal(v.heatmap[2][3], 20 * MIN);
    assert.deepEqual(v.titles, [{ itemId: 'm1', name: 'Heat', watchMs: 60 * MIN, genre: 'Crime' }, { itemId: 'sr1', name: 'Show', watchMs: 20 * MIN, genre: 'Drama' }]);
    assert.deepEqual(v.devices, [{ device: 'TV', pct: 75 }, { device: 'Phone', pct: 25 }]);
});

test('totals count distinct items: titles = movies + episodes', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat' });
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    add({ itemId: 'm1' }); add({ itemId: 'm1', startedAt: at(2), lastSeenAt: at(2) });
    add({ itemId: 'e1' }); add({ itemId: 'e1', startedAt: at(2), lastSeenAt: at(2) });
    const t = q.overview('7d').totals;
    assert.equal(t.plays, 4); assert.equal(t.titles, 2); assert.equal(t.movies, 1); assert.equal(t.episodes, 1);
});

test('viewer is null when the user has no counted play', () => {
    const { q, add } = setup();
    add({ watchedMs: 1 * MIN });
    assert.equal(q.viewer('u1', '7d'), null);
    assert.equal(q.viewer('u1', 'all'), null);
    add({ startedAt: at(40), lastSeenAt: at(40) });
    assert.equal(q.viewer('u1', '7d').plays, 0);
});

test('perDay is zero-filled from range start through today', () => {
    const { q, add } = setup();
    add({ startedAt: at(5), lastSeenAt: at(5) }); add({ startedAt: at(1), lastSeenAt: at(1), watchedMs: 30 * MIN });
    const dk = n => new Date(at(n)).toLocaleDateString('sv');
    const d7 = q.overview('7d').perDay;
    assert.equal(d7.length, 8); assert.equal(d7[0].day, dk(7)); assert.equal(d7.at(-1).day, dk(0));
    assert.deepEqual(d7[0], { day: dk(7), movieMs: 0, seriesMs: 0 }); assert.deepEqual(d7.at(-1), { day: dk(0), movieMs: 0, seriesMs: 0 });
    assert.equal(d7[2].movieMs, 60 * MIN); assert.equal(d7[6].movieMs, 30 * MIN);
    const all = q.overview('all').perDay;
    assert.equal(all.length, 6); assert.equal(all[0].day, dk(5)); assert.equal(all.at(-1).day, dk(0));
    assert.deepEqual(setup().q.overview('all').perDay, []);
});

// Records every row returned by queries touching the given table.
function spy(db, table) {
    const rows = []; let calls = 0, prepare = db.prepare.bind(db);
    db.prepare = sql => {
        const st = prepare(sql);
        if (!sql.includes(table)) return st;
        const all = st.all.bind(st);
        st.all = (...a) => { calls++; const r = all(...a); rows.push(...r); return r; };
        return st;
    };
    return { rows, get calls() { return calls; } };
}

test('genre and people tables are loaded once per call and only for played items', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat' }, ['Crime'], [{ id: 'a1', name: 'Pacino', role: 'Actor' }, { id: 'd1', name: 'Mann', role: 'Director' }]);
    s.upsertItem({ itemId: 'm2', type: 'Movie', name: 'Old' }, ['Western'], [{ id: 'a2', name: 'Eastwood', role: 'Actor' }]);
    add({ itemId: 'm1' }); add({ itemId: 'm2', startedAt: at(40), lastSeenAt: at(40) });
    const g = spy(s.db, 'stat_item_genres'), p = spy(s.db, 'stat_item_people');
    q.overview('7d');
    assert.equal(g.calls, 1); assert.equal(p.calls, 1);
    assert.deepEqual(g.rows.map(r => r.item_id), ['m1']); assert.ok(p.rows.every(r => r.item_id === 'm1') && p.rows.length === 2);
    const g2 = spy(s.db, 'stat_item_genres'); q.viewer('u1', '7d');
    assert.ok(g2.calls <= 1); assert.ok(g2.rows.every(r => r.item_id === 'm1'));
});

test('insights and viewer only load range-scoped plays', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat' }, ['Crime']);
    add({ itemId: 'm1' }); add({ itemId: 'm1', userId: 'u2', userName: 'Bob', startedAt: at(60), lastSeenAt: at(60) });
    const pl = spy(s.db, 'FROM stat_plays p');
    q.insights('7d'); q.viewer('u1', '7d');
    assert.ok(pl.rows.length > 0); assert.ok(pl.rows.every(r => r.started_at >= at(7)));
});

test('episodes without genres or year fall back to the series row', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'sr1', type: 'Series', name: 'Show', year: 2011 }, ['Fantasy', 'Drama']);
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'Pilot', seriesId: 'sr1', seriesName: 'Show' });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'Two', seriesId: 'sr1', seriesName: 'Show' }, []);
    add({ itemId: 'e1' }); add({ itemId: 'e2', startedAt: at(2) });
    const o = q.overview('7d');
    assert.deepEqual(o.genres, [{ genre: 'Drama', watchMs: 120 * MIN }, { genre: 'Fantasy', watchMs: 120 * MIN }]);
    assert.equal(o.viewers[0].topGenre, 'Drama');
    assert.equal(q.viewer('u1', '7d').topGenre, 'Drama');
    assert.deepEqual(q.insights('7d').decades, [{ decade: '2010s', pct: 100 }]);
    const t = q.title('sr1', '7d');
    assert.equal(t.item.type, 'Series'); assert.equal(t.item.year, 2011); assert.deepEqual(t.item.genres, ['Drama', 'Fantasy']);
});

test('overview activity heat map spreads watch time over the slots a play covered', () => {
    const { q, add } = setup();
    add({ startedAt: at(1, 14), watchedMs: 90 * MIN, maxPositionMs: 90 * MIN }); // Tue 14:00-15:30
    add({ userId: 'u2', userName: 'Bob', startedAt: at(1, 13), watchedMs: 30 * MIN, maxPositionMs: 30 * MIN }); // Tue 13:00-13:30
    add({ startedAt: at(2, 23), watchedMs: 120 * MIN, maxPositionMs: 120 * MIN }); // Mon 23:00 to Tue 01:00
    const { watchMs, viewers } = q.overview('7d').activity;
    assert.equal(watchMs.length, 7); assert.ok(watchMs.every(r => r.length === 8));
    assert.equal(watchMs[1][4], 90 * MIN); assert.equal(watchMs[1][5], 30 * MIN);
    assert.equal(viewers[1][4], 2); assert.equal(viewers[1][5], 1);
    assert.equal(watchMs[0][7], 60 * MIN); assert.equal(watchMs[1][0], 60 * MIN);
    assert.equal(watchMs.flat().reduce((a, b) => a + b, 0), 240 * MIN);
});

test('averages: per day, per viewer, per active day, sittings, episodes per sitting, completion, typical start', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'Heat' });
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'Show' });
    add({ itemId: 'm1', startedAt: at(20) }); // stats began before the range
    // Ann, 2 days ago: two episodes back to back (one sitting), starting 22:00 and 22:50.
    add({ itemId: 'e1', startedAt: at(2, 22), lastSeenAt: at(2, 22) + 45 * MIN, watchedMs: 45 * MIN, maxPositionMs: 50 * MIN, runtimeMs: 50 * MIN });
    add({ itemId: 'e2', startedAt: at(2, 22) + 50 * MIN, lastSeenAt: at(2, 23) + 30 * MIN, watchedMs: 15 * MIN, maxPositionMs: 25 * MIN, runtimeMs: 50 * MIN });
    // Ann, 1 day ago at 02:00: a movie, a sitting of its own. Bob, same day 00:00: one episode.
    add({ itemId: 'm1', startedAt: at(1, 2), lastSeenAt: at(1, 3), watchedMs: 60 * MIN, maxPositionMs: 75 * MIN, runtimeMs: 100 * MIN });
    add({ itemId: 'e1', userId: 'u2', userName: 'Bob', startedAt: at(1, 0), lastSeenAt: at(1, 0) + 30 * MIN, watchedMs: 30 * MIN, maxPositionMs: 0, runtimeMs: 0 });
    const a = q.overview('7d').averages;
    assert.equal(a.perDayMs, Math.round(150 * MIN / 7));
    assert.equal(a.perViewerMs, 75 * MIN);
    assert.equal(a.activeDays, 2); assert.equal(a.perActiveDayMs, 75 * MIN);
    assert.equal(a.sittings, 3); assert.equal(a.sittingMs, 50 * MIN);
    assert.equal(a.episodesPerSitting, 1.5);
    assert.deepEqual(a.completionPct, { movies: 75, episodes: 75 }); // the play with no runtime is left out
    assert.equal(a.typicalStartMinute, 0); // 22:00, 00:00 and 02:00 average to midnight
    const v = q.viewer('u1', '7d').averages;
    assert.equal(v.sittings, 2); assert.equal(v.sittingMs, 60 * MIN); assert.equal(v.episodesPerSitting, 2); assert.equal(v.typicalStartMinute, 0);
});

test('averages are empty without plays, and "all" counts days from the first play', () => {
    const { q, add } = setup();
    const a = q.overview('30d').averages;
    assert.deepEqual([a.perDayMs, a.perViewerMs, a.perActiveDayMs, a.sittingMs, a.episodesPerSitting, a.typicalStartMinute], [0, null, null, null, null, null]);
    assert.deepEqual(a.completionPct, { movies: null, episodes: null });
    add({ startedAt: at(2), lastSeenAt: at(2), watchedMs: 40 * MIN });
    assert.equal(q.overview('all').averages.perDayMs, 20 * MIN);
});

test('days from added to first watched only count items added after stats began', () => {
    const { s, q, add } = setup();
    add({ itemId: 'old', startedAt: at(10), lastSeenAt: at(10) }); // stats began 10 days ago
    s.upsertItem({ itemId: 'old', type: 'Movie', name: 'Old', dateAdded: at(300) });
    s.upsertItem({ itemId: 'm1', type: 'Movie', name: 'New', dateAdded: at(5) });
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', dateAdded: at(4) });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', dateAdded: at(3) });
    add({ itemId: 'm1', startedAt: at(2), lastSeenAt: at(2) }); add({ itemId: 'm1', startedAt: at(1), lastSeenAt: at(1) }); // first watch counts
    add({ itemId: 'e1', startedAt: at(3), lastSeenAt: at(3) }); add({ itemId: 'e2', startedAt: at(1), lastSeenAt: at(1) });
    assert.deepEqual(q.overview('7d').averages.addedToWatchedDays, { movies: 3, movieCount: 1, episodes: 1.5, episodeCount: 2 });
    assert.deepEqual(q.overview('all').averages.addedToWatchedDays.movieCount, 1);
});

test('longest daily streak, for everyone and the best single person', () => {
    const { q, add } = setup();
    const dk = n => new Date(at(n)).toLocaleDateString('sv');
    for (const d of [6, 5, 4]) add({ startedAt: at(d), lastSeenAt: at(d) }); // Ann: 3 days in a row
    for (const d of [3, 1, 0]) add({ userId: 'u2', userName: 'Bob', startedAt: at(d), lastSeenAt: at(d) }); // Bob: 2 in a row
    const a = q.overview('7d').averages;
    assert.deepEqual(a.streak, { days: 4, from: dk(6), to: dk(3) });
    assert.deepEqual(a.personStreak, { name: 'Ann', days: 3, from: dk(6), to: dk(4) });
    const v = q.viewer('u2', '7d').averages;
    assert.deepEqual(v.streak, { days: 2, from: dk(1), to: dk(0) }); assert.equal(v.personStreak, null);
    assert.equal(setup().q.overview('7d').averages.streak, null);
});

test('averages and the previous period only use time that stats cover', () => {
    const { q, add } = setup();
    add({ startedAt: at(10), watchedMs: 60 * MIN });
    add({ startedAt: at(5), watchedMs: 40 * MIN });
    assert.equal(q.overview('30d').averages.perDayMs, 10 * MIN); // 10 days of stats, not 30
    assert.equal(q.overview('7d').averages.perDayMs, Math.round(40 * MIN / 7));
    assert.equal(q.overview('7d').previousWatchMs, null); // the 7 days before were only partly covered
    add({ startedAt: at(15), watchedMs: 5 * MIN });
    assert.equal(q.overview('7d').previousWatchMs, 60 * MIN);
});

test('average per day never exceeds the average per day with watching', () => {
    const { q, add } = setup();
    for (const [days, hour] of [[2, 20], [1, 12], [0, 8]]) add({ startedAt: at(days, hour), watchedMs: 30 * MIN });
    const a = q.overview('all').averages;
    assert.equal(a.activeDays, 3); assert.equal(a.perDayMs, 30 * MIN); assert.equal(a.perActiveDayMs, 30 * MIN);
});

test('resolution counts widescreen films by width, also when transcoded smaller', () => {
    const { s, q, add } = setup();
    const film = (itemId, videoWidth, videoHeight) => s.upsertItem({ itemId, type: 'Movie', name: itemId, videoWidth, videoHeight });
    film('wide', 1920, 800); film('wide4k', 3840, 1600); film('old', 1480, 1080); film('wide720', 1280, 536);
    add({ itemId: 'wide', videoHeight: 800, watchedMs: 10 * MIN });
    add({ itemId: 'wide', videoHeight: 534, watchedMs: 20 * MIN }); // transcoded to 1280 wide
    add({ itemId: 'wide4k', videoHeight: 1600, watchedMs: 30 * MIN });
    add({ itemId: 'old', videoHeight: 1080, watchedMs: 40 * MIN });
    add({ itemId: 'wide720', videoHeight: 536, watchedMs: 50 * MIN });
    add({ itemId: 'unknown', videoHeight: 480, watchedMs: 60 * MIN });
    assert.deepEqual(q.overview('7d').resolution, { '4K': 30 * MIN, '1080p': 50 * MIN, '720p': 70 * MIN, SD: 60 * MIN });
});

test('never watched leaves out titles Jellyfin itself knows were played', () => {
    const { s, q } = setup();
    const row = (itemId, o = {}) => ({ itemId, type: 'Movie', name: itemId, ...o });
    const episode = (itemId, seriesName, o) => row(itemId, { type: 'Episode', seriesId: `id-${seriesName}`, seriesName, ...o });
    s.replaceLibrary([row('seen', { everPlayed: true }), row('unseen'), episode('a1', 'A', { everPlayed: true }), episode('a2', 'A'), episode('b1', 'B')]);
    const { neverWatched } = q.insights('all');
    assert.equal(neverWatched.total, 4);
    assert.deepEqual(neverWatched.biggest.map(x => x.name).sort(), ['B', 'unseen']);
});
