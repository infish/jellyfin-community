// Crash reports from TV web clients. Old TV browsers fail silently, so the web
// app sends its uncaught errors here and an administrator can read them.
// Reports are saved in the database so they survive restarts and updates, and
// are deleted automatically after RETENTION_DAYS (see diagnostics.js).

import { RETENTION_MS, MAX_ROWS, listLimit, startPruning } from './diagnostics.js';

const ROOT = '/api/community/client-errors';
const MAX_ENTRIES = 20;
const KINDS = new Set(['hello', 'error', 'rejection', 'console']);
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

export function registerClientErrors(app, store) {
    const { db } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS client_errors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            received_at INTEGER NOT NULL,
            user_id TEXT NOT NULL, user_name TEXT NOT NULL,
            user_agent TEXT NOT NULL, page TEXT NOT NULL,
            kind TEXT NOT NULL, message TEXT NOT NULL, stack TEXT NOT NULL,
            source TEXT NOT NULL, client_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS client_errors_received ON client_errors(received_at);
    `);
    const insert = db.prepare(`INSERT INTO client_errors
        (received_at, user_id, user_name, user_agent, page, kind, message, stack, source, client_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const list = db.prepare(`SELECT received_at AS receivedAt, user_id AS userId, user_name AS userName,
        user_agent AS userAgent, page, kind, message, stack, source, client_at AS at
        FROM client_errors ORDER BY id DESC LIMIT ?`);
    const removeOld = db.prepare('DELETE FROM client_errors WHERE received_at < ?');
    const removeOverflow = db.prepare(`DELETE FROM client_errors WHERE id <= (SELECT id FROM client_errors ORDER BY id DESC LIMIT 1 OFFSET ?)`);

    function prune() {
        removeOld.run(store.now() - RETENTION_MS);
        removeOverflow.run(MAX_ROWS);
    }
    startPruning(app, prune, 'client error cleanup failed');

    app.post(ROOT, async (request, reply) => {
        const body = request.body || {};
        const entries = Array.isArray(body.entries) ? body.entries.slice(0, MAX_ENTRIES) : [];
        if (!entries.length) throw fail(400, 'No entries');
        const user = request.communityUser;
        const receivedAt = store.now();
        const userAgent = text(body.userAgent, 300);
        const page = text(body.page, 300);
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const entry of entries) {
                const kind = KINDS.has(entry?.kind) ? entry.kind : 'error';
                const report = { kind, message: text(entry?.message, 1000), stack: text(entry?.stack, 4000), source: text(entry?.source, 300), at: text(entry?.at, 40) };
                insert.run(receivedAt, user.id, user.name, userAgent, page, report.kind, report.message, report.stack, report.source, report.at);
                request.log.warn({ clientError: { userName: user.name, userAgent, page, ...report } }, 'Client error report');
            }
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return reply.code(204).send();
    });

    app.get(ROOT, async (request, reply) => {
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrators only');
        reply.header('Cache-Control', 'private, no-store');
        const items = list.all(listLimit(request.query?.limit));
        return { items: items.map(item => ({ ...item, receivedAt: new Date(item.receivedAt).toISOString() })) };
    });
}
