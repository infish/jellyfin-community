const VIDEO_TYPES = new Set(['Movie', 'Episode', 'Video', 'MusicVideo']);
const GAP_CAP_MS = 30_000;
const LOG_EVERY_MS = 3_600_000;
const ticksToMs = t => Math.round((Number(t) || 0) / 10_000);
const isFinished = p => p.runtimeMs > 0 && p.maxPositionMs >= 0.9 * p.runtimeMs;

function reasons(v) {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    if (typeof v === 'string') return v.split(',').map(x => x.trim()).filter(Boolean);
    return [];
}

function streamLanguage(streams, index) {
    if (index === undefined || index === null || index < 0) return null;
    return streams.find(s => s.Index === index)?.Language ?? null;
}

export class StatsCollector {
    constructor({ stats, fetchSessions, onNewItem = () => {}, now = Date.now, log = () => {} }) {
        this.stats = stats; this.fetchSessions = fetchSessions; this.onNewItem = onNewItem; this.now = now; this.log = log;
        this.plays = new Map(); this.seenItems = new Set(); this.lastErrorLog = -Infinity; this.timer = null; this.lastSuccessAt = null; this.lastError = null;
        stats.closeStale(60_000);
        for (const p of stats.openPlays()) {
            this.plays.set(`${p.sessionId}:${p.itemId}`, { play: p, missing: 0 });
            this.seenItems.add(p.itemId);
        }
    }

    close(key, entry) {
        this.stats.closePlay(entry.play.id, entry.play.lastSeenAt, isFinished(entry.play));
        this.plays.delete(key);
    }

    tick(sessions) {
        const now = this.now(), present = new Set();
        for (const s of sessions ?? []) {
            const item = s.NowPlayingItem;
            if (!item || !VIDEO_TYPES.has(item.Type)) continue;
            const key = `${s.Id}:${item.Id}`;
            present.add(key);
            const ps = s.PlayState ?? {}, ti = s.TranscodingInfo, streams = item.MediaStreams ?? [];
            const fields = {
                lastSeenAt: now, runtimeMs: ticksToMs(item.RunTimeTicks), playMethod: ps.PlayMethod ?? null,
                transcodeReasons: reasons(ti?.TranscodeReasons),
                videoHeight: ti?.Height ?? streams.find(x => x.Type === 'Video')?.Height ?? null,
                audioLanguage: streamLanguage(streams, ps.AudioStreamIndex), subtitleLanguage: streamLanguage(streams, ps.SubtitleStreamIndex),
            };
            const position = ticksToMs(ps.PositionTicks);
            let entry = this.plays.get(key);
            if (entry) {
                const add = ps.IsPaused ? 0 : Math.max(0, Math.min(now - entry.play.lastSeenAt, GAP_CAP_MS));
                Object.assign(entry.play, fields, { watchedMs: entry.play.watchedMs + add, maxPositionMs: Math.max(entry.play.maxPositionMs, position) });
                entry.missing = 0;
            } else {
                entry = { missing: 0, play: { id: `${key}:${now}`, sessionId: s.Id, userId: s.UserId, userName: s.UserName, itemId: item.Id, startedAt: now,
                    watchedMs: 0, maxPositionMs: position, client: s.Client ?? null, device: s.DeviceName ?? null, ...fields } };
                this.plays.set(key, entry);
            }
            this.stats.upsertOpenPlay(entry.play);
            if (!this.seenItems.has(item.Id)) { this.seenItems.add(item.Id); this.onNewItem(item.Id); }
        }
        const live = new Set((sessions ?? []).filter(s => s.NowPlayingItem && VIDEO_TYPES.has(s.NowPlayingItem.Type)).map(s => s.Id));
        for (const [key, entry] of [...this.plays]) {
            if (present.has(key)) continue;
            if (live.has(entry.play.sessionId) || ++entry.missing >= 2) this.close(key, entry);
        }
    }

    async poll() {
        try {
            this.tick(await this.fetchSessions());
            this.lastSuccessAt = this.now(); this.lastError = null;
        } catch (err) {
            const now = this.now();
            this.lastError = { message: String(err?.message ?? err), at: now };
            if (now - this.lastErrorLog >= LOG_EVERY_MS) { this.lastErrorLog = now; try { this.log(err); } catch { /* ignore */ } }
        }
    }

    start(intervalMs) {
        this.stop();
        this.timer = setInterval(() => { this.poll(); }, intervalMs);
        this.timer.unref?.();
    }

    stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
