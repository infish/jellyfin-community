import { createHash } from 'node:crypto';

const ROOT = '/api/community/reports';
const MAX_SCREENSHOTS = 3;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_SCREENSHOT_BYTES / 3);
const BODY_LIMIT = MAX_SCREENSHOTS * MAX_BASE64_LENGTH + 16 * 1024;
const PAGE_SIZE = 25;
const DAY = 24 * 60 * 60 * 1000;
const REOPEN_WINDOW = 14 * DAY;
const SCREENSHOT_RETENTION = 30 * DAY;
const MAX_UPDATE_LENGTH = 2000;
const STATUSES = ['open', 'waiting', 'fixed', 'closed'];
const FILTERS = { active: ['open', 'waiting'], open: ['open'], waiting: ['waiting'], fixed: ['fixed'], closed: ['closed'], all: STATUSES };
const ADMIN_ACTIONS = {
    reply: { from: STATUSES, message: true },
    ask: { from: ['open', 'waiting'], to: 'waiting', message: true },
    fixed: { from: ['open', 'waiting'], to: 'fixed' },
    close: { from: ['open', 'waiting', 'fixed'], to: 'closed' },
    reopen: { from: ['fixed', 'closed'], to: 'open' }
};
const REPORTER_ACTIONS = {
    reply: { from: ['open', 'waiting'], to: 'open', message: true },
    cancel: { from: ['open', 'waiting'], to: 'closed' },
    reopen: { from: ['fixed'], to: 'open', message: true }
};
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
        CREATE TABLE IF NOT EXISTS media_report_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL REFERENCES media_reports(id) ON DELETE CASCADE,
            author_id TEXT NOT NULL, author_name TEXT NOT NULL, from_admin INTEGER NOT NULL,
            action TEXT NOT NULL, status TEXT, body TEXT, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS media_report_events_report ON media_report_events(report_id, id);
    `);
    const columns = new Set(db.prepare('PRAGMA table_info(media_reports)').all().map(({ name }) => name));
    for (const [name, definition] of [
        ['status', "TEXT NOT NULL DEFAULT 'open'"], ['updated_at', 'INTEGER'], ['closed_at', 'INTEGER'],
        ['reporter_unread', 'INTEGER NOT NULL DEFAULT 0'], ['screenshots_removed_at', 'INTEGER']
    ]) {
        if (!columns.has(name)) db.exec(`ALTER TABLE media_reports ADD COLUMN ${name} ${definition}`);
    }
    db.exec(`
        UPDATE media_reports SET updated_at = created_at WHERE updated_at IS NULL;
        CREATE INDEX IF NOT EXISTS media_reports_status_activity ON media_reports(status, updated_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS media_reports_owner_activity ON media_reports(owner_id, updated_at DESC, id DESC);
    `);

    const find = db.prepare('SELECT owner_id, fingerprint FROM media_reports WHERE id = ?');
    const recent = db.prepare('SELECT COUNT(*) AS count FROM media_reports WHERE owner_id = ? AND created_at > ?');
    const insert = db.prepare(`INSERT INTO media_reports
        (id, owner_id, owner_name, item_id, item_title, message, fingerprint, created_at, status, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`);
    const insertAttachment = db.prepare('INSERT INTO media_report_attachments VALUES (?, ?, ?, ?)');
    const reportRow = db.prepare('SELECT * FROM media_reports WHERE id = ?');
    const insertEvent = db.prepare(`INSERT INTO media_report_events
        (report_id, author_id, author_name, from_admin, action, status, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const recentUpdates = db.prepare('SELECT COUNT(*) AS count FROM media_report_events WHERE author_id = ? AND created_at > ?');
    const listEvents = db.prepare(`SELECT id, author_name AS authorName, from_admin AS fromAdmin, action, status, body,
        created_at AS createdAt FROM media_report_events WHERE report_id = ? ORDER BY id`);
    const screenshotCount = db.prepare('SELECT COUNT(*) AS count FROM media_report_attachments WHERE report_id = ?');
    const markSeen = db.prepare('UPDATE media_reports SET reporter_unread = 0 WHERE id = ?');
    const expiredScreenshots = db.prepare(`SELECT id FROM media_reports
        WHERE status IN ('fixed', 'closed') AND closed_at < ? AND screenshots_removed_at IS NULL`);
    const removeScreenshots = db.prepare('DELETE FROM media_report_attachments WHERE report_id = ?');
    const flagScreenshotsRemoved = db.prepare('UPDATE media_reports SET screenshots_removed_at = ? WHERE id = ?');

    const SUMMARY_COLUMNS = `r.id, r.owner_name AS reporterName, r.item_id AS itemId, r.item_title AS itemTitle,
        r.message, r.created_at AS createdAt, r.updated_at AS updatedAt, r.status, r.closed_at AS closedAt,
        (SELECT COUNT(*) FROM media_report_attachments a WHERE a.report_id = r.id) AS screenshotCount,
        (SELECT COUNT(*) FROM media_report_events e WHERE e.report_id = r.id AND e.body IS NOT NULL) AS replyCount,
        r.screenshots_removed_at IS NOT NULL AS screenshotsRemoved,
        r.reporter_unread AS unread`;

    function present(row) {
        return { ...row, screenshotsRemoved: !!row.screenshotsRemoved, unread: !!row.unread };
    }

    function pruneScreenshots() {
        const now = store.now();
        for (const { id } of expiredScreenshots.all(now - SCREENSHOT_RETENTION)) {
            db.exec('BEGIN IMMEDIATE');
            try {
                removeScreenshots.run(id);
                flagScreenshotsRemoved.run(now, id);
                db.exec('COMMIT');
            } catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
        }
    }
    pruneScreenshots();
    app.decorate('pruneMediaReportScreenshots', pruneScreenshots);
    const pruneTimer = setInterval(() => {
        try { pruneScreenshots(); } catch (error) { app.log.error({ err: error }, 'media report screenshot cleanup failed'); }
    }, 60 * 60 * 1000);
    pruneTimer.unref?.();
    app.addHook('onClose', async () => clearInterval(pruneTimer));

    function requireAdmin(request, reply) {
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrator access is required.');
        reply.header('Cache-Control', 'private, no-store');
    }

    function visibleReport(request, reply, id) {
        if (typeof id !== 'string' || !REPORT_ID.test(id)) throw fail(404, 'Report not found.');
        const row = reportRow.get(id);
        const user = request.communityUser;
        if (!row || (!user.isAdmin && row.owner_id !== user.id)) throw fail(404, 'Report not found.');
        reply.header('Cache-Control', 'private, no-store');
        return row;
    }

    function existingSubmission(submission, user) {
        const row = find.get(submission.id);
        if (!row) return false;
        if (row.owner_id !== user.id) throw fail(409, 'This report ID is already in use.');
        if (row.fingerprint !== submission.fingerprint) {
            throw fail(409, 'This report was already sent. Add more details from My reports.');
        }
        return true;
    }

    function page(query, filters, params) {
        const cursor = query?.cursor;
        if (cursor !== undefined && (typeof cursor !== 'string' || !/^\d{1,15}:[\w-]{16,96}$/.test(cursor))) {
            throw fail(400, 'Invalid report cursor.');
        }
        const [time, id] = cursor?.split(':') || [];
        const where = [...filters];
        const values = [...params];
        if (cursor) {
            where.push('(r.updated_at < ? OR (r.updated_at = ? AND r.id < ?))');
            values.push(Number(time), Number(time), id);
        }
        const rows = db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM media_reports r
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY r.updated_at DESC, r.id DESC LIMIT ?`).all(...values, PAGE_SIZE + 1);
        const more = rows.length > PAGE_SIZE;
        if (more) rows.pop();
        const last = rows.at(-1);
        return { items: rows.map(present), nextCursor: more ? `${last.updatedAt}:${last.id}` : null };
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
                submission.message, submission.fingerprint, now, now);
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
        const status = request.query?.status ?? 'all';
        if (!Object.hasOwn(FILTERS, status)) throw fail(400, 'Invalid report status.');
        const statuses = FILTERS[status];
        return page(request.query, [`r.status IN (${statuses.map(() => '?').join(', ')})`], statuses);
    });

    app.get(`${ROOT}/mine`, async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        return page(request.query, ['r.owner_id = ?'], [request.communityUser.id]);
    });

    app.get(`${ROOT}/summary`, async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const user = request.communityUser;
        const unread = db.prepare(`SELECT COUNT(*) AS count FROM media_reports
            WHERE owner_id = ? AND reporter_unread = 1`).get(user.id).count;
        const open = user.isAdmin
            ? db.prepare("SELECT COUNT(*) AS count FROM media_reports WHERE status = 'open'").get().count : null;
        return { unread, open };
    });

    app.get(`${ROOT}/:id`, async (request, reply) => {
        const row = visibleReport(request, reply, request.params.id);
        const user = request.communityUser;
        const isOwner = row.owner_id === user.id;
        const unread = row.reporter_unread === 1;
        if (isOwner && unread) markSeen.run(row.id);
        return {
            id: row.id, reporterName: row.owner_name, itemId: row.item_id, itemTitle: row.item_title,
            message: row.message, createdAt: row.created_at, updatedAt: row.updated_at, status: row.status,
            closedAt: row.closed_at, screenshotCount: screenshotCount.get(row.id).count,
            screenshotsRemoved: row.screenshots_removed_at !== null, unread: isOwner ? false : unread,
            isOwner, actions: availableActions(row, user, store.now()), events: listEvents.all(row.id).map(event => ({ ...event, fromAdmin: !!event.fromAdmin }))
        };
    });

    function availableActions(row, user, now) {
        const actions = [];
        if (user.isAdmin) {
            for (const [name, rule] of Object.entries(ADMIN_ACTIONS)) if (rule.from.includes(row.status)) actions.push(name);
        }
        if (row.owner_id === user.id) {
            for (const [name, rule] of Object.entries(REPORTER_ACTIONS)) {
                if (!rule.from.includes(row.status) || actions.includes(name)) continue;
                if (name === 'reopen' && now - (row.closed_at || 0) > REOPEN_WINDOW) continue;
                actions.push(name);
            }
        }
        return actions;
    }

    app.post(`${ROOT}/:id/updates`, async (request, reply) => {
        const row = visibleReport(request, reply, request.params.id);
        const user = request.communityUser;
        const { action, message: rawMessage } = request.body || {};
        const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
        if (rawMessage !== undefined && rawMessage !== null && typeof rawMessage !== 'string') throw fail(400, 'Invalid message.');
        if (message.length > MAX_UPDATE_LENGTH) throw fail(400, 'Enter a message up to 2,000 characters.');
        const now = store.now();
        const isOwner = row.owner_id === user.id;
        // Admins act as admins, even on their own reports. Cancel stays available to them as the reporter.
        const rule = user.isAdmin && Object.hasOwn(ADMIN_ACTIONS, action) ? { ...ADMIN_ACTIONS[action], admin: true }
            : isOwner && Object.hasOwn(REPORTER_ACTIONS, action) ? { ...REPORTER_ACTIONS[action], admin: false } : null;
        if (!rule) throw fail(400, 'This action is not available.');
        if (rule.message && !message) throw fail(400, 'Enter a message.');

        db.exec('BEGIN IMMEDIATE');
        try {
            const current = reportRow.get(row.id);
            if (!rule.from.includes(current.status)) throw fail(409, 'This report has changed. Refresh and try again.');
            if (!rule.admin && action === 'reopen' && now - (current.closed_at || 0) > REOPEN_WINDOW) {
                throw fail(409, 'This report can no longer be reopened. Send a new report instead.');
            }
            if (recentUpdates.get(user.id, now - 60_000).count >= 20) throw fail(429, 'Update limit reached. Try again in a minute.');
            const status = rule.to || current.status;
            const closedAt = ['fixed', 'closed'].includes(status)
                ? (status === current.status ? current.closed_at : now) : null;
            insertEvent.run(row.id, user.id, user.name, rule.admin ? 1 : 0, action, status === current.status ? null : status, message || null, now);
            db.prepare(`UPDATE media_reports SET status = ?, closed_at = ?, updated_at = ?,
                reporter_unread = ? WHERE id = ?`).run(status, closedAt, now, isOwner ? 0 : 1, row.id);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return { id: row.id, status: reportRow.get(row.id).status };
    });

    app.get(`${ROOT}/:id/screenshots/:index`, async (request, reply) => {
        const { id, index } = request.params;
        if (!REPORT_ID.test(id) || !/^[0-2]$/.test(index)) throw fail(404, 'Screenshot unavailable.');
        visibleReport(request, reply, id);
        const attachment = db.prepare(`SELECT mime_type, data FROM media_report_attachments
            WHERE report_id = ? AND position = ?`).get(id, Number(index));
        if (!attachment) throw fail(404, 'Screenshot unavailable.');
        return reply.header('X-Content-Type-Options', 'nosniff')
            .type(attachment.mime_type).send(Buffer.from(attachment.data));
    });
}
