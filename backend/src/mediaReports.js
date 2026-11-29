import { createHash } from 'node:crypto';

const ROOT = '/api/community/reports';
const MAX_SCREENSHOTS = 3;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_SCREENSHOT_BYTES / 3);
const BODY_LIMIT = MAX_SCREENSHOTS * MAX_BASE64_LENGTH + 16 * 1024;
const PAGE_SIZE = 25;
const REPORT_ID = /^[\w-]{16,96}$/;
const ITEM_ID = /^[0-9a-f]{32}$/;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function imageType(bytes) {
    if (bytes.subarray(0, 8).equals(PNG)) return 'image/png';
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    throw fail(400, 'Attach PNG, JPEG or WebP images.');
}

function decodeAttachment(encoded) {
    if (typeof encoded !== 'string' || encoded.length > MAX_BASE64_LENGTH || encoded.length % 4 !== 0) {
        throw fail(400, 'Each screenshot must be an image up to 5 MB.');
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length < 12 || bytes.length > MAX_SCREENSHOT_BYTES || bytes.toString('base64') !== encoded) {
        throw fail(400, 'Each screenshot must be an image up to 5 MB.');
    }
    return { type: imageType(bytes), bytes };
}

function parseSubmission(body) {
    const { id, itemId: rawItemId, message: rawMessage, screenshots = [] } = body || {};
    const itemId = typeof rawItemId === 'string' ? rawItemId.replaceAll('-', '').toLowerCase() : '';
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
    if (typeof id !== 'string' || !REPORT_ID.test(id) || !ITEM_ID.test(itemId)) {
        throw fail(400, 'The media item or report ID is invalid.');
    }
    if (!message || message.length > 2000) throw fail(400, 'Enter a description up to 2,000 characters.');
    if (!Array.isArray(screenshots) || screenshots.length > MAX_SCREENSHOTS) {
        throw fail(400, 'Attach up to three screenshots.');
    }
    const attachments = screenshots.map(decodeAttachment);
    const fingerprint = createHash('sha256').update(JSON.stringify([itemId, message,
        attachments.map(({ bytes }) => createHash('sha256').update(bytes).digest('hex'))
    ])).digest('hex');
    return { id, itemId, message, attachments, fingerprint };
}

function mediaTitle(item) {
    if (item.Type === 'Movie') return item.ProductionYear ? `${item.Name} (${item.ProductionYear})` : item.Name;
    const number = Number.isInteger(item.ParentIndexNumber) && Number.isInteger(item.IndexNumber)
        ? `S${String(item.ParentIndexNumber).padStart(2, '0')}E${String(item.IndexNumber).padStart(2, '0')}` : null;
    return [item.SeriesName, number, item.Name].filter(Boolean).join(' · ');
}

export function registerMediaReports(app, store, upstreams) {
    const { db } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS media_reports (
            id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, owner_name TEXT NOT NULL,
            item_id TEXT NOT NULL, item_title TEXT NOT NULL, message TEXT NOT NULL,
            fingerprint TEXT NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS media_reports_order ON media_reports(created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS media_reports_owner_time ON media_reports(owner_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS media_report_attachments (
            report_id TEXT NOT NULL REFERENCES media_reports(id) ON DELETE CASCADE,
            position INTEGER NOT NULL, mime_type TEXT NOT NULL, data BLOB NOT NULL,
            PRIMARY KEY (report_id, position)
        );
    `);
    const find = db.prepare('SELECT owner_id, fingerprint FROM media_reports WHERE id = ?');
    const recent = db.prepare('SELECT COUNT(*) AS count FROM media_reports WHERE owner_id = ? AND created_at > ?');
    const insert = db.prepare(`INSERT INTO media_reports
        (id, owner_id, owner_name, item_id, item_title, message, fingerprint, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertAttachment = db.prepare('INSERT INTO media_report_attachments VALUES (?, ?, ?, ?)');

    function requireAdmin(request, reply) {
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrator access is required.');
        reply.header('Cache-Control', 'private, no-store');
    }

    function existingSubmission(submission, user) {
        const row = find.get(submission.id);
        if (!row) return false;
        if (row.owner_id !== user.id || row.fingerprint !== submission.fingerprint) {
            throw fail(409, 'This report ID is already in use.');
        }
        return true;
    }

    app.post(ROOT, { bodyLimit: BODY_LIMIT }, async (request, reply) => {
        const user = request.communityUser;
        const submission = parseSubmission(request.body);
        if (existingSubmission(submission, user)) return { id: submission.id };
        const item = await upstreams.reportableItem(submission.itemId, user.id, request.headers.authorization);
        if (!['Movie', 'Episode'].includes(item?.Type) || typeof item.Name !== 'string'
            || typeof item.Id !== 'string' || item.Id.replaceAll('-', '').toLowerCase() !== submission.itemId) {
            throw fail(404, 'This media item is unavailable.');
        }

        const now = store.now();
        db.exec('BEGIN IMMEDIATE');
        try {
            if (existingSubmission(submission, user)) {
                db.exec('COMMIT');
                return { id: submission.id };
            }
            if (recent.get(user.id, now - 60_000).count >= 5) throw fail(429, 'Report limit reached. Try again in a minute.');
            insert.run(submission.id, user.id, user.name, submission.itemId, mediaTitle(item),
                submission.message, submission.fingerprint, now);
            submission.attachments.forEach(({ type, bytes }, index) => insertAttachment.run(submission.id, index, type, bytes));
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return reply.code(201).send({ id: submission.id });
    });

    app.get(ROOT, async (request, reply) => {
        requireAdmin(request, reply);
        const cursor = request.query?.cursor;
        if (cursor !== undefined && (typeof cursor !== 'string' || !/^\d{1,15}:[\w-]{16,96}$/.test(cursor))) {
            throw fail(400, 'Invalid report cursor.');
        }
        const [time, id] = cursor?.split(':') || [];
        const rows = db.prepare(`
            SELECT r.id, r.owner_name AS reporterName, r.item_id AS itemId, r.item_title AS itemTitle,
                   r.message, r.created_at AS createdAt,
                   (SELECT COUNT(*) FROM media_report_attachments a WHERE a.report_id = r.id) AS screenshotCount
            FROM media_reports r
            ${cursor ? 'WHERE r.created_at < ? OR (r.created_at = ? AND r.id < ?)' : ''}
            ORDER BY r.created_at DESC, r.id DESC LIMIT ?
        `).all(...(cursor ? [Number(time), Number(time), id] : []), PAGE_SIZE + 1);
        const more = rows.length > PAGE_SIZE;
        if (more) rows.pop();
        const last = rows.at(-1);
        return { items: rows, nextCursor: more ? `${last.createdAt}:${last.id}` : null };
    });

    app.get(`${ROOT}/:id/screenshots/:index`, async (request, reply) => {
        requireAdmin(request, reply);
        const { id, index } = request.params;
        if (!REPORT_ID.test(id) || !/^[0-2]$/.test(index)) throw fail(404, 'Screenshot unavailable.');
        const attachment = db.prepare(`SELECT mime_type, data FROM media_report_attachments
            WHERE report_id = ? AND position = ?`).get(id, Number(index));
        if (!attachment) throw fail(404, 'Screenshot unavailable.');
        return reply.header('X-Content-Type-Options', 'nosniff')
            .type(attachment.mime_type).send(Buffer.from(attachment.data));
    });
}
