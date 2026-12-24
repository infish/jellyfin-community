// Hides abandoned Watch Together (SyncPlay) groups. Jellyfin keeps a group for
// as long as it thinks a member's browser or app is connected, so a group can
// stay listed for days after everyone stopped watching. The gateway sends
// Jellyfin's /SyncPlay/List through this service, which leaves those out.
//
// A group is hidden once nobody has watched in it for 15 minutes. An app that
// is really in a group reports to /SyncPlay/Ping every minute, which also comes
// through here. So a member counts as watching in the group when they are
// playing something and one of their apps is reporting. A member who watches
// alone, in an app that is not in the group, does not keep it listed.
//
// The group still exists in Jellyfin, so its members are not affected. Anything
// going wrong here must never break Watch Together: when in doubt, the answer
// from Jellyfin is passed on unchanged.
import { AUTH_HEADERS } from './nextUp.js';

// Caddy rewrites any spelling of /SyncPlay/List and /SyncPlay/Ping to these exact paths.
export const GROUP_LIST_PATH = '/SyncPlay/List';
export const PING_PATH = '/SyncPlay/Ping';
export const IDLE_MS = 15 * 60_000;
// Apps report every minute; allow for a few that arrive late or get lost.
const PING_FRESH_MS = 3 * 60_000;
const SESSIONS_FRESH_MS = 60_000;
const FORGET_GROUP_MS = 24 * 60 * 60_000;
const FORWARD_HEADERS = [...AUTH_HEADERS, 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host'];

/** The device ID a request was sent with, or null. */
export function deviceIdFrom(headers) {
    const value = `${headers.authorization ?? headers['x-emby-authorization'] ?? ''}`.match(/\bDeviceId="?([^",]+)/i)?.[1];
    if (!value) return null;
    try { return decodeURIComponent(value); } catch { return value; }
}

/** Decides which groups are abandoned, from who is watching together right now. */
export class IdleGroups {
    constructor(now = Date.now) {
        this.now = now;
        this.sessionsAt = -Infinity;
        this.pings = new Map(); // device id -> { at, name }: last report from an app in a group
        this.playing = new Map(); // member name -> ids of what they are playing right now
        this.lastWatched = new Map(); // member name -> last time they watched in a group
        this.groups = new Map(); // group id -> { lastActive, lastSeen }
    }

    /** Called when an app reports that it is in a group. */
    ping(deviceId) {
        this.pings.set(deviceId, { at: this.now(), name: this.pings.get(deviceId)?.name });
    }

    /** Called with Jellyfin's active sessions each time they are polled. */
    sessions(sessions) {
        const now = this.sessionsAt = this.now();
        for (const [id, ping] of this.pings) if (now - ping.at > PING_FRESH_MS) this.pings.delete(id);
        this.playing.clear();
        for (const session of sessions) {
            const ping = this.pings.get(session.DeviceId);
            if (ping) ping.name = session.UserName;
            if (!session.NowPlayingItem) continue;
            for (const name of [session.UserName, ...(session.AdditionalUsers ?? []).map(user => user.UserName)]) {
                if (!this.playing.has(name)) this.playing.set(name, new Set());
                this.playing.get(name).add(session.NowPlayingItem.Id);
            }
        }
        // By name, because some apps play the video under another device ID than they report with.
        for (const { name } of this.pings.values()) if (this.playing.has(name)) this.lastWatched.set(name, now);
    }

    /** Members who reach Jellyfin without the gateway never report here, but do play the same thing. */
    playingTogether({ State, Participants }) {
        if (State === 'Idle') return false;
        const items = Participants.flatMap(name => [...this.playing.get(name) ?? []]);
        return new Set(items).size < items.length;
    }

    filter(groups) {
        const now = this.now();
        for (const [id, group] of this.groups) if (now - group.lastSeen > FORGET_GROUP_MS) this.groups.delete(id);
        // Without a recent look at who is playing, there is nothing to judge by.
        const canJudge = now - this.sessionsAt <= SESSIONS_FRESH_MS;
        return groups.filter(item => {
            if (!this.groups.has(item.GroupId)) this.groups.set(item.GroupId, { lastActive: now });
            const group = this.groups.get(item.GroupId);
            group.lastSeen = now;
            if (!canJudge) return true;
            const watched = item.Participants.map(name => this.lastWatched.get(name) ?? -Infinity);
            group.lastActive = Math.max(group.lastActive, ...watched, this.playingTogether(item) ? now : -Infinity);
            return now - group.lastActive < IDLE_MS;
        });
    }
}

export function registerWatchTogether(app, upstreams, config, idleGroups) {
    /** Sends the request on to Jellyfin as it came, and copies the answer's status and type. */
    async function passOn(request, reply, path, options) {
        const headers = { accept: 'application/json', ...options?.headers };
        for (const name of FORWARD_HEADERS) if (request.headers[name]) headers[name] = request.headers[name];
        const query = request.raw.url.split('?')[1];
        const response = await upstreams.fetch(`${config.jellyfinUrl}${path}${query ? `?${query}` : ''}`, {
            ...options, headers, redirect: 'manual', signal: AbortSignal.timeout(Math.max(config.upstreamTimeoutMs, 15000))
        });
        reply.code(response.status).header('Cache-Control', 'private, no-store');
        const type = response.headers.get('content-type');
        if (type) reply.type(type);
        return { ok: response.ok, body: await response.text() };
    }

    app.post(PING_PATH, async (request, reply) => {
        const { ok, body } = await passOn(request, reply, PING_PATH, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body)
        });
        const deviceId = deviceIdFrom(request.headers);
        if (ok && deviceId) idleGroups.ping(deviceId);
        return reply.send(body);
    });

    app.get(GROUP_LIST_PATH, async (request, reply) => {
        const { ok, body } = await passOn(request, reply, GROUP_LIST_PATH);
        if (!ok) return reply.send(body);
        try {
            const kept = JSON.stringify(idleGroups.filter(JSON.parse(body)));
            return reply.type('application/json; charset=utf-8').send(kept);
        } catch (error) {
            request.log.info({ err: error }, 'Watch Together: could not filter; showing every group');
            return reply.send(body);
        }
    });
}
