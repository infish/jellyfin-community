// Puts new films that are originally Czech into the two collections made
// by hand: fairy tales (genre Fantasy) into "České Pohádky", the rest into
// "České Filmy". The collections are found by name and never created here.
//
// Nothing is ever taken out, and each film is handled once, so one that is moved
// or removed by hand stays that way. A film already in either collection is left alone.
import { LOOKUPS_PER_RUN, tmdbId } from './czechTitles.js';

export const FILMS = 'České Filmy', FAIRY_TALES = 'České Pohádky';
const DAY = 86_400_000, ADDED_PER_RUN = 100, WRITE_TIMEOUT_MS = 60_000;
const sameName = (a, b) => String(a ?? '').normalize('NFC').trim().toLowerCase() === b.toLowerCase();

export class CzechCollections {
    constructor({ db, titles, tmdbToken, now = Date.now, log = () => {} }) {
        this.titles = titles; this.tmdbToken = tmdbToken; this.now = now; this.log = log;
        this.running = false; this.closed = false;
        // state: 'other' = TMDB says not Czech, 'filed' = handled, never touched again.
        db.exec('CREATE TABLE IF NOT EXISTS czech_collection_items (item_id TEXT PRIMARY KEY, tmdb_id TEXT NOT NULL, state TEXT NOT NULL)');
        const find = db.prepare('SELECT tmdb_id, state FROM czech_collection_items WHERE item_id = ?');
        const save = db.prepare('INSERT OR REPLACE INTO czech_collection_items (item_id, tmdb_id, state) VALUES (?, ?, ?)');
        this.stateOf = item => {
            const row = find.get(item.Id);
            // Matched to another film since: look it up again.
            return row?.state === 'other' && row.tmdb_id !== tmdbId(item) ? undefined : row?.state;
        };
        this.remember = (item, state) => save.run(item.Id, tmdbId(item), state);
    }

    // The two collections that exist, each with the ids of what is in it.
    async collections(adminId) {
        const user = encodeURIComponent(adminId);
        const all = (await this.titles.jellyfin(`/Items?userId=${user}&Recursive=true&IncludeItemTypes=BoxSet&EnableImages=false`))?.Items ?? [];
        const found = new Map();
        for (const name of [FILMS, FAIRY_TALES]) {
            const collection = all.find(item => sameName(item.Name, name));
            if (!collection) continue;
            const inside = await this.titles.jellyfin(`/Items?userId=${user}&ParentId=${encodeURIComponent(collection.Id)}&EnableImages=false`);
            if (!Array.isArray(inside?.Items)) throw new Error(`Could not read the collection ${name}`);
            found.set(name, { id: collection.Id, inside: inside.Items.map(item => item.Id), add: [] });
        }
        return found;
    }

    async run() {
        if (this.running || !this.titles.apiKey()) return;
        this.running = true;
        try {
            const collections = await this.collections(await this.titles.adminId());
            if (!collections.size) return;
            const inside = new Set([...collections.values()].flatMap(collection => collection.inside));
            let lookups = this.tmdbToken() ? LOOKUPS_PER_RUN : 0;
            for (const item of await this.titles.library()) {
                if (this.closed) return;
                if (item.Type !== 'Movie') continue;
                const state = this.stateOf(item);
                if (state === 'filed') continue;
                if (inside.has(item.Id)) { this.remember(item, 'filed'); continue; }
                let language = item.OriginalLanguage || this.titles.knownLanguage(item);
                if (!language) {
                    if (state === 'other' || !tmdbId(item) || !lookups) continue;
                    lookups--;
                    try { language = await this.titles.lookUp(item); } catch (err) { this.log(err); lookups = 0; continue; }
                    if (language !== 'cs') this.remember(item, 'other');
                }
                if (language !== 'cs') continue;
                // Jellyfin may still be fetching a new film, so give its genres a day to arrive.
                if (!item.Genres?.length && this.now() - Date.parse(item.DateCreated) < DAY) continue;
                collections.get(item.Genres?.includes('Fantasy') ? FAIRY_TALES : FILMS)?.add.push(item);
            }
            for (const { id, add } of collections.values()) {
                const items = add.slice(0, ADDED_PER_RUN);
                if (!items.length || this.closed) continue;
                try {
                    await this.titles.jellyfin(`/Collections/${encodeURIComponent(id)}/Items?ids=${items.map(item => encodeURIComponent(item.Id)).join(',')}`, { method: 'POST' }, WRITE_TIMEOUT_MS);
                    for (const item of items) this.remember(item, 'filed');
                } catch (err) { this.log(err); }
            }
        } catch (err) { this.log(err); } finally { this.running = false; }
    }
}
