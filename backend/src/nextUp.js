// "Remove from Next Up". Jellyfin has no way to hide a show from Next Up, so
// each person's hidden shows are kept here, and the gateway sends Jellyfin's
// /Shows/NextUp through this service, which drops the hidden ones.
//
// A hide remembers the episode Next Up was suggesting. The show stays hidden
// only while Next Up keeps suggesting that same episode; once the person
// watches more of the show, Next Up moves on and the show comes back.
//
// Anything going wrong here must never break Next Up: on any error the
// answer from Jellyfin is passed on unchanged.

const ROOT = '/api/community/next-up/hidden';
// Caddy rewrites any spelling of /Shows/NextUp to this exact path.
export const NEXT_UP_PATH = '/Shows/NextUp';
const ITEM_ID = /^[0-9a-f]{32}$|^[0-9a-f-]{36}$/i;
const USER_CACHE_MS = 60_000;
export const AUTH_HEADERS = ['authorization', 'x-emby-authorization', 'x-emby-token', 'x-mediabrowser-token'];
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const normalId = value => typeof value === 'string' && ITEM_ID.test(value) ? value.replaceAll('-', '').toLowerCase() : null;

/** The query parameter name as the client wrote it (Jellyfin ignores case). */
const findParam = (params, name) => [...params.keys()].find(key => key.toLowerCase() === name.toLowerCase());

export function registerNextUp(app, store, upstreams, config) {
    const { db, now } = store;
    db.exec(`
        CREATE TABLE IF NOT EXISTS next_up_hidden (
            user_id TEXT NOT NULL, series_id TEXT NOT NULL, episode_id TEXT NOT NULL,
            hidden_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, series_id)
        );
    `);
    const hide = db.prepare(`INSERT INTO next_up_hidden (user_id, series_id, episode_id, hidden_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id, series_id) DO UPDATE SET episode_id = excluded.episode_id, hidden_at = excluded.hidden_at`);
    const unhide = db.prepare('DELETE FROM next_up_hidden WHERE user_id = ? AND series_id = ?');
    const hiddenFor = db.prepare('SELECT series_id AS seriesId, episode_id AS episodeId FROM next_up_hidden WHERE user_id = ?');

    app.post(ROOT, async request => {
        const seriesId = normalId(request.body?.seriesId);
        const episodeId = normalId(request.body?.episodeId);
        if (!seriesId || !episodeId) throw fail(400, 'seriesId and episodeId are required.');
        hide.run(request.communityUser.id, seriesId, episodeId, now());
        return { ok: true };
    });

    app.delete(`${ROOT}/:seriesId`, async request => {
        const seriesId = normalId(request.params.seriesId);
        if (!seriesId) throw fail(400, 'Invalid seriesId.');
        unhide.run(request.communityUser.id, seriesId);
        return { ok: true };
    });

    // Which Jellyfin user a token belongs to, remembered briefly so Next Up
    // does not cost an extra Jellyfin call on every home page load.
    const users = new Map();
    async function userFor(headers, tokenParams) {
        const key = JSON.stringify([headers, tokenParams]);
        const cached = users.get(key);
        if (cached && cached.until > Date.now()) return cached.id;
        const query = tokenParams.size ? `?${tokenParams}` : '';
        const me = await upstreams.json(`${config.jellyfinUrl}/Users/Me${query}`, { headers });
        if (!me?.Id) return null;
        if (users.size > 500) users.clear();
        users.set(key, { id: me.Id, until: Date.now() + USER_CACHE_MS });
        return me.Id;
    }

    app.get(NEXT_UP_PATH, async (request, reply) => {
        const params = new URLSearchParams(request.raw.url.split('?')[1] || '');
        const headers = {};
        for (const name of AUTH_HEADERS) if (request.headers[name]) headers[name] = request.headers[name];
        const tokenParams = new URLSearchParams();
        for (const name of ['api_key', 'ApiKey']) {
            const key = findParam(params, name);
            if (key) tokenParams.set(key, params.get(key));
        }

        let hidden = [];
        try {
            const userId = await userFor(headers, tokenParams);
            if (userId) hidden = hiddenFor.all(userId).map(row => ({ ...row, userId }));
        } catch (error) {
            request.log.info({ err: error }, 'Next Up: could not look up the user; showing everything');
        }

        // Ask Jellyfin for a few extra so a full row is still shown after removing hidden shows.
        const limitKey = findParam(params, 'limit');
        const startKey = findParam(params, 'startIndex');
        const limit = limitKey ? Number(params.get(limitKey)) : null;
        const firstPage = !startKey || Number(params.get(startKey)) === 0;
        const forwarded = new URLSearchParams(params);
        if (hidden.length && limit > 0 && firstPage) forwarded.set(limitKey, String(limit + hidden.length));

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(config.upstreamTimeoutMs, 15000));
        let response;
        try {
            response = await upstreams.fetch(`${config.jellyfinUrl}${NEXT_UP_PATH}?${forwarded}`, {
                headers: { ...headers, accept: 'application/json' }, redirect: 'manual', signal: controller.signal
            });
        } finally { clearTimeout(timer); }
        const body = await response.text();
        reply.code(response.status).header('Cache-Control', 'private, no-store');
        const type = response.headers.get('content-type');
        if (type) reply.type(type);
        if (!response.ok || !hidden.length) return reply.send(body);

        try {
            const data = JSON.parse(body);
            if (!Array.isArray(data?.Items)) return reply.send(body);
            const bySeries = new Map(hidden.map(row => [row.seriesId, row]));
            const kept = [];
            for (const item of data.Items) {
                const row = bySeries.get(normalId(item?.SeriesId));
                if (!row) { kept.push(item); continue; }
                if (normalId(item.Id) === row.episodeId) continue;
                // Next Up moved on to another episode: the show is back for good.
                unhide.run(row.userId, row.seriesId);
                kept.push(item);
            }
            const removed = data.Items.length - kept.length;
            data.Items = hidden.length && limit > 0 && firstPage ? kept.slice(0, limit) : kept;
            if (typeof data.TotalRecordCount === 'number' && data.TotalRecordCount > 0) {
                data.TotalRecordCount = Math.max(0, data.TotalRecordCount - removed);
            }
            return reply.type('application/json; charset=utf-8').send(JSON.stringify(data));
        } catch (error) {
            request.log.info({ err: error }, 'Next Up: could not filter; showing everything');
            return reply.send(body);
        }
    });
}
