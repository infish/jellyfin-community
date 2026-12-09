import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { StatsStore } from '../src/stats/statsStore.js';
import { StatsCollector } from '../src/stats/collector.js';

const MIN = 600_000_000; // ticks per minute
const sess = (o = {}, item = {}, ps = {}) => ({ Id: 's1', UserId: 'u1', UserName: 'Ann', Client: 'Web', DeviceName: 'Chrome',
    NowPlayingItem: { Id: 'i1', Type: 'Movie', RunTimeTicks: 100 * MIN, ...item }, PlayState: { PositionTicks: 0, IsPaused: false, PlayMethod: 'DirectPlay', ...ps }, ...o });
function setup(db = new DatabaseSync(':memory:')) {
    const clock = { t: 1_000_000 }, now = () => clock.t;
    const stats = new StatsStore(db, now), seen = [], logs = [];
    const c = new StatsCollector({ stats, fetchSessions: async () => [], onNewItem: id => seen.push(id), now, log: e => logs.push(e) });
    const advance = ms => { clock.t += ms; };
    return { db, clock, stats, c, seen, logs, advance, rows: () => db.prepare('SELECT * FROM stat_plays ORDER BY started_at, id').all() };
}

test('unpaused time accumulates between ticks', () => {
    const { c, advance, rows } = setup();
    c.tick([sess()]); advance(10_000); c.tick([sess()]); advance(10_000); c.tick([sess()]);
    assert.equal(rows().length, 1); assert.equal(rows()[0].watched_ms, 20000);
});

test('paused time is not counted', () => {
    const { c, advance, rows } = setup();
    c.tick([sess()]); advance(10_000); c.tick([sess({}, {}, { IsPaused: true, PositionTicks: 5 * MIN })]);
    advance(10_000); c.tick([sess()]);
    assert.equal(rows()[0].watched_ms, 10000);
});

test('gap over 30 s counts as 30 s', () => {
    const { c, advance, rows } = setup();
    c.tick([sess()]); advance(120_000); c.tick([sess()]);
    assert.equal(rows()[0].watched_ms, 30000);
});

test('seeking forward adds no extra watch time', () => {
    const { c, advance, rows } = setup();
    c.tick([sess()]); advance(10_000); c.tick([sess({}, {}, { PositionTicks: 20 * MIN })]);
    assert.equal(rows()[0].watched_ms, 10000); assert.equal(rows()[0].max_position_ms, 20 * 60_000);
});

test('play closes after two missing polls and is finished at 90%', () => {
    const { c, advance, rows } = setup();
    c.tick([sess({}, {}, { PositionTicks: 95 * MIN })]); advance(10_000);
    c.tick([sess({}, {}, { PositionTicks: 96 * MIN })]); const lastSeen = c.now(); advance(10_000);
    c.tick([]); assert.equal(rows()[0].ended_at, null); advance(10_000);
    c.tick([]);
    assert.equal(rows()[0].ended_at, lastSeen); assert.equal(rows()[0].finished, 1);
});

test('unfinished play closes with finished 0', () => {
    const { c, rows } = setup();
    c.tick([sess({}, {}, { PositionTicks: 10 * MIN })]); c.tick([]); c.tick([]);
    assert.equal(rows()[0].finished, 0); assert.ok(rows()[0].ended_at);
});

test('changing item closes the old play and opens a new one', () => {
    const { c, advance, rows } = setup();
    c.tick([sess()]); advance(10_000); c.tick([sess({}, { Id: 'i2' })]);
    const r = rows(); assert.equal(r.length, 2);
    assert.equal(r[0].item_id, 'i1'); assert.ok(r[0].ended_at); assert.equal(r[1].item_id, 'i2'); assert.equal(r[1].ended_at, null);
});

test('two sessions on the same item make two plays', () => {
    const { c, rows } = setup();
    c.tick([sess(), sess({ Id: 's2', UserId: 'u2' })]);
    assert.equal(rows().length, 2);
});

test('non-video items are ignored', () => {
    const { c, rows, seen } = setup();
    c.tick([sess({}, { Type: 'Audio' }), { Id: 's9' }]);
    assert.equal(rows().length, 0); assert.deepEqual(seen, []);
});

test('onNewItem is called once per unseen item', () => {
    const { c, advance, seen } = setup();
    c.tick([sess()]); advance(10_000); c.tick([sess()]); c.tick([sess({ Id: 's2' })]); c.tick([sess({}, { Id: 'i2' })]);
    assert.deepEqual(seen, ['i1', 'i2']);
});

test('restart closes stale open plays at last_seen_at and seeds recent ones', () => {
    const db = new DatabaseSync(':memory:');
    const a = setup(db); a.c.tick([sess({}, {}, { PositionTicks: 95 * MIN })]);
    const seenAt = a.clock.t;
    const stats = new StatsStore(db, () => seenAt + 120_000);
    new StatsCollector({ stats, fetchSessions: async () => [], now: () => seenAt + 120_000 });
    const r = a.rows()[0]; assert.equal(r.ended_at, seenAt); assert.equal(r.finished, 1);
    // recent play is resumed instead
    const db2 = new DatabaseSync(':memory:'); const b = setup(db2); b.c.tick([sess()]); b.advance(10_000);
    const c2 = new StatsCollector({ stats: b.stats, fetchSessions: async () => [], now: b.c.now }); c2.tick([sess()]);
    assert.equal(b.rows().length, 1); assert.equal(b.rows()[0].watched_ms, 10000);
});

test('metadata: languages, height, transcode reasons', () => {
    const { c, rows } = setup();
    const streams = [{ Index: 0, Type: 'Video', Height: 1080 }, { Index: 1, Type: 'Audio', Language: 'eng' }, { Index: 2, Type: 'Subtitle', Language: 'fre' }];
    c.tick([sess({}, { MediaStreams: streams }, { AudioStreamIndex: 1, SubtitleStreamIndex: 2 })]);
    c.tick([sess({ TranscodingInfo: { TranscodeReasons: 'A, B', Height: 720 } }, { MediaStreams: streams }, { AudioStreamIndex: 1, SubtitleStreamIndex: -1 })]);
    const r = rows()[0]; assert.equal(r.video_height, 720); assert.equal(r.audio_language, 'eng'); assert.equal(r.subtitle_language, null);
    assert.equal(r.transcode_reasons, '["A","B"]');
});

test('poll swallows fetch errors and logs once per hour', async () => {
    const { stats, clock, logs } = setup();
    const c = new StatsCollector({ stats, fetchSessions: async () => { throw new Error('down'); }, now: () => clock.t, log: e => logs.push(e) });
    await c.poll(); await c.poll();
    assert.equal(logs.length, 1);
    clock.t += 3_600_000; await c.poll(); assert.equal(logs.length, 2);
});

test('start/stop manage an unref-ed timer', () => {
    const { c } = setup();
    c.start(1_000_000); assert.ok(c.timer); c.stop(); assert.equal(c.timer, null);
});

test('poll records lastSuccessAt and lastError, and success clears the error', async () => {
    const { c, clock } = setup();
    assert.equal(c.lastSuccessAt, null); assert.equal(c.lastError, null);
    await c.poll(); assert.equal(c.lastSuccessAt, clock.t);
    c.fetchSessions = async () => { throw new Error('nope'); };
    clock.t += 1000; await c.poll();
    assert.deepEqual(c.lastError, { message: 'nope', at: clock.t }); assert.equal(c.lastSuccessAt, clock.t - 1000);
    c.fetchSessions = async () => []; clock.t += 1000; await c.poll();
    assert.equal(c.lastError, null); assert.equal(c.lastSuccessAt, clock.t);
});
