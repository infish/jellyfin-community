// The community server's own warnings and errors. Normally these only go to the
// container log, which is lost when an update replaces the container, so they
// are also saved in the database and kept for RETENTION_DAYS.

import { RETENTION_MS, MAX_ROWS, listLimit, startPruning } from './diagnostics.js';

const ROOT = '/api/community/server-logs';
const WARN = 40;
const LEVEL_NAMES = { 40: 'warn', 50: 'error', 60: 'fatal' };
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function serialize(value) {
    try {
        return JSON.stringify(value, (key, item) => item instanceof Error
            ? { type: item.name, message: item.message, code: item.code, statusCode: item.statusCode, stack: item.stack }
            : item);
    } catch {
        return String(value);
    }
}

// Turn the arguments of a log call, like log.error({ err }, 'request failed'),
// into a short message and the extra details.
function describe(args) {
    const [first, ...rest] = args;
    if (typeof first === 'string') return { message: first, details: rest.length ? serialize(rest) : '' };
    if (first instanceof Error) return { message: typeof rest[0] === 'string' ? rest[0] : first.message, details: serialize({ err: first }) };
    const message = typeof rest[0] === 'string' ? rest[0] : (first?.err?.message || first?.msg || '');
    return { message, details: first && typeof first === 'object' ? serialize(first) : '' };
}

export class ServerLogs {
    constructor(store) {
        this.store = store;
        const { db } = store;
        db.exec(`
            CREATE TABLE IF NOT EXISTS server_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                logged_at INTEGER NOT NULL,
                level TEXT NOT NULL,
                message TEXT NOT NULL,
                details TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS server_logs_logged ON server_logs(logged_at);
        `);
        this.insert = db.prepare('INSERT INTO server_logs (logged_at, level, message, details) VALUES (?, ?, ?, ?)');
        this.listRows = db.prepare('SELECT logged_at AS loggedAt, level, message, details FROM server_logs ORDER BY id DESC LIMIT ?');
        this.removeOld = db.prepare('DELETE FROM server_logs WHERE logged_at < ?');
        this.removeOverflow = db.prepare('DELETE FROM server_logs WHERE id <= (SELECT id FROM server_logs ORDER BY id DESC LIMIT 1 OFFSET ?)');
    }

    record(level, args) {
        if (level < WARN) return;
        // TV crash reports are logged too, but they already have their own table.
        if (args[0] && typeof args[0] === 'object' && 'clientError' in args[0]) return;
        try {
            const { message, details } = describe(args);
            this.insert.run(this.store.now(), LEVEL_NAMES[level] || String(level), String(message).slice(0, 1000), details.slice(0, 8000));
        } catch {
            // Saving a log line must never break the server or log again (that could loop).
        }
    }

    list(limit) {
        return this.listRows.all(limit).map(row => ({ ...row, loggedAt: new Date(row.loggedAt).toISOString() }));
    }

    prune() {
        this.removeOld.run(this.store.now() - RETENTION_MS);
        this.removeOverflow.run(MAX_ROWS);
    }

    // Pino hook: copy every warning and error into the database, then log as usual.
    loggerHooks() {
        const logs = this;
        return {
            logMethod(args, method, level) {
                logs.record(level, args);
                return method.apply(this, args);
            }
        };
    }
}

export function registerServerLogs(app, serverLogs) {
    startPruning(app, () => serverLogs.prune(), 'server log cleanup failed');
    app.get(ROOT, async (request, reply) => {
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrators only');
        reply.header('Cache-Control', 'private, no-store');
        return { items: serverLogs.list(listLimit(request.query?.limit)) };
    });
}
