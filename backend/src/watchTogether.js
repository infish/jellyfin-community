// Hides abandoned Watch Together (SyncPlay) groups. Jellyfin keeps a group for
// as long as it thinks a member's browser or app is connected, so a group can
// stay listed for days after everyone stopped watching. The gateway sends
// Jellyfin's /SyncPlay/List through this service, which leaves those out.
//
// A group is hidden once none of its members has played anything for 15
// minutes. It comes back when the group itself is playing again; a member
// watching something alone does not bring it back.
//
// The group still exists in Jellyfin, so its members are not affected. Anything
// going wrong here must never break Watch Together: when in doubt, the answer
// from Jellyfin is passed on unchanged.
import { AUTH_HEADERS } from './nextUp.js';

// Caddy rewrites any spelling of /SyncPlay/List to this exact path.
export const GROUP_LIST_PATH = '/SyncPlay/List';
export const IDLE_MS = 15 * 60_000;
const SESSIONS_FRESH_MS = 60_000;
const FORGET_GROUP_MS = 24 * 60 * 60_000;
const FORWARD_HEADERS = [...AUTH_HEADERS, 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host'];

/** Decides which groups are abandoned, from who is playing something right now. */
export class IdleGroups {
    constructor(now = Date.now) {
        this.now = now;
        this.sessionsAt = -Infinity;
        this.lastPlayed = new Map(); // member name -> last time they were playing something
        this.groups = new Map(); // group id -> { firstSeen, lastSeen, hidden }
    }

    /** Called with Jellyfin's active sessions each time they are polled. */
    sessions(sessions) {
        this.sessionsAt = this.now();
        for (const session of sessions) {
            if (!session.NowPlayingItem) continue;
            for (const name of [session.UserName, ...(session.AdditionalUsers ?? []).map(user => user.UserName)]) {
                if (name) this.lastPlayed.set(name, this.sessionsAt);
            }
        }
    }

    filter(groups) {
        const now = this.now();
        for (const [id, group] of this.groups) if (now - group.lastSeen > FORGET_GROUP_MS) this.groups.delete(id);
        // Without a recent look at who is playing, there is nothing to judge by.
        const canJudge = now - this.sessionsAt <= SESSIONS_FRESH_MS;
        return groups.filter(({ GroupId, State, Participants }) => {
            if (!this.groups.has(GroupId)) this.groups.set(GroupId, { firstSeen: now, hidden: false });
            const group = this.groups.get(GroupId);
            group.lastSeen = now;
            if (!canJudge) return true;
            const lastPlayed = Math.max(...Participants.map(name => this.lastPlayed.get(name) ?? -Infinity));
            if (group.hidden) {
                if (State !== 'Idle' && now - lastPlayed < IDLE_MS) group.hidden = false;
            } else if (now - Math.max(group.firstSeen, lastPlayed) >= IDLE_MS) {
                group.hidden = true;
            }
            return !group.hidden;
        });
    }
}

export function registerWatchTogether(app, upstreams, config, idleGroups) {
    app.get(GROUP_LIST_PATH, async (request, reply) => {
        const headers = { accept: 'application/json' };
        for (const name of FORWARD_HEADERS) if (request.headers[name]) headers[name] = request.headers[name];
        const query = request.raw.url.split('?')[1];
        const response = await upstreams.fetch(`${config.jellyfinUrl}${GROUP_LIST_PATH}${query ? `?${query}` : ''}`, {
            headers, redirect: 'manual', signal: AbortSignal.timeout(Math.max(config.upstreamTimeoutMs, 15000))
        });
        const body = await response.text();
        reply.code(response.status).header('Cache-Control', 'private, no-store');
        const type = response.headers.get('content-type');
        if (type) reply.type(type);
        if (!response.ok) return reply.send(body);
        try {
            const kept = JSON.stringify(idleGroups.filter(JSON.parse(body)));
            return reply.type('application/json; charset=utf-8').send(kept);
        } catch (error) {
            request.log.info({ err: error }, 'Watch Together: could not filter; showing every group');
            return reply.send(body);
        }
    });
}
