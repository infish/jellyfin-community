import { StatsCollector } from './collector.js';
import { StatsMetadata } from './metadata.js';
import { StatsQueries } from './queries.js';

const ID = /^[0-9a-f]{32}$/, MINUTE = 60_000, DAY = 86_400_000;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const cleanId = raw => String(raw ?? '').replaceAll('-', '').toLowerCase();

export function registerStats(app, store, upstreams, config, { onSessions = () => {} } = {}) {
    const key = () => app.requestBoard?.libraryApiKey || '';
    const enabled = config.statsEnabled !== false;
    const interval = Number(config.statsPollIntervalMs) || 0;
    const stats = store.stats;
    const queries = new StatsQueries(stats.db);
    const metadata = new StatsMetadata({ stats, json: (url, options) => upstreams.json(url, options), jellyfinUrl: config.jellyfinUrl, apiKey: key, log: err => app.log.warn({ err }, 'stats metadata request failed') });
    const collector = new StatsCollector({
        stats, onNewItem: id => metadata.queue(id), log: err => app.log.warn({ err }, 'stats collector poll failed'),
        fetchSessions: async () => {
            if (!key()) return [];
            const sessions = await upstreams.json(`${config.jellyfinUrl}/Sessions?activeWithinSeconds=60`, { headers: metadata.headers() });
            onSessions(sessions);
            return sessions;
        }
    });
    const timers = [];
    const guard = (fn, what) => () => Promise.resolve().then(fn).catch(err => app.log.warn({ err }, `stats ${what} failed`));

    const admin = (request, reply) => {
        if (!enabled) throw fail(503, 'Stats is disabled');
        reply.header('Cache-Control', 'private, no-store');
        if (!request.communityUser.isAdmin) throw fail(403, 'Administrator access is required.');
    };
    const route = (path, handler) => app.get(`/api/community/admin/stats/${path}`, async (request, reply) => { admin(request, reply); return handler(request); });
    const range = request => request.query?.range ?? '30d';

    const health = () => ({ lastPollAt: collector.lastSuccessAt, lastError: collector.lastError ?? metadata.lastError, lastLibraryRefreshAt: metadata.lastLibraryRefreshAt });

    route('status', () => ({
        enabled, setupNeeded: !key(), collecting: collector.timer != null,
        since: stats.db.prepare('SELECT MIN(started_at) AS since FROM stat_plays').get()?.since ?? null, health: health()
    }));
    route('overview', request => ({ ...queries.overview(range(request)), setupNeeded: !key(), health: health() }));
    route('insights', request => queries.insights(range(request)));
    route('titles/:id', request => {
        const id = cleanId(request.params.id), r = range(request);
        if (!ID.test(id)) { queries.window(r); throw fail(404, 'Title not found.'); }
        return queries.title(id, r) ?? (() => { throw fail(404, 'Title not found.'); })();
    });
    route('viewers/:id', request => {
        const id = cleanId(request.params.id), r = range(request);
        if (!ID.test(id)) { queries.window(r); throw fail(404, 'Viewer not found.'); }
        return queries.viewer(id, r) ?? (() => { throw fail(404, 'Viewer not found.'); })();
    });

    app.addHook('onReady', async () => {
        if (!enabled || interval <= 0) return;
        const every = (fn, ms) => { const t = setInterval(fn, ms); t.unref(); timers.push(t); };
        for (const id of stats.itemsWithoutWidth()) metadata.queue(id);
        collector.start(interval);
        every(guard(() => metadata.tick(), 'metadata flush'), MINUTE);
        const refresh = guard(() => metadata.refreshLibrary(), 'library refresh');
        every(refresh, DAY);
        refresh();
    });
    app.addHook('onClose', async () => { collector.stop(); for (const t of timers) clearInterval(t); });
}
