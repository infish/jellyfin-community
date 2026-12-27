const MIN_WATCH_MS = 120000, DAY = 86400000, RANGES = ['7d', '30d', 'year', 'all'];
const sum = (rows, f = r => r.watchMs) => rows.reduce((a, r) => a + f(r), 0);
const pct = (n, d) => d ? Math.round(100 * n / d) : 0;
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const weekKey = t => { const d = new Date(t); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dayKey(d.getTime()); };
const byDesc = (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
const rank = (map, n = Infinity) => [...map].sort(byDesc).slice(0, n);
const add = (m, k, v) => m.set(k, (m.get(k) ?? 0) + v);
const share = (map, total, key) => rank(map).map(([k, v]) => ({ [key]: k, pct: pct(v, total) }));
// Resolution group of a play. Widescreen films have fewer lines (1920x800 is still 1080p), so the width counts too: it comes from
// the item's own shape, scaled to the height that was played (a transcode can be smaller than the file).
const resolutionOf = r => {
    const width = r.itemWidth && r.itemHeight ? r.height * r.itemWidth / r.itemHeight : 0, reaches = (w, h) => width >= w || r.height >= h;
    return reaches(3000, 2000) ? '4K' : reaches(1800, 1000) ? '1080p' : reaches(1200, 700) ? '720p' : 'SD';
};
const group = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
const tot = m => [...m.values()].reduce((a, b) => a + b, 0);
const distinct = (rows, f) => new Set(rows.map(f)).size;
// Weekday (Mon first) x 3-hour slot grid. Each play's watch time is spread over the slots it covered, assuming one sitting from its start.
const heatmapOf = rows => {
    const watchMs = Array.from({ length: 7 }, () => Array(8).fill(0)), people = Array.from({ length: 7 }, () => Array.from({ length: 8 }, () => new Set()));
    for (const r of rows) {
        for (let t = r.startedAt, left = r.watchMs; left > 0;) {
            const d = new Date(t), day = (d.getDay() + 6) % 7, slot = Math.floor(d.getHours() / 3);
            const part = Math.min(left, new Date(d.getFullYear(), d.getMonth(), d.getDate(), (slot + 1) * 3).getTime() - t);
            watchMs[day][slot] += part; people[day][slot].add(r.userId); left -= part; t += part;
        }
    }
    return { watchMs, viewers: people.map(row => row.map(set => set.size)) };
};

const SITTING_GAP_MS = 30 * 60000;
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const round1 = x => x == null ? null : Math.round(10 * x) / 10;
// Plays one person watched back to back (next one starting within 30 minutes of the last one ending) form one sitting.
const sittingsOf = rows => [...group(rows, r => r.userId).values()].flatMap(rs => {
    const out = [];
    for (const r of rs) {
        const last = out.at(-1);
        if (last && r.startedAt - last.endAt <= SITTING_GAP_MS) { last.plays.push(r); last.endAt = Math.max(last.endAt, r.endAt); }
        else out.push({ startedAt: r.startedAt, endAt: r.endAt, plays: [r] });
    }
    return out;
});
// Average clock time (minutes after midnight, nearest 15) of the given timestamps, on a 24-hour circle so 23:00 and 01:00 average to midnight.
const typicalMinute = times => {
    if (!times.length) return null;
    let x = 0, y = 0;
    for (const t of times) { const d = new Date(t), a = (d.getHours() * 60 + d.getMinutes()) / 1440 * 2 * Math.PI; x += Math.cos(a); y += Math.sin(a); }
    const m = (Math.atan2(y, x) / (2 * Math.PI) * 1440 + 1440) % 1440;
    return Math.round(m / 15) * 15 % 1440;
};
// Longest run of calendar days in a row with at least one play: { days, from, to } (day keys), or null without plays.
const streakOf = rows => {
    const keys = [...new Set(rows.map(r => dayKey(r.startedAt)))].sort();
    let best = null, run = null;
    for (const k of keys) {
        const [y, m, d] = run ? run.to.split('-').map(Number) : [];
        run = run && dayKey(new Date(y, m - 1, d + 1).getTime()) === k ? { ...run, days: run.days + 1, to: k } : { days: 1, from: k, to: k };
        if (!best || run.days > best.days) best = run;
    }
    return best;
};
const completionPct = rows => { const rs = rows.filter(r => r.runtimeMs > 0); return rs.length ? Math.round(100 * mean(rs.map(r => r.progress))) : null; };

export class StatsQueries {
    constructor(db, now = Date.now) { this.db = db; this.now = now; }

    window(range) {
        if (!RANGES.includes(range)) throw Object.assign(new Error('Invalid range'), { statusCode: 400 });
        const now = this.now();
        const start = range === '7d' ? now - 7 * DAY : range === '30d' ? now - 30 * DAY : range === 'year' ? new Date(new Date(now).getFullYear(), 0, 1).getTime() : 0;
        return { now, start };
    }

    // Counted plays started in [from, to), joined with item metadata, normalised for aggregation.
    plays(from, to = Infinity, userId = null, withGenres = true) {
        const rows = this.db.prepare(`SELECT p.*, i.type, i.name AS iname, i.series_id, i.series_name, COALESCE(i.year, sr.year) AS year, i.video_height AS iheight, i.video_width AS iwidth
            FROM stat_plays p LEFT JOIN stat_items i ON i.item_id = p.item_id LEFT JOIN stat_items sr ON sr.item_id = i.series_id AND i.type = 'Episode'
            WHERE p.started_at >= ? AND p.started_at < ? AND p.watched_ms >= ? AND (? IS NULL OR p.user_id = ?) ORDER BY p.started_at, p.id`)
            .all(from, Number.isFinite(to) ? to : Number.MAX_SAFE_INTEGER, MIN_WATCH_MS, userId, userId);
        const genres = withGenres ? group(this.forItems('SELECT item_id, genre FROM stat_item_genres', rows.flatMap(r => r.series_id && r.type === 'Episode' ? [r.item_id, r.series_id] : [r.item_id])), r => r.item_id) : new Map();
        const genresOf = r => { const own = genres.get(r.item_id); return (own ?? (r.type === 'Episode' && r.series_id ? genres.get(r.series_id) : null) ?? []).map(g => g.genre); };
        return rows.map(r => {
            const episode = r.type === 'Episode', rt = r.runtime_ms || 0;
            return { id: r.id, userId: r.user_id, userName: r.user_name, itemId: r.item_id, key: episode && r.series_id ? r.series_id : r.item_id,
                title: episode ? (r.series_name ?? r.iname ?? 'Unknown title') : (r.iname ?? 'Unknown title'), type: r.type ? (episode ? 'Series' : r.type) : null,
                episode, startedAt: r.started_at, endAt: r.ended_at ?? r.last_seen_at, watchMs: r.watched_ms, runtimeMs: rt, progress: rt ? Math.min(1, r.max_position_ms / rt) : 0,
                finished: rt > 0 && r.max_position_ms >= 0.9 * rt, method: r.play_method, reasons: JSON.parse(r.transcode_reasons || '[]'),
                height: r.video_height ?? r.iheight ?? null, itemHeight: r.iheight, itemWidth: r.iwidth, audio: r.audio_language, subtitle: r.subtitle_language, device: r.device, year: r.year,
                genres: genresOf(r) };
        });
    }

    // Rows of a "SELECT item_id, ..." query restricted to the given item ids (one statement, chunked for the bind limit).
    forItems(sql, ids, extra = '', params = []) {
        const uniq = [...new Set(ids)], out = [];
        for (let i = 0; i < uniq.length; i += 500) {
            const chunk = uniq.slice(i, i + 500);
            out.push(...this.db.prepare(`${sql} WHERE item_id IN (${chunk.map(() => '?').join(',')})${extra}`).all(...chunk, ...params));
        }
        return out;
    }

    watchSum(from, to = Number.MAX_SAFE_INTEGER) {
        return this.db.prepare('SELECT COALESCE(SUM(watched_ms), 0) AS s FROM stat_plays WHERE watched_ms >= ? AND started_at >= ? AND started_at < ?').get(MIN_WATCH_MS, from, to).s;
    }

    // When the first play was recorded, or null.
    since() { return this.db.prepare('SELECT MIN(started_at) AS t FROM stat_plays').get().t; }

    // Watch time in the equally long period before the range, or null when stats don't cover all of it.
    previousWatchMs(range) {
        const { now, start } = this.window(range), from = start - (now - start), since = this.since();
        return range === 'all' || since == null || since > from ? null : this.watchSum(from, start);
    }

    genreMs(rows) { const m = new Map(); for (const r of rows) for (const g of r.genres) add(m, g, r.watchMs); return m; }
    topGenre(rows) { return rank(this.genreMs(rows), 1)[0]?.[0] ?? null; }

    peopleByRole(rows) {
        const m = { Actor: new Map(), Director: new Map() };
        // Episodes and their series: an episode without its own people of a role borrows the series' (see people()).
        for (const p of this.forItems('SELECT item_id, name, role FROM stat_item_people', rows.flatMap(r => r.episode && r.key !== r.itemId ? [r.itemId, r.key] : [r.itemId]), " AND role IN ('Actor', 'Director')")) {
            const g = m[p.role]; if (!g.has(p.item_id)) g.set(p.item_id, []); g.get(p.item_id).push(p);
        }
        return m;
    }

    people(people, rows, n) {
        const ms = new Map(), titles = new Map();
        for (const r of rows) for (const p of new Set((people.get(r.itemId) ?? (r.episode ? people.get(r.key) : null) ?? []).map(x => x.name).filter(Boolean))) {
            add(ms, p, r.watchMs); (titles.get(p) ?? titles.set(p, new Set()).get(p)).add(r.key);
        }
        return rank(ms, n).map(([name, watchMs]) => ({ name, watchMs, titles: titles.get(name).size }));
    }

    // Days covered by the range: its length so far, not counting time before stats began, or since the first given play for 'all'.
    // Never less than the days that had a play, so the average per day can't exceed the one per day with watching.
    rangeDays(range, rows, activeDays) {
        const { now, start } = this.window(range), from = range === 'all' ? rows[0]?.startedAt ?? now : Math.max(start, this.since() ?? now);
        return Math.max(1, activeDays, (now - from) / DAY);
    }

    averages(range, rows) {
        const total = sum(rows), viewers = distinct(rows, r => r.userId), activeDays = distinct(rows, r => dayKey(r.startedAt)), sittings = sittingsOf(rows);
        const showSittings = sittings.map(x => x.plays.filter(r => r.episode).length).filter(Boolean);
        return {
            perDayMs: Math.round(total / this.rangeDays(range, rows, activeDays)), perViewerMs: viewers ? Math.round(total / viewers) : null,
            perActiveDayMs: activeDays ? Math.round(total / activeDays) : null, activeDays,
            sittingMs: sittings.length ? Math.round(mean(sittings.map(x => sum(x.plays)))) : null, sittings: sittings.length,
            episodesPerSitting: round1(mean(showSittings)),
            completionPct: { movies: completionPct(rows.filter(r => !r.episode)), episodes: completionPct(rows.filter(r => r.episode)) },
            typicalStartMinute: typicalMinute(sittings.map(x => x.startedAt)),
            streak: streakOf(rows),
            // Best single-person streak (ties go to the earlier run, then the name).
            personStreak: viewers > 1 ? [...group(rows, r => r.userId).values()].map(rs => ({ name: rs.at(-1).userName, ...streakOf(rs) }))
                .sort((x, y) => y.days - x.days || x.from.localeCompare(y.from) || String(x.name).localeCompare(String(y.name)))[0] : null,
        };
    }

    // Days from an item being added to the library to its first counted play (first play in the range), for items added after stats began.
    addedToWatched(range) {
        const { start } = this.window(range);
        const rows = this.db.prepare(`SELECT i.type, i.date_added AS added, MIN(p.started_at) AS first FROM stat_items i JOIN stat_plays p ON p.item_id = i.item_id
            WHERE p.watched_ms >= ? AND i.date_added IS NOT NULL AND i.date_added >= (SELECT MIN(started_at) FROM stat_plays)
            GROUP BY i.item_id HAVING first >= ?`).all(MIN_WATCH_MS, start);
        const days = rs => rs.length ? round1(mean(rs.map(r => Math.max(0, r.first - r.added) / DAY))) : null;
        const eps = rows.filter(r => r.type === 'Episode'), movies = rows.filter(r => r.type !== 'Episode');
        return { movies: days(movies), movieCount: movies.length, episodes: days(eps), episodeCount: eps.length };
    }

    overview(range) {
        const { now, start } = this.window(range), rows = this.plays(start), byRole = this.peopleByRole(rows);
        // Top people separately for shows (episode plays) and movies (everything else), as the per-day chart splits them.
        const shows = rows.filter(r => r.episode), movies = rows.filter(r => !r.episode);
        const split = byPerson => ({ shows: this.people(byPerson, shows, 10), movies: this.people(byPerson, movies, 10) });
        const days = new Map();
        // Zero-fill one entry per local calendar day from the range start (first counted play for 'all') through today.
        const first = range === 'all' ? rows[0]?.startedAt : start;
        if (first != null) for (const d = new Date(first); dayKey(d.getTime()) <= dayKey(now); d.setDate(d.getDate() + 1)) days.set(dayKey(d.getTime()), { movieMs: 0, seriesMs: 0 });
        for (const r of rows) { const d = days.get(dayKey(r.startedAt)) ?? days.set(dayKey(r.startedAt), { movieMs: 0, seriesMs: 0 }).get(dayKey(r.startedAt)); d[r.episode ? 'seriesMs' : 'movieMs'] += r.watchMs; }
        const viewers = [...group(rows, r => r.userId)].map(([userId, rs]) => ({ userId, name: rs.at(-1).userName, watchMs: sum(rs), plays: rs.length, topGenre: this.topGenre(rs) }));
        const titles = [...group(rows, r => r.key)].map(([itemId, rs]) => ({ itemId, name: rs.at(-1).title, type: rs.at(-1).type, plays: rs.length, watchMs: sum(rs),
            viewers: distinct(rs, r => r.userId), finishedPct: pct(rs.filter(r => r.finished).length, rs.length) }));
        const resolution = { '4K': 0, '1080p': 0, '720p': 0, SD: 0 }, playMethod = { DirectPlay: 0, DirectStream: 0, Transcode: 0 }, devices = new Map();
        for (const r of rows) {
            if (r.height != null) resolution[resolutionOf(r)] += r.watchMs;
            if (r.method in playMethod) playMethod[r.method] += r.watchMs;
            if (r.device) add(devices, r.device, r.watchMs);
        }
        return {
            totals: { watchMs: sum(rows), plays: rows.length, activeViewers: viewers.length, titles: distinct(rows, r => r.itemId), movies: distinct(rows.filter(r => !r.episode), r => r.itemId), episodes: distinct(rows.filter(r => r.episode), r => r.itemId) },
            previousWatchMs: this.previousWatchMs(range),
            perDay: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
            viewers: viewers.sort((a, b) => b.watchMs - a.watchMs || a.name?.localeCompare(b.name)),
            titles: titles.sort((a, b) => b.watchMs - a.watchMs || a.name.localeCompare(b.name)).slice(0, 20),
            genres: rank(this.genreMs(rows)).map(([genre, watchMs]) => ({ genre, watchMs })),
            actors: split(byRole.Actor), directors: split(byRole.Director), resolution, playMethod,
            devices: rank(devices).map(([device, watchMs]) => ({ device, watchMs })),
            activity: heatmapOf(rows),
            averages: { ...this.averages(range, rows), addedToWatchedDays: this.addedToWatched(range) },
        };
    }

    insights(range) {
        const { start } = this.window(range), rows = this.plays(start, Infinity, null, false), seen = new Set(rows.map(r => r.itemId));
        // Library counts are per title: a movie, or a series (all of its episodes together).
        // "Never watched" also asks Jellyfin's own history, which is older than our plays.
        const played = new Set(this.db.prepare('SELECT DISTINCT item_id AS k FROM stat_plays WHERE watched_ms >= ?').all(MIN_WATCH_MS).map(r => r.k));
        const lib = [...group(this.db.prepare('SELECT item_id, type, name, series_id, series_name, date_added, size_bytes, ever_played FROM stat_library').all(), l => l.type === 'Episode' && l.series_id ? l.series_id : l.item_id)]
            .map(([key, ls]) => { const sized = ls.filter(l => l.size_bytes != null), series = ls[0].type === 'Episode' && ls[0].series_id;
                return { key, name: series ? (ls.find(l => l.series_name)?.series_name ?? ls[0].name) : ls[0].name, size_bytes: sized.length ? sized.reduce((a, l) => a + l.size_bytes, 0) : null,
                    anyAdded: ls.some(l => l.date_added != null && l.date_added >= start), played: ls.some(l => l.ever_played || played.has(l.item_id)), seen: ls.some(l => seen.has(l.item_id)) }; });
        const never = lib.filter(l => !l.played), added = lib.filter(l => l.anyAdded);
        const givenUp = [...group(rows, r => r.key)].filter(([, rs]) => distinct(rs, r => r.userId) >= 2 && rs.every(r => r.progress <= 0.3)).map(([itemId, rs]) => ({ itemId, name: rs.at(-1).title }));
        // A series is "started" in range when it has no counted episode play before the range; its in-range plays then cover the last 14 days.
        const earlier = new Set(this.db.prepare(`SELECT DISTINCT COALESCE(i.series_id, p.item_id) AS k FROM stat_plays p JOIN stat_items i ON i.item_id = p.item_id
            WHERE i.type = 'Episode' AND p.watched_ms >= ? AND p.started_at < ?`).all(MIN_WATCH_MS, start).map(r => r.k));
        const epRows = rows.filter(r => r.episode), startedSeries = [...new Set(epRows.map(r => r.key))].filter(k => !earlier.has(k));
        const recent = new Set(epRows.filter(r => r.startedAt >= this.now() - 14 * DAY).map(r => r.key));
        const reasons = new Map(), decades = new Map(), audio = new Map(), tc = rows.filter(r => r.reasons.length);
        for (const r of tc) for (const x of new Set(r.reasons)) add(reasons, x, 1);
        for (const r of rows) { if (r.year) add(decades, `${Math.floor(r.year / 10) * 10}s`, 1); if (r.audio) add(audio, r.audio, 1); }
        return {
            neverWatched: { count: never.length, total: lib.length, biggest: never.sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0)).slice(0, 5).map(l => ({ name: l.name, sizeBytes: l.size_bytes })) },
            givenUp, newAdditionsWatchedPct: pct(added.filter(l => l.seen || seen.has(l.key)).length, added.length),
            seriesFollowing: { started: startedSeries.length, continuing: startedSeries.filter(k => recent.has(k)).length },
            peak: this.peak(rows), transcodeReasons: share(reasons, tc.length, 'reason'), decades: share(decades, tot(decades), 'decade'),
            audioLanguages: share(audio, tot(audio), 'lang'), subtitlesOnPct: pct(rows.filter(r => r.subtitle).length, rows.length),
        };
    }

    peak(rows) {
        const ev = rows.flatMap(r => [[r.startedAt, 1, r], [Math.max(r.endAt, r.startedAt), -1, r]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const live = new Set(); let best = { streams: 0, at: null, transcoding: 0 };
        for (const [t, d, r] of ev) {
            if (d < 0) { live.delete(r); continue; }
            live.add(r);
            if (live.size > best.streams) best = { streams: live.size, at: t, transcoding: [...live].filter(x => x.method === 'Transcode').length };
        }
        return best;
    }

    title(itemId, range) {
        const { start } = this.window(range), rows = this.plays(start).filter(r => r.key === itemId || r.itemId === itemId);
        const row = this.db.prepare('SELECT * FROM stat_items WHERE item_id = ?').get(itemId);
        const ep = this.db.prepare('SELECT series_name FROM stat_items WHERE series_id = ? LIMIT 1').get(itemId);
        if (!row && !ep && !rows.length) return null;
        const item = row ? { itemId, type: row.type, name: row.name, year: row.year, seriesName: row.series_name, genres: this.db.prepare('SELECT genre FROM stat_item_genres WHERE item_id = ? ORDER BY genre').all(itemId).map(g => g.genre) }
            : { itemId, type: 'Series', name: ep?.series_name ?? rows.at(-1)?.title ?? 'Unknown title', year: null, seriesName: null, genres: [] };
        const dropoff = Array.from({ length: 20 }, (_, k) => pct(rows.filter(r => r.progress >= (k + 1) * 0.05 - 1e-9).length, rows.length));
        const who = [...group(rows, r => r.userId)].map(([, rs]) => { const last = rs.at(-1); return { name: last.userName, lastAt: last.startedAt, progressPct: Math.round(100 * Math.max(...rs.map(r => r.progress))),
            finishedCount: rs.filter(r => r.finished).length, device: last.device }; }).sort((a, b) => b.lastAt - a.lastAt);
        const weeks = new Map(); for (const r of rows) add(weeks, weekKey(r.startedAt), 1);
        return { item, plays: rows.length, viewers: distinct(rows, r => r.userId), watchMs: sum(rows), finishedPct: pct(rows.filter(r => r.finished).length, rows.length), dropoff, who,
            perWeek: [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([week, plays]) => ({ week, plays })) };
    }

    viewer(userId, range) {
        const { start } = this.window(range);
        if (!this.db.prepare('SELECT 1 FROM stat_plays WHERE user_id = ? AND watched_ms >= ? LIMIT 1').get(userId, MIN_WATCH_MS)) return null;
        const rows = this.plays(start, Infinity, userId), total = this.watchSum(start);
        const heatmap = heatmapOf(rows).watchMs, devices = new Map();
        for (const r of rows) if (r.device) add(devices, r.device, r.watchMs);
        const name = rows.at(-1)?.userName ?? this.db.prepare('SELECT user_name FROM stat_plays WHERE user_id = ? ORDER BY started_at DESC LIMIT 1').get(userId).user_name;
        const titles = [...group(rows, r => r.key)].map(([itemId, rs]) => ({ itemId, name: rs.at(-1).title, watchMs: sum(rs), genre: this.topGenre(rs) }))
            .sort((a, b) => b.watchMs - a.watchMs || a.name.localeCompare(b.name)).slice(0, 10);
        return { name, watchMs: sum(rows), sharePct: pct(sum(rows), total), plays: rows.length, movies: rows.filter(r => !r.episode).length, episodes: rows.filter(r => r.episode).length,
            topGenre: this.topGenre(rows), heatmap, titles, averages: this.averages(range, rows), devices: rank(devices).map(([device, ms]) => ({ device, pct: pct(ms, sum(rows)) })) };
    }
}
