import { randomUUID } from 'node:crypto';

// One-time "What's new" popup. An administrator publishes one announcement at a
// time; each person sees it once and their dismissal is remembered here, so it
// does not come back on another device.

const ROOT = '/api/community/announcements';
const MAX_TITLE = 80;
const MAX_BODY = 600;
const ID = /^[0-9a-f-]{36}$/;
// Buttons may only point at fixed in-app pages, never at arbitrary links.
export const ANNOUNCEMENT_ACTIONS = {
    none: null,
    'my-reports': { label: 'Show me', path: '#/my-reports' },
    community: { label: 'Open Community', path: '#/community' },
    'request-media': { label: 'Request a title', path: '#/request-media' }
};
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const clean = value => typeof value === 'string' ? value.trim().replaceAll('\r\n', '\n') : '';

export function registerAnnouncements(app, store) {
    const { db, now } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS announcements (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, action TEXT NOT NULL,
            created_by TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS announcements_active ON announcements(ended_at, created_at DESC);
        CREATE TABLE IF NOT EXISTS announcement_dismissals (
            announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL, dismissed_at INTEGER NOT NULL,
            PRIMARY KEY (announcement_id, user_id)
        );
    `);

    const active = db.prepare(`SELECT id, title, body, action, created_at AS createdAt FROM announcements
        WHERE ended_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`);
    const byId = db.prepare('SELECT id, ended_at AS endedAt FROM announcements WHERE id = ?');
    const dismissed = db.prepare('SELECT 1 FROM announcement_dismissals WHERE announcement_id = ? AND user_id = ?');
    const dismiss = db.prepare('INSERT OR IGNORE INTO announcement_dismissals VALUES (?, ?, ?)');
    const endAll = db.prepare('UPDATE announcements SET ended_at = ? WHERE ended_at IS NULL');
    const endOne = db.prepare('UPDATE announcements SET ended_at = ? WHERE id = ? AND ended_at IS NULL');
    const insert = db.prepare('INSERT INTO announcements (id, title, body, action, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const audience = db.prepare(`SELECT u.id, u.name, d.dismissed_at AS seenAt FROM community_users u
        LEFT JOIN announcement_dismissals d ON d.user_id = u.id AND d.announcement_id = ?
        ORDER BY u.name COLLATE NOCASE`);

    const present = row => row && { id: row.id, title: row.title, body: row.body, createdAt: row.createdAt,
        button: ANNOUNCEMENT_ACTIONS[row.action] ? { action: row.action, ...ANNOUNCEMENT_ACTIONS[row.action] } : null };
    const requireAdmin = request => { if (!request.communityUser.isAdmin) throw fail(403, 'Administrator access is required.'); };

    // What this person still needs to see (null once they have dismissed it).
    app.get(`${ROOT}/current`, async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const row = active.get();
        if (!row || dismissed.get(row.id, request.communityUser.id)) return { announcement: null };
        return { announcement: present(row) };
    });

    app.put(`${ROOT}/:id/dismiss`, async request => {
        const { id } = request.params;
        if (!ID.test(id) || !byId.get(id)) throw fail(404, 'Announcement not found.');
        dismiss.run(id, request.communityUser.id, now());
        return { ok: true };
    });

    // Admin view: the running announcement and who has seen it so far.
    app.get(`${ROOT}/admin`, async (request, reply) => {
        requireAdmin(request);
        reply.header('Cache-Control', 'private, no-store');
        const row = active.get();
        const people = row ? audience.all(row.id).map(p => ({ name: p.name, seen: p.seenAt !== null })) : [];
        return { announcement: present(row) || null, people, actions: Object.keys(ANNOUNCEMENT_ACTIONS) };
    });

    // Publishing replaces whatever was showing before. The author counts as having seen it.
    app.post(ROOT, async (request, reply) => {
        requireAdmin(request);
        const title = clean(request.body?.title);
        const body = clean(request.body?.body);
        const action = request.body?.action ?? 'none';
        if (!title || [...title].length > MAX_TITLE) throw fail(400, `Enter a title up to ${MAX_TITLE} characters.`);
        if (!body || [...body].length > MAX_BODY) throw fail(400, `Enter a message up to ${MAX_BODY} characters.`);
        if (typeof action !== 'string' || !Object.hasOwn(ANNOUNCEMENT_ACTIONS, action)) throw fail(400, 'Choose a valid button.');
        const id = randomUUID();
        const time = now();
        db.exec('BEGIN');
        try {
            endAll.run(time);
            insert.run(id, title, body, action, request.communityUser.id, time);
            dismiss.run(id, request.communityUser.id, time);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return reply.code(201).send({ announcement: present({ id, title, body, action, createdAt: time }) });
    });

    app.post(`${ROOT}/:id/end`, async request => {
        requireAdmin(request);
        const { id } = request.params;
        if (!ID.test(id) || !byId.get(id)) throw fail(404, 'Announcement not found.');
        endOne.run(now(), id);
        return { ok: true };
    });
}
