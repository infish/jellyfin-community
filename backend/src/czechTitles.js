// Gives films and shows that are originally Czech their Czech name, texts and
// pictures. Jellyfin only has one language per library or per title, so this
// sets the language on each Czech title and asks Jellyfin to fetch it again,
// the same as doing it by hand in "Edit metadata". Other titles are not touched.
//
// Left alone: locked titles, and titles that already have a language chosen.
// Each title is handled once, so one that is switched back by hand stays so.
import { CzechCollections } from './czechCollections.js';

const PAGE = 500;
export const LOOKUPS_PER_RUN = 50;
// Jellyfin saves every episode along with a show, which can take a while.
const WRITE_TIMEOUT_MS = 60_000;
const REFRESH = new URLSearchParams({ metadataRefreshMode: 'FullRefresh', imageRefreshMode: 'FullRefresh', replaceAllMetadata: 'true', replaceAllImages: 'true' });
export const tmdbId = item => /^\d{1,10}$/.test(item.ProviderIds?.Tmdb ?? '') ? item.ProviderIds.Tmdb : '';
const isFree = item => !item.LockData && !item.PreferredMetadataLanguage;

export class CzechTitles {
    constructor({ db, json, jellyfinUrl, apiKey, tmdbToken, log = () => {} }) {
        this.json = json; this.url = jellyfinUrl; this.apiKey = apiKey; this.tmdbToken = tmdbToken; this.log = log;
        this.running = false; this.closed = false;
        // state: 'other' = not Czech, 'started' = switched but not refreshed yet, 'done'.
        db.exec('CREATE TABLE IF NOT EXISTS czech_titles (item_id TEXT PRIMARY KEY, tmdb_id TEXT NOT NULL, state TEXT NOT NULL)');
        const find = db.prepare('SELECT state FROM czech_titles WHERE item_id = ? AND tmdb_id = ?');
        const save = db.prepare('INSERT OR REPLACE INTO czech_titles (item_id, tmdb_id, state) VALUES (?, ?, ?)');
        this.stateOf = item => find.get(item.Id, tmdbId(item))?.state;
        this.remember = (item, state) => save.run(item.Id, tmdbId(item), state);
    }

    jellyfin(path, options = {}, timeoutMs) {
        const token = String(this.apiKey()).replace(/["\\]/g, '');
        const Authorization = `MediaBrowser Client="Jellyfin Community", Device="Czech titles", DeviceId="community-czech-titles", Version="0.1.0", Token="${token}"`;
        return this.json(`${this.url}${path}`, { ...options, headers: { ...options.headers, Authorization } }, timeoutMs);
    }

    // Without CollapseBoxSetItems=false Jellyfin lists a collection instead of the titles in it.
    async library() {
        const items = [];
        for (let start = 0; ; start += PAGE) {
            const page = (await this.jellyfin(`/Items?Recursive=true&IncludeItemTypes=Movie,Series&CollapseBoxSetItems=false&Fields=ProviderIds,OriginalLanguage,Settings,Genres,DateCreated&EnableImages=false&SortBy=DateCreated,SortName&StartIndex=${start}&Limit=${PAGE}`))?.Items ?? [];
            items.push(...page);
            if (page.length < PAGE) return items;
        }
    }

    // Older titles have no original language in Jellyfin. A title TMDB doesn't know counts as not Czech.
    async lookUp(item) {
        try {
            const data = await this.json(`https://api.themoviedb.org/3/${item.Type === 'Series' ? 'tv' : 'movie'}/${tmdbId(item)}`, { headers: { Authorization: `Bearer ${this.tmdbToken()}` } });
            return data.original_language;
        } catch (err) {
            if (err.statusCode === 404) return 'unknown';
            throw err;
        }
    }

    // What an earlier check found out about a title that has no original language in Jellyfin.
    knownLanguage(item) {
        const state = this.stateOf(item);
        return state === 'other' ? 'other' : state ? 'cs' : undefined;
    }

    async adminId() {
        const users = await this.jellyfin('/Users');
        const admin = users.find(user => user.Policy?.IsAdministrator && !user.Policy.IsDisabled);
        if (!admin) throw new Error('No Jellyfin administrator found');
        return admin.Id;
    }

    async makeCzech(item, adminId) {
        const path = `/Items/${encodeURIComponent(item.Id)}`;
        // Jellyfin clears whatever is missing from an edit, so send back the whole title, freshly read.
        const full = await this.jellyfin(`${path}?userId=${encodeURIComponent(adminId)}`);
        // Already switched by an earlier run that didn't get to the refresh.
        const switched = this.stateOf(item) === 'started' && !full.LockData && full.PreferredMetadataLanguage === 'cs';
        if (!switched) {
            if (!isFree(full)) return this.remember(item, 'done');
            const changed = { ...full, PreferredMetadataLanguage: 'cs', PreferredMetadataCountryCode: 'CZ' };
            // Without this the genre lists would show both "Comedy" and "Komedie".
            if (full.Genres?.length) changed.LockedFields = [...new Set([...full.LockedFields ?? [], 'Genres'])];
            this.remember(item, 'started');
            await this.jellyfin(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changed) }, WRITE_TIMEOUT_MS);
        }
        await this.jellyfin(`${path}/Refresh?${REFRESH}`, { method: 'POST' }, WRITE_TIMEOUT_MS);
        this.remember(item, 'done');
    }

    async run() {
        if (this.running || !this.apiKey()) return;
        this.running = true;
        try {
            let lookups = this.tmdbToken() ? LOOKUPS_PER_RUN : 0, adminId;
            for (const item of await this.library()) {
                if (this.closed) return;
                const state = this.stateOf(item);
                if (state === 'done' || (state !== 'started' && !isFree(item))) continue;
                let language = state === 'started' ? 'cs' : item.OriginalLanguage;
                if (!language) {
                    if (state === 'other' || !tmdbId(item) || !lookups) continue;
                    lookups--;
                    try { language = await this.lookUp(item); } catch (err) { this.log(err); lookups = 0; continue; }
                    if (language !== 'cs') this.remember(item, 'other');
                }
                if (language !== 'cs') continue;
                try {
                    adminId ??= await this.adminId();
                    await this.makeCzech(item, adminId);
                } catch (err) { this.log(err); }
            }
        } catch (err) { this.log(err); } finally { this.running = false; }
    }
}

export function registerCzechTitles(app, store, upstreams, config) {
    const titles = new CzechTitles({
        db: store.db, json: (...args) => upstreams.json(...args), jellyfinUrl: config.jellyfinUrl,
        apiKey: () => app.requestBoard?.libraryApiKey || '', tmdbToken: () => config.tmdbReadToken || '',
        log: err => app.log.warn({ err }, 'Czech titles check failed')
    });
    const collections = new CzechCollections({
        db: store.db, titles, tmdbToken: () => config.tmdbReadToken || '',
        log: err => app.log.warn({ err }, 'Czech collections check failed')
    });
    const check = async () => {
        if (config.czechTitlesEnabled) await titles.run();
        if (config.czechCollectionsEnabled && !titles.closed) await collections.run();
    };
    let timer;
    app.addHook('onReady', async () => {
        if (!(config.czechTitlesEnabled || config.czechCollectionsEnabled) || config.mockUpstreams) return;
        timer = setInterval(() => void check(), config.czechTitlesIntervalMs);
        timer.unref();
        void check();
    });
    app.addHook('onClose', async () => {
        titles.closed = collections.closed = true; clearInterval(timer);
        while (titles.running || collections.running) await new Promise(resolve => setTimeout(resolve, 10));
    });
}
