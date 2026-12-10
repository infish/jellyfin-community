import { randomUUID } from 'node:crypto';

// One-time "What's new" popup. An administrator publishes one announcement at a
// time; each person sees it once and their dismissal is remembered here, so it
// does not come back on another device.

const ROOT = '/api/community/announcements';
const MAX_TITLE = 80;
const MAX_BODY = 600;
const MAX_LABEL = 30;
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
const BODY_LIMIT = MAX_IMAGES * MAX_BASE64_LENGTH + 16 * 1024;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ID = /^[0-9a-f-]{36}$/;
// Unseen announcements queue up, oldest first; anything older than this is no longer news.
const QUEUE_DAYS = 30;
// Buttons may only point at fixed in-app pages, never at arbitrary links.
export const ANNOUNCEMENT_ACTIONS = {
    none: null,
    'my-reports': { label: 'Show me', path: '#/my-reports' },
    community: { label: 'Open Community', path: '#/community' },
    'request-media': { label: 'Request a title', path: '#/request-media' }
};
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const clean = value => typeof value === 'string' ? value.trim().replaceAll('\r\n', '\n') : '';

function imageType(bytes) {
    if (bytes.subarray(0, 8).equals(PNG)) return 'image/png';
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    throw fail(400, 'Images must be PNG, JPEG or WebP.');
}

function decodeImage(encoded) {
    if (typeof encoded !== 'string' || encoded.length > MAX_BASE64_LENGTH || encoded.length % 4 !== 0) {
        throw fail(400, 'Each image must be up to 2 MB.');
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length < 12 || bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== encoded) {
        throw fail(400, 'Each image must be up to 2 MB.');
    }
    return { type: imageType(bytes), bytes };
}

function optionalLabel(value, name) {
    const label = clean(value);
    if ([...label].length > MAX_LABEL) throw fail(400, `The ${name} label can be up to ${MAX_LABEL} characters.`);
    return label || null;
}

