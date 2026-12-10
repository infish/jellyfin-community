// Crash reports from TV web clients. Old TV browsers fail silently, so the web
// app sends its uncaught errors here and an administrator can read them.
// Reports are kept in memory only (the newest MAX_REPORTS) and also logged.

const ROOT = '/api/community/client-errors';
const MAX_REPORTS = 200;
const MAX_ENTRIES = 20;
const KINDS = new Set(['hello', 'error', 'rejection', 'console']);
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

export function registerClientErrors(app, now = () => Date.now()) {
    const reports = [];

    app.post(ROOT, async (request, reply) => {
        const body = request.body || {};
        const entries = Array.isArray(body.entries) ? body.entries.slice(0, MAX_ENTRIES) : [];
        if (!entries.length) throw fail(400, 'No entries');
        const user = request.communityUser;
        const base = {
            receivedAt: new Date(now()).toISOString(),
            userId: user.id,
            userName: user.name,
            userAgent: text(body.userAgent, 300),
            page: text(body.page, 300)
        };
        for (const entry of entries) {
            const kind = KINDS.has(entry?.kind) ? entry.kind : 'error';
            const report = { ...base, kind, message: text(entry?.message, 1000), stack: text(entry?.stack, 4000), source: text(entry?.source, 300), at: text(entry?.at, 40) };
            reports.push(report);
            request.log.warn({ clientError: report }, 'Client error report');
        }
        reports.splice(0, Math.max(0, reports.length - MAX_REPORTS));
        return reply.code(204).send();
    });

    app.get(ROOT, async request => {
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrators only');
        return { items: reports.slice().reverse() };
    });
}
