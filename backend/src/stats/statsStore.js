const PLAY_COLS = ['id', 'session_id', 'user_id', 'user_name', 'item_id', 'started_at', 'last_seen_at', 'watched_ms', 'max_position_ms', 'runtime_ms', 'play_method', 'transcode_reasons', 'video_height', 'audio_language', 'subtitle_language', 'client', 'device'];

export class StatsStore {
    constructor(db, now = Date.now) {
        this.db = db; this.now = now;
        this.migrate();
    }

    migrate() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS stat_plays(
                id TEXT PRIMARY KEY,
                session_id TEXT, user_id TEXT, user_name TEXT, item_id TEXT,
                started_at INTEGER NOT NULL,
                last_seen_at INTEGER NOT NULL,
                ended_at INTEGER,
                watched_ms INTEGER NOT NULL DEFAULT 0,
                max_position_ms INTEGER NOT NULL DEFAULT 0,
                runtime_ms INTEGER NOT NULL DEFAULT 0,
                play_method TEXT,
                transcode_reasons TEXT NOT NULL DEFAULT '[]',
                video_height INTEGER,
                audio_language TEXT,
                subtitle_language TEXT,
                client TEXT, device TEXT,
                finished INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS stat_plays_started ON stat_plays(started_at);
            CREATE INDEX IF NOT EXISTS stat_plays_user ON stat_plays(user_id, started_at);
            CREATE INDEX IF NOT EXISTS stat_plays_item ON stat_plays(item_id, started_at);
            CREATE INDEX IF NOT EXISTS stat_plays_open ON stat_plays(last_seen_at) WHERE ended_at IS NULL;
            CREATE TABLE IF NOT EXISTS stat_items(
                item_id TEXT PRIMARY KEY,
                type TEXT, name TEXT, series_id TEXT, series_name TEXT,
                season INTEGER, episode INTEGER, year INTEGER, runtime_ms INTEGER,
                date_added INTEGER, size_bytes INTEGER, video_height INTEGER, video_width INTEGER, video_codec TEXT,
                studios TEXT NOT NULL DEFAULT '[]',
                fetched_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS stat_item_genres(
                item_id TEXT NOT NULL, genre TEXT NOT NULL,
                PRIMARY KEY(item_id, genre)
            );
            CREATE TABLE IF NOT EXISTS stat_item_people(
                item_id TEXT NOT NULL, person_id TEXT NOT NULL, name TEXT,
                role TEXT NOT NULL CHECK(role IN ('Actor','Director','Writer')),
                PRIMARY KEY(item_id, person_id, role)
            );
            CREATE TABLE IF NOT EXISTS stat_library(
                item_id TEXT PRIMARY KEY,
                type TEXT, name TEXT, series_id TEXT, series_name TEXT,
                date_added INTEGER, size_bytes INTEGER, seen_at INTEGER,
                ever_played INTEGER NOT NULL DEFAULT 0
            );
            INSERT OR IGNORE INTO migrations(version, applied_at) VALUES (20, datetime('now'));
        `);
        const missing = (table, column) => !this.db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
        if (missing('stat_library', 'series_name')) this.db.exec('ALTER TABLE stat_library ADD COLUMN series_name TEXT');
        if (missing('stat_library', 'ever_played')) this.db.exec('ALTER TABLE stat_library ADD COLUMN ever_played INTEGER NOT NULL DEFAULT 0');
        // Clearing fetched_at lets the items saved without a width be fetched again right away (see itemsWithoutWidth).
        if (missing('stat_items', 'video_width')) this.db.exec('ALTER TABLE stat_items ADD COLUMN video_width INTEGER; UPDATE stat_items SET fetched_at = NULL');
    }

    tx(fn) {
        this.db.exec('BEGIN');
        try { fn(); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }

    upsertOpenPlay(p) {
        this.db.prepare(`INSERT INTO stat_plays(${PLAY_COLS.join(',')}) VALUES (${PLAY_COLS.map(() => '?').join(',')})
            ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at, watched_ms=excluded.watched_ms, max_position_ms=excluded.max_position_ms,
              runtime_ms=excluded.runtime_ms, play_method=excluded.play_method, transcode_reasons=excluded.transcode_reasons, video_height=excluded.video_height,
              audio_language=excluded.audio_language, subtitle_language=excluded.subtitle_language`).run(
            p.id, p.sessionId ?? null, p.userId ?? null, p.userName ?? null, p.itemId ?? null, p.startedAt, p.lastSeenAt, p.watchedMs ?? 0, p.maxPositionMs ?? 0,
            p.runtimeMs ?? 0, p.playMethod ?? null, JSON.stringify(p.transcodeReasons ?? []), p.videoHeight ?? null, p.audioLanguage ?? null,
            p.subtitleLanguage ?? null, p.client ?? null, p.device ?? null);
    }

    closePlay(id, endedAt, finished) {
        this.db.prepare('UPDATE stat_plays SET ended_at=?, finished=? WHERE id=?').run(endedAt, finished ? 1 : 0, id);
    }

    openPlays() {
        return this.db.prepare('SELECT * FROM stat_plays WHERE ended_at IS NULL ORDER BY started_at, id').all().map(r => ({
            id: r.id, sessionId: r.session_id, userId: r.user_id, userName: r.user_name, itemId: r.item_id, startedAt: r.started_at,
            lastSeenAt: r.last_seen_at, endedAt: r.ended_at, watchedMs: r.watched_ms, maxPositionMs: r.max_position_ms, runtimeMs: r.runtime_ms,
            playMethod: r.play_method, transcodeReasons: JSON.parse(r.transcode_reasons || '[]'), videoHeight: r.video_height,
            audioLanguage: r.audio_language, subtitleLanguage: r.subtitle_language, client: r.client, device: r.device, finished: r.finished,
        }));
    }

    closeStale(olderThanMs) {
        const cutoff = this.now() - olderThanMs;
        return this.db.prepare(`UPDATE stat_plays SET ended_at=last_seen_at,
            finished=CASE WHEN runtime_ms>0 AND max_position_ms>=0.9*runtime_ms THEN 1 ELSE 0 END
            WHERE ended_at IS NULL AND last_seen_at<?`).run(cutoff).changes;
    }

    upsertItem(i, genres = [], people = []) {
        this.tx(() => {
            this.db.prepare(`INSERT OR REPLACE INTO stat_items(item_id,type,name,series_id,series_name,season,episode,year,runtime_ms,date_added,size_bytes,video_height,video_width,video_codec,studios,fetched_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(i.itemId, i.type ?? null, i.name ?? null, i.seriesId ?? null, i.seriesName ?? null, i.season ?? null,
                i.episode ?? null, i.year ?? null, i.runtimeMs ?? null, i.dateAdded ?? null, i.sizeBytes ?? null, i.videoHeight ?? null, i.videoWidth ?? null, i.videoCodec ?? null,
                JSON.stringify(i.studios ?? []), i.fetchedAt ?? this.now());
            this.db.prepare('DELETE FROM stat_item_genres WHERE item_id=?').run(i.itemId);
            this.db.prepare('DELETE FROM stat_item_people WHERE item_id=?').run(i.itemId);
            const g = this.db.prepare('INSERT OR IGNORE INTO stat_item_genres(item_id,genre) VALUES (?,?)');
            for (const x of genres) g.run(i.itemId, x);
            const p = this.db.prepare('INSERT OR IGNORE INTO stat_item_people(item_id,person_id,name,role) VALUES (?,?,?,?)');
            for (const x of people) p.run(i.itemId, x.id, x.name ?? null, x.role);
        });
    }

    itemsWithoutWidth() {
        return this.db.prepare('SELECT item_id FROM stat_items WHERE video_height IS NOT NULL AND video_width IS NULL').all().map(r => r.item_id);
    }

    itemFetchedAt(itemId) {
        return this.db.prepare('SELECT fetched_at FROM stat_items WHERE item_id=?').get(itemId)?.fetched_at ?? null;
    }

    replaceLibrary(rows) {
        const seen = this.now();
        this.tx(() => {
            this.db.exec('DELETE FROM stat_library');
            const ins = this.db.prepare('INSERT OR REPLACE INTO stat_library(item_id,type,name,series_id,series_name,date_added,size_bytes,seen_at,ever_played) VALUES (?,?,?,?,?,?,?,?,?)');
            for (const r of rows) ins.run(r.itemId, r.type ?? null, r.name ?? null, r.seriesId ?? null, r.seriesName ?? null, r.dateAdded ?? null, r.sizeBytes ?? null, seen, r.everPlayed ? 1 : 0);
        });
    }
}
