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
    assert.deepEqual(o.perDay, [
        { day: new Date(at(3)).toLocaleDateString('sv'), movieMs: 5 * MIN, seriesMs: 0 },
        { day: new Date(at(2)).toLocaleDateString('sv'), movieMs: 0, seriesMs: 30 * MIN },
        { day: new Date(at(1)).toLocaleDateString('sv'), movieMs: 60 * MIN, seriesMs: 0 }]);
    assert.deepEqual(o.viewers.map(v => [v.userId, v.name, v.watchMs, v.plays, v.topGenre]), [['u1', 'Ann', 60 * MIN, 1, 'Crime'], ['u2', 'Bob', 30 * MIN, 1, 'Drama'], ['u3', 'Cy', 5 * MIN, 1, null]]);
    assert.deepEqual(o.titles.map(t => [t.itemId, t.name, t.type, t.plays, t.viewers, t.finishedPct]), [['m1', 'Heat', 'Movie', 1, 1, 0], ['sr1', 'Show', 'Series', 1, 1, 100], ['zz', 'Unknown title', null, 1, 1, 0]]);
    assert.deepEqual(o.genres, [{ genre: 'Crime', watchMs: 60 * MIN }, { genre: 'Drama', watchMs: 90 * MIN }].sort((a, b) => b.watchMs - a.watchMs));
    assert.deepEqual(o.actors, [{ name: 'Pacino', watchMs: 60 * MIN, titles: 1 }]);
    assert.deepEqual(o.directors, [{ name: 'Mann', watchMs: 60 * MIN, titles: 1 }]);
    assert.deepEqual(o.resolution, { '4K': 30 * MIN, '1080p': 60 * MIN, '720p': 0, SD: 0 });
    assert.deepEqual(o.playMethod, { DirectPlay: 60 * MIN, DirectStream: 5 * MIN, Transcode: 30 * MIN });
    assert.deepEqual(o.devices, [{ device: 'TV', watchMs: 65 * MIN }, { device: 'Phone', watchMs: 30 * MIN }]);
});

test('series titles roll up episodes', () => {
    const { s, q, add } = setup();
    s.upsertItem({ itemId: 'e1', type: 'Episode', name: 'A', seriesId: 'sr1', seriesName: 'Show' });
    s.upsertItem({ itemId: 'e2', type: 'Episode', name: 'B', seriesId: 'sr1', seriesName: 'Show' });
    add({ itemId: 'e1' }); add({ itemId: 'e2', userId: 'u2', userName: 'Bob' });
    const o = q.overview('7d');
    assert.equal(o.titles.length, 1);
    assert.deepEqual(o.titles[0], { itemId: 'sr1', name: 'Show', type: 'Series', plays: 2, watchMs: 120 * MIN, viewers: 2, finishedPct: 0 });
    assert.equal(o.totals.titles, 1); assert.equal(o.totals.episodes, 2);
});

test('year range starts on 1 January local time', () => {
    const now = new Date(2026, 2, 1, 12).getTime();
    const s = new StatsStore(new DatabaseSync(':memory:'), () => now);
    const q = new StatsQueries(s.db, () => now);
    s.upsertOpenPlay(play({ startedAt: new Date(2025, 11, 31, 23, 30).getTime() }));
    s.upsertOpenPlay(play({ startedAt: new Date(2026, 0, 1, 0, 30).getTime() }));
    assert.equal(q.overview('year').totals.plays, 1);
    assert.equal(q.overview('all').totals.plays, 2);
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
        { itemId: 'm4', type: 'Movie', name: 'Small', dateAdded: at(50), sizeBytes: 1 }]);
    add({ itemId: 'm1', playMethod: 'Transcode', transcodeReasons: ['AudioCodecNotSupported', 'ContainerNotSupported'], subtitleLanguage: 'eng' });
    add({ itemId: 'm1', playMethod: 'Transcode', userId: 'u2', userName: 'Bob', transcodeReasons: ['AudioCodecNotSupported'], audioLanguage: 'fra', startedAt: at(1, 12), lastSeenAt: at(1, 13) });
    add({ itemId: 'm2', maxPositionMs: 10 * MIN }); add({ itemId: 'm2', userId: 'u2', userName: 'Bob', maxPositionMs: 20 * MIN, startedAt: at(2) });
    add({ itemId: 'e1', startedAt: at(5) });
    const i = q.insights('7d');
    assert.equal(i.neverWatched.count, 2); assert.equal(i.neverWatched.total, 4);
    assert.deepEqual(i.neverWatched.biggest.map(b => b.name), ['Big', 'Small']);
    assert.deepEqual(i.givenUp, [{ itemId: 'm2', name: 'Abandoned' }]);
    assert.equal(i.newAdditionsWatchedPct, 50); // m1 and m3 added in range, m1 watched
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
