// Shared rules for saved diagnostics: TV crash reports (clientErrors.js) and the
// community server's own warnings and errors (serverLogs.js). Both live in the
// database so they survive restarts, and both are trimmed automatically.

export const RETENTION_DAYS = 90;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
// Safety cap per table, in case something floods reports (for example a TV
// stuck in a reload loop). The oldest rows go first.
export const MAX_ROWS = 20_000;
const DEFAULT_LIST = 200;
const MAX_LIST = 2000;

export function listLimit(value) {
    const limit = Number.parseInt(value, 10);
    return Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIST) : DEFAULT_LIST;
}

// Run prune now and then every hour until the server closes.
export function startPruning(app, prune, failureMessage) {
    const run = () => {
        try { prune(); } catch (error) { app.log.error({ err: error }, failureMessage); }
    };
    run();
    const timer = setInterval(run, 60 * 60 * 1000);
    timer.unref?.();
    app.addHook('onClose', async () => clearInterval(timer));
    return run;
}
