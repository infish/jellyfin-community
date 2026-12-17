// Recent searches. Each person's last few searches are kept here, so the list
// on the search page is the same on every device that uses our web app.
//
// A search is saved when the person opens something from its results, so
// half-typed words and searches that found nothing are not remembered.

const ROOT = '/api/community/search-history';
export const SEARCH_HISTORY_LIMIT = 5;
const MAX_TERM = 100;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
// Collapse inner spaces so "star  wars" and "Star Wars" count as one search.
const cleanTerm = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

export function registerSearchHistory(app, store) {
    const { db, now } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS search_history (
            user_id TEXT NOT NULL, term_key TEXT NOT NULL, term TEXT NOT NULL,
            searched_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, term_key)
        );
    `);
    const save = db.prepare(`INSERT INTO search_history (user_id, term_key, term, searched_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id, term_key) DO UPDATE SET term = excluded.term, searched_at = excluded.searched_at`);
    const trim = db.prepare(`DELETE FROM search_history WHERE user_id = ? AND term_key NOT IN (
        SELECT term_key FROM search_history WHERE user_id = ? ORDER BY searched_at DESC, rowid DESC LIMIT ?)`);
    const list = db.prepare('SELECT term FROM search_history WHERE user_id = ? ORDER BY searched_at DESC, rowid DESC LIMIT ?');
    const clear = db.prepare('DELETE FROM search_history WHERE user_id = ?');
    const remember = (userId, term) => {
        save.run(userId, term.toLocaleLowerCase(), term, now());
        trim.run(userId, userId, SEARCH_HISTORY_LIMIT);
    };

    app.get(ROOT, async request => ({
        searches: list.all(request.communityUser.id, SEARCH_HISTORY_LIMIT).map(row => row.term)
    }));

    app.post(ROOT, async request => {
        const term = cleanTerm(request.body?.term);
        if (!term) throw fail(400, 'term is required.');
        if ([...term].length > MAX_TERM) throw fail(400, `A search can be up to ${MAX_TERM} characters.`);
        remember(request.communityUser.id, term);
        return { ok: true };
    });

    app.delete(ROOT, async request => {
        clear.run(request.communityUser.id);
        return { ok: true };
    });
}
