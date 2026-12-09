import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { StatsStore } from '../src/stats/statsStore.js';

const play = (o = {}) => ({ id: 'p1', sessionId: 's1', userId: 'u1', userName: 'Ann', itemId: 'i1', startedAt: 1000, lastSeenAt: 1000, watchedMs: 0, maxPositionMs: 0, runtimeMs: 100000, playMethod: 'DirectPlay', transcodeReasons: [], videoHeight: 1080, audioLanguage: 'eng', subtitleLanguage: null, client: 'Web', device: 'Chrome', ...o });

test('stats store creates tables idempotently', () => {
    const db = new DatabaseSync(':memory:');
    new StatsStore(db); new StatsStore(db);
    assert.equal(db.prepare('SELECT count(*) c FROM migrations WHERE version=20').get().c, 1);
    const store = new Store(':memory:'); assert.ok(store.stats); store.close();
});

test('upsertOpenPlay then closePlay persists finished flag', () => {
    const s = new StatsStore(new DatabaseSync(':memory:'));
    s.upsertOpenPlay(play({ transcodeReasons: ['AudioCodecNotSupported'] }));
    s.upsertOpenPlay(play({ lastSeenAt: 2000, watchedMs: 1000, maxPositionMs: 5000, transcodeReasons: ['AudioCodecNotSupported'] }));
    const open = s.openPlays();
    assert.equal(open.length, 1);
    assert.deepEqual(open[0].transcodeReasons, ['AudioCodecNotSupported']);
    assert.equal(open[0].watchedMs, 1000); assert.equal(open[0].subtitleLanguage, null);
    s.closePlay('p1', 3000, true);
    assert.deepEqual(s.openPlays(), []);
    const row = s.db.prepare('SELECT ended_at, finished FROM stat_plays WHERE id=?').get('p1');
    assert.equal(row.ended_at, 3000); assert.equal(row.finished, 1);
});

test('closeStale closes plays whose last_seen_at is older than the cutoff at last_seen_at', () => {
    let now = 100000;
    const s = new StatsStore(new DatabaseSync(':memory:'), () => now);
    s.upsertOpenPlay(play({ id: 'old', lastSeenAt: 10000, maxPositionMs: 95000 }));
    s.upsertOpenPlay(play({ id: 'old2', lastSeenAt: 20000, maxPositionMs: 1000 }));
    s.upsertOpenPlay(play({ id: 'fresh', lastSeenAt: 99000 }));
    s.closeStale(60000);
    const rows = Object.fromEntries(s.db.prepare('SELECT * FROM stat_plays').all().map(r => [r.id, r]));
    assert.equal(rows.old.ended_at, 10000); assert.equal(rows.old.finished, 1);
    assert.equal(rows.old2.ended_at, 20000); assert.equal(rows.old2.finished, 0);
    assert.equal(rows.fresh.ended_at, null);
});

test('upsertItem replaces genres and people', () => {
    const s = new StatsStore(new DatabaseSync(':memory:'));
    const item = { itemId: 'i1', type: 'Movie', name: 'M', seriesId: null, seriesName: null, season: null, episode: null, year: 2020, runtimeMs: 1, dateAdded: 5, sizeBytes: 9, videoHeight: 1080, videoCodec: 'h264', studios: ['A'], fetchedAt: 42 };
    assert.equal(s.itemFetchedAt('i1'), null);
    s.upsertItem(item, ['Drama', 'Comedy'], [{ id: 'x', name: 'X', role: 'Actor' }, { id: 'y', name: 'Y', role: 'Director' }]);
    s.upsertItem(item, ['Drama'], [{ id: 'x', name: 'X', role: 'Actor' }]);
    assert.equal(s.itemFetchedAt('i1'), 42);
    assert.deepEqual(s.db.prepare('SELECT genre FROM stat_item_genres').all().map(r => r.genre), ['Drama']);
    assert.equal(s.db.prepare('SELECT count(*) c FROM stat_item_people').get().c, 1);
    assert.deepEqual(JSON.parse(s.db.prepare('SELECT studios FROM stat_items').get().studios), ['A']);
});

test('replaceLibrary replaces the whole table', () => {
    const s = new StatsStore(new DatabaseSync(':memory:'), () => 77);
    s.replaceLibrary([{ itemId: 'a', type: 'Movie', name: 'A', seriesId: null, dateAdded: 1, sizeBytes: 2 }]);
    s.replaceLibrary([{ itemId: 'b', type: 'Movie', name: 'B', seriesId: null, dateAdded: 1, sizeBytes: 2 }]);
    const rows = s.db.prepare('SELECT item_id, seen_at FROM stat_library').all();
    assert.deepEqual(rows.map(r => [r.item_id, r.seen_at]), [['b', 77]]);
});