export function registerAnnouncements(app, store) {
    const { db, now } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS announcements (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, action TEXT NOT NULL,
            created_by TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS announcements_active ON announcements(ended_at, created_at DESC);
        CREATE TABLE IF NOT EXISTS announcement_images (
            announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
            position INTEGER NOT NULL, mime_type TEXT NOT NULL, data BLOB NOT NULL,
            PRIMARY KEY (announcement_id, position)
        );
        CREATE TABLE IF NOT EXISTS announcement_dismissals (
            announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL, dismissed_at INTEGER NOT NULL,
            PRIMARY KEY (announcement_id, user_id)
        );
    `);
    const columns = new Set(db.prepare('PRAGMA table_info(announcements)').all().map(({ name }) => name));
    for (const name of ['button_label', 'close_label']) {
        if (!columns.has(name)) db.exec(`ALTER TABLE announcements ADD COLUMN ${name} TEXT`);
    }

    const active = db.prepare(`SELECT id, title, body, action, button_label AS buttonLabel, close_label AS closeLabel,
        created_at AS createdAt, (SELECT COUNT(*) FROM announcement_images i WHERE i.announcement_id = announcements.id) AS imageCount
        FROM announcements
        WHERE ended_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`);
    const nextFor = db.prepare(`SELECT id, title, body, action, button_label AS buttonLabel, close_label AS closeLabel,
        created_at AS createdAt, (SELECT COUNT(*) FROM announcement_images i WHERE i.announcement_id = a.id) AS imageCount
        FROM announcements a
        WHERE ended_at IS NULL AND created_at >= ?
          AND NOT EXISTS (SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id = a.id AND d.user_id = ?)
        ORDER BY created_at ASC, id ASC LIMIT 1`);
    const byId = db.prepare('SELECT id, ended_at AS endedAt FROM announcements WHERE id = ?');
    const dismiss = db.prepare('INSERT OR IGNORE INTO announcement_dismissals VALUES (?, ?, ?)');
    const endOne = db.prepare('UPDATE announcements SET ended_at = ? WHERE id = ? AND ended_at IS NULL');
    const insert = db.prepare(`INSERT INTO announcements (id, title, body, action, button_label, close_label, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertImage = db.prepare('INSERT INTO announcement_images VALUES (?, ?, ?, ?)');
    const image = db.prepare('SELECT mime_type AS type, data FROM announcement_images WHERE announcement_id = ? AND position = ?');
    const audience = db.prepare(`SELECT u.id, u.name, d.dismissed_at AS seenAt FROM community_users u
        LEFT JOIN announcement_dismissals d ON d.user_id = u.id AND d.announcement_id = ?
        ORDER BY u.name COLLATE NOCASE`);

    const present = row => row && {
        id: row.id, title: row.title, body: row.body, createdAt: row.createdAt,
        closeLabel: row.closeLabel || 'Got it',
        images: Array.from({ length: row.imageCount || 0 }, (_, index) => `${ROOT}/${row.id}/images/${index}`),
        button: ANNOUNCEMENT_ACTIONS[row.action]
            ? { action: row.action, ...ANNOUNCEMENT_ACTIONS[row.action], label: row.buttonLabel || ANNOUNCEMENT_ACTIONS[row.action].label }
            : null
    };
    const requireAdmin = request => { if (!request.communityUser.isAdmin) throw fail(403, 'Administrator access is required.'); };

    // The oldest announcement this person has not seen yet (null once they have seen them all).
    app.get(`${ROOT}/current`, async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const row = nextFor.get(now() - QUEUE_DAYS * 86400000, request.communityUser.id);
        return { announcement: row ? present(row) : null };
    });

    // Images are as public to signed-in people as the announcement itself.
    app.get(`${ROOT}/:id/images/:index`, async (request, reply) => {
        const { id, index } = request.params;
        if (!ID.test(id) || !/^\d$/.test(index)) throw fail(404, 'Image not found.');
        const row = image.get(id, Number(index));
        if (!row) throw fail(404, 'Image not found.');
        reply.header('Cache-Control', 'private, max-age=86400, immutable');
        reply.header('X-Content-Type-Options', 'nosniff');
        return reply.type(row.type).send(Buffer.from(row.data));
    });

    app.put(`${ROOT}/:id/dismiss`, async request => {
        const { id } = request.params;
        if (!ID.test(id) || !byId.get(id)) throw fail(404, 'Announcement not found.');
        dismiss.run(id, request.communityUser.id, now());
        return { ok: true };
    });

    // Admin view: the newest running announcement and who has seen it so far.
    app.get(`${ROOT}/admin`, async (request, reply) => {
        requireAdmin(request);
        reply.header('Cache-Control', 'private, no-store');
        const row = active.get();
        const people = row ? audience.all(row.id).map(p => ({ name: p.name, seen: p.seenAt !== null })) : [];
        return { announcement: present(row) || null, people, actions: Object.keys(ANNOUNCEMENT_ACTIONS) };
    });

    // Publishing queues after earlier ones: people who missed those still see them first.
    // The author counts as having seen it.
    app.post(ROOT, { bodyLimit: BODY_LIMIT }, async (request, reply) => {
        requireAdmin(request);
        const title = clean(request.body?.title);
        const body = clean(request.body?.body);
        const action = request.body?.action ?? 'none';
        if (!title || [...title].length > MAX_TITLE) throw fail(400, `Enter a title up to ${MAX_TITLE} characters.`);
        if (!body || [...body].length > MAX_BODY) throw fail(400, `Enter a message up to ${MAX_BODY} characters.`);
        if (typeof action !== 'string' || !Object.hasOwn(ANNOUNCEMENT_ACTIONS, action)) throw fail(400, 'Choose a valid button.');
        const buttonLabel = optionalLabel(request.body?.buttonLabel, 'button');
        const closeLabel = optionalLabel(request.body?.closeLabel, 'close button');
        const rawImages = request.body?.images ?? [];
        if (!Array.isArray(rawImages) || rawImages.length > MAX_IMAGES) throw fail(400, `Attach up to ${MAX_IMAGES} images.`);
        const images = rawImages.map(decodeImage);
        const id = randomUUID();
        const time = now();
        db.exec('BEGIN');
        try {
            insert.run(id, title, body, action, buttonLabel, closeLabel, request.communityUser.id, time);
            images.forEach((item, position) => insertImage.run(id, position, item.type, item.bytes));
            dismiss.run(id, request.communityUser.id, time);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return reply.code(201).send({ announcement: present({ id, title, body, action, buttonLabel, closeLabel, createdAt: time, imageCount: images.length }) });
    });

    app.post(`${ROOT}/:id/end`, async request => {
        requireAdmin(request);
        const { id } = request.params;
        if (!ID.test(id) || !byId.get(id)) throw fail(404, 'Announcement not found.');
        endOne.run(now(), id);
        return { ok: true };
    });
}
