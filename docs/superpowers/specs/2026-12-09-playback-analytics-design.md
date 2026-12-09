# Playback analytics: design

Status: draft for David's approval (brainstorm 2026-12-09). Mockups: https://claude.ai/artifact/8MkwZ4pfpXBK6hMG5tsw5C

## Why

The Jellyfin Playback Reporting plugin's data doesn't answer the questions David cares about. There's no clear watch time per person, and nothing about genre, cast, directors or format. David wants a real analytics view for himself as admin: who watches most, what gets watched most, trends over time, and breakdowns by genre, format, actors, directors and so on.

## Goals

- Record every play on the server, from every app (TV, phone, web, tablet), with real watch time that leaves out paused time.
- Link each play to the item's details (genres, cast, directors, studio, year, resolution, codec, audio and subtitle language) so any of these can be used for breakdowns.
- An admin-only Analytics page inside the patched Jellyfin web UI with three screens: Overview, One title, One viewer (see the mockups).
- Time ranges: 7 days, 30 days, this year, all time.

## Non-goals

- Importing the plugin's old history. David said starting fresh is fine.
- Stats for non-admin users (no "your year in review" for now).
- Live "now playing" view (presence already covers who is online).
- Exports, multiple servers, music and audiobooks (video only for v1).

## Anti-goals

- Any non-admin can see anyone's viewing history.
- Changes to Jellyfin Server itself, or a new server plugin to maintain.
- Slowing Jellyfin down noticeably.

## Approaches considered

1. **Ready-made app (Jellystat or Streamystats).** Fastest, but a separate app with its own Postgres and login, and generic breakdowns (actors and directors likely thin).
2. **Build into the community backend (chosen by David).** Fits the existing stack (Node/Fastify/SQLite behind Caddy), one deploy, every breakdown possible.
3. **Custom Jellyfin server plugin (C#).** Exact events, but a new language and breaks with Jellyfin updates, same as the current plugin. Dropped.
Building on the Playback Reporting plugin was ruled out: no history needed, and its data has no metadata links.

## How it works

**Collector (backend).** Every 10 seconds the backend calls Jellyfin's `GET /Sessions` with the existing server API key and looks at each session with a `NowPlayingItem`. For each (session, item) it keeps an open play and adds the time since the last poll when the session is not paused (gaps capped at 30 s so a missed poll or sleep doesn't inflate time). It records: user, item, start and end time, watched seconds, furthest position, item runtime, play method (direct play / direct stream / transcode), transcode reasons, video resolution, audio and subtitle streams in use, client and device. A play closes when the session stops showing that item for 2 polls, or when the item changes. Open plays are written to SQLite as they go, so a backend restart loses at most one poll.

**Counting rules (my calls, adjustable).** A play counts once at least 2 minutes are watched. "Finished" means the furthest position reached 90% of runtime, or Jellyfin marks it played. Episodes roll up to their series for series-level stats.

**Item details.** When a new item is seen, the backend fetches `GET /Items/{id}` with genres, people, studios, media streams and dates, and stores it in its own tables. Details are refreshed at most daily. For library-wide insights (never watched, new additions), a nightly job reads the library item list (ids, type, added date, size).

**Storage (SQLite, same database file).** Tables, roughly: `stat_plays`, `stat_items`, `stat_item_people` (person, role: actor/director/writer), `stat_item_genres`, `stat_users` (id, name cache), `stat_library_snapshot`. Stats queries run on these with indexes on time, user and item. Data is kept forever (it's small).

**API.** Admin-only routes under `/api/community/admin/stats/…`: overview (with range), titles list, one title, viewers list, one viewer, library insights. Rejected with 403 for non-admins. Behind a feature flag `STATS_ENABLED`.

**Page.** A new "Analytics" page in the patched jellyfin-web, linked from the admin area, matching the mockups. Charts drawn with plain HTML/CSS/SVG, no heavy chart library.

## Metrics (from the mockups)

- Overview: watch time, plays, active viewers, titles watched; watch time per day (movies vs series); who watches most; most-watched titles (plays, hours, viewers, finished %); by genre; top actors; top directors; resolution, playback method, devices.
- Library and server: never-watched titles (with biggest files), titles people gave up on, share of new additions watched, series still being followed, busiest moment (most streams at once, how many transcoding), why things transcoded, release decade, audio and subtitle languages.
- One title: plays, viewers, watch time, finished %, where people stop watching, who watched and how far, plays per week since added.
- One viewer: totals, when they watch (day × time heatmap), top titles, devices.

## Constraints

- Jellyfin Server stays unmodified; only its public API is used.
- Deploys the usual way: tag, CI builds images, swap image lines in the TrueNAS YAML.
- Times shown in the server's local time zone.

## Left to the builder

- Exact table and index layout, query shapes, and whether to precompute daily totals.
- Poll interval tuning (10 s default) and whether to use Jellyfin's WebSocket session feed instead later.
- Where exactly the Analytics link sits in the admin UI.

## After launch

The Playback Reporting plugin can be uninstalled once David is happy with the new numbers.
