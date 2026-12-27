const DAY = 86_400_000, BATCH = 50, PAGE = 500, ROLES = new Set(['Actor', 'Director', 'Writer']);
const ITEM_FIELDS = 'Genres,People,Studios,MediaSources,MediaStreams,DateCreated,ProductionYear';

const sizeOf = it => { const s = (it.MediaSources ?? []).filter(m => Number.isFinite(m.Size)); return s.length ? s.reduce((a, m) => a + m.Size, 0) : null; };
const added = it => { const t = Date.parse(it.DateCreated); return Number.isNaN(t) ? null : t; };

export class StatsMetadata {
    constructor({ stats, json, jellyfinUrl, apiKey, now = Date.now, log = () => {} }) {
        this.stats = stats; this.json = json; this.url = jellyfinUrl; this.apiKey = apiKey; this.now = now; this.log = log; this.pending = new Set();
        this.lastLibraryRefreshAt = null; this.lastError = null;
    }

    queue(itemId) { if (itemId) this.pending.add(String(itemId)); }

    fail(err) {
        this.lastError = { message: String(err?.message ?? err), at: this.now() };
        try { this.log(err); } catch { /* ignore */ }
    }

    // One metadata tick: flush queued items, and retry the library snapshot while it is still empty.
    async tick() {
        await this.flush();
        if (this.apiKey() && !this.stats.db.prepare('SELECT 1 FROM stat_library LIMIT 1').get()) await this.refreshLibrary();
    }

    headers() {
        return { Authorization: `MediaBrowser Client="Jellyfin Community", Device="Analytics", DeviceId="community-analytics", Version="0.1.0", Token="${String(this.apiKey()).replace(/["\\]/g, '')}"` };
    }

    map(it) {
        const video = (it.MediaStreams ?? it.MediaSources?.[0]?.MediaStreams ?? []).find(s => s.Type === 'Video');
        const item = {
            itemId: it.Id, type: it.Type ?? null, name: it.Name ?? null, seriesId: it.SeriesId ?? null, seriesName: it.SeriesName ?? null,
            season: it.ParentIndexNumber ?? null, episode: it.IndexNumber ?? null, year: it.ProductionYear ?? null,
            runtimeMs: Number.isFinite(it.RunTimeTicks) ? Math.round(it.RunTimeTicks / 10000) : null, dateAdded: added(it), sizeBytes: sizeOf(it),
            videoHeight: video?.Height ?? null, videoWidth: video?.Width ?? null, videoCodec: video?.Codec ?? null, studios: (it.Studios ?? []).map(s => s.Name).filter(Boolean), fetchedAt: this.now(),
        };
        let actors = 0;
        const people = [];
        for (const p of it.People ?? []) {
            if (!ROLES.has(p.Type) || !p.Id) continue;
            if (p.Type === 'Actor' && actors++ >= 15) continue;
            people.push({ id: p.Id, name: p.Name ?? null, role: p.Type });
        }
        return [item, (it.Genres ?? []).filter(g => typeof g === 'string'), people];
    }

    async flush() {
        if (!this.apiKey()) return;
        const now = this.now(), ids = [];
        for (const id of this.pending) {
            const at = this.stats.itemFetchedAt(id);
            if (at != null && now - at < DAY) this.pending.delete(id);
            else if (ids.length < BATCH) ids.push(id);
        }
        if (!ids.length) return;
        try {
            const data = await this.json(`${this.url}/Items?Ids=${ids.join(',')}&Fields=${ITEM_FIELDS}&EnableImages=false`, { headers: this.headers() });
            for (const it of data?.Items ?? []) if (it?.Id) {
                this.stats.upsertItem(...this.map(it));
                if (it.Type === 'Episode' && it.SeriesId) this.queue(it.SeriesId);
            }
        } catch (err) { this.fail(err); return; }
        for (const id of ids) this.pending.delete(id);
        this.lastError = null;
    }

    // Every movie and episode matching the query, page by page.
    // Without CollapseBoxSetItems=false Jellyfin lists a collection instead of the movies in it.
    async items(query) {
        const all = [];
        for (let start = 0; ; start += PAGE) {
            const data = await this.json(`${this.url}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&CollapseBoxSetItems=false&${query}&EnableImages=false&StartIndex=${start}&Limit=${PAGE}`, { headers: this.headers() });
            const page = data?.Items ?? [];
            all.push(...page);
            if (page.length < PAGE) return all;
        }
    }

    // Ids of everything any user has played or started, from Jellyfin's own watch history (it goes back further than our plays).
    async everPlayed() {
        const ids = new Set();
        for (const user of await this.json(`${this.url}/Users`, { headers: this.headers() }) ?? [])
            for (const filter of ['IsPlayed', 'IsResumable'])
                for (const it of await this.items(`userId=${user.Id}&Filters=${filter}&EnableUserData=false`)) ids.add(it.Id);
        return ids;
    }

    async refreshLibrary() {
        if (!this.apiKey()) return;
        let rows;
        try {
            const items = await this.items('Fields=DateCreated,MediaSources'), played = await this.everPlayed();
            rows = items.map(it => ({ itemId: it.Id, type: it.Type ?? null, name: it.Name ?? null, seriesId: it.SeriesId ?? null, seriesName: it.SeriesName ?? null, dateAdded: added(it), sizeBytes: sizeOf(it), everPlayed: played.has(it.Id) }));
        } catch (err) { this.fail(err); return; }
        this.stats.replaceLibrary(rows);
        this.lastLibraryRefreshAt = this.now(); this.lastError = null;
    }
}
