# Playback Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record every video play on the Jellyfin server with real watch time and item details, and show admin-only analytics (Overview, One title, One viewer, Library and server insights) in the patched web UI.

**Architecture:** A collector inside the community backend polls Jellyfin `GET /Sessions` every 10 s with the admin library API key the request board already holds, turns sessions into plays, and stores them plus item metadata in new `stat_*` tables in the existing SQLite file. Admin-only Fastify routes under `/api/community/admin/stats/` run aggregate queries. A new legacy controller page `#/analytics` in the jellyfin-web patch renders them with plain HTML/CSS bars.

**Tech Stack:** Node 24 (`node:sqlite`, `node:test`), Fastify 5, jellyfin-web v12 legacy controllers, patch file `patches/0001-Add-household-community-interface.patch`.

**Spec:** `docs/superpowers/specs/2026-12-09-playback-analytics-design.md`. Mockups: https://claude.ai/artifact/8MkwZ4pfpXBK6hMG5tsw5C

## Global Constraints

- Jellyfin Server is not modified; only its HTTP API is used.
- Admin only: every stats route returns 403 for non-admins; the nav link renders only for `Policy.IsAdministrator`.
- Feature flag `STATS_ENABLED` (default `true`); when false, routes return 503 and the collector does not start.
- Poll interval 10 000 ms (`config.statsPollIntervalMs`, `0` disables the timer for tests). Gap cap 30 000 ms per poll.
- A play counts once `watched_ms >= 120000`. Finished = `max_position_ms >= 0.9 * runtime_ms` (the spec also allowed Jellyfin's played flag; dropped because sessions don't carry it reliably).
- A play closes when its (session, item) pair is absent for 2 consecutive polls, or the session's item changes.
- Video only: `NowPlayingItem.Type` in `Movie`, `Episode`, `Video`, `MusicVideo`. Everything else is ignored.
- Day buckets use server local time (`'localtime'` in SQLite); the container gets `TZ` from compose.
- No new npm dependencies in backend or web.
- Ranges accepted: `7d`, `30d`, `year` (calendar year to date), `all`. Anything else is 400.

## Review Focus

1. **Backend restart mid-play:** open plays are persisted each tick; on start, plays with `ended_at IS NULL` older than 60 s are closed at their `last_seen_at`, not inflated to now. Test in Task 2.
2. **Library API key missing or revoked:** collector logs once per hour and does nothing; overview returns `{ setupNeeded: true }` instead of a 500. Tests in Tasks 2 and 5.
3. **Item deleted from Jellyfin after being watched:** stats still show the stored name; metadata refresh that gets no item keeps the old row. Test in Task 3.
4. **Same user on two devices at once, or two users on one item:** plays are keyed per session, so both count separately. Test in Task 2.
5. **Seeking forward (skipping)** must not add watch time: time comes from wall clock while unpaused, not position delta. Test in Task 2.

---

### Task 1: Stats schema and store

**Files:**
- Create: `backend/src/stats/statsStore.js`
- Test: `backend/test/stats-store.test.js`

**Interfaces:**
- Produces: `class StatsStore { constructor(db, now = Date.now) }` that runs its migration (migration version 20) creating:
  - `stat_plays(id TEXT PK, session_id, user_id, user_name, item_id, started_at INT, last_seen_at INT, ended_at INT NULL, watched_ms INT, max_position_ms INT, runtime_ms INT, play_method TEXT, transcode_reasons TEXT JSON, video_height INT, audio_language TEXT, subtitle_language TEXT NULL, client TEXT, device TEXT, finished INT)`, indexes on `(started_at)`, `(user_id, started_at)`, `(item_id, started_at)`, partial index on `ended_at IS NULL`.
  - `stat_items(item_id PK, type, name, series_id, series_name, season INT, episode INT, year INT, runtime_ms INT, date_added INT, size_bytes INT, video_height INT, video_codec, studios TEXT JSON, fetched_at INT)`
  - `stat_item_genres(item_id, genre, PK(item_id, genre))`, `stat_item_people(item_id, person_id, name, role, PK(item_id, person_id, role))` with role in `Actor|Director|Writer`.
  - `stat_library(item_id PK, type, name, series_id, date_added INT, size_bytes INT, seen_at INT)`
- Methods: `upsertOpenPlay(play)`, `closePlay(id, endedAt, finished)`, `openPlays() -> play[]`, `closeStale(olderThanMs)`, `upsertItem(item, genres: string[], people: {id,name,role}[])`, `itemFetchedAt(itemId) -> number|null`, `replaceLibrary(rows)`.
- `Store` gets `this.stats = new StatsStore(this.db, this.now)` in its constructor (modify `backend/src/store.js`).

- [ ] **Step 1: Write failing tests** `stats store creates tables idempotently` (constructing twice on one db doesn't throw), `upsertOpenPlay then closePlay persists finished flag`, `closeStale closes plays whose last_seen_at is older than the cutoff at last_seen_at`, `upsertItem replaces genres and people`.
- [ ] **Step 2: Run** `cd backend && node --test test/stats-store.test.js` → FAIL (module missing).
- [ ] **Step 3: Implement** with prepared statements; JSON columns stored via `JSON.stringify`.
- [ ] **Step 4: Run** the same command → PASS; then `npm test` → all pass.
- [ ] **Step 5: Commit** `feat(stats): add playback stats tables`.

### Task 2: Session collector

**Files:**
- Create: `backend/src/stats/collector.js`
- Test: `backend/test/stats-collector.test.js`

**Interfaces:**
- Consumes: `StatsStore` (Task 1).
- Produces: `class StatsCollector { constructor({ stats, fetchSessions: () => Promise<Session[]>, onNewItem: (itemId) => void, now, log }) ; tick(sessions: Session[]) ; async poll() ; start(intervalMs) ; stop() }`. `Session` is Jellyfin's `/Sessions` element: `Id, UserId, UserName, Client, DeviceName, NowPlayingItem{Id, Type, RunTimeTicks}, PlayState{PositionTicks, IsPaused, PlayMethod, AudioStreamIndex, SubtitleStreamIndex}, TranscodingInfo{TranscodeReasons, Height}, NowPlayingItem.MediaStreams`.
- Play id = `${session.Id}:${item.Id}:${startedAt}`. Ticks → ms is `/ 10_000`.
- `poll()` catches fetch errors, logs at most once per hour, never throws. On construction it calls `stats.closeStale(60_000)`.

- [ ] **Step 1: Write failing tests** (all drive `tick()` with a fake clock):
  - `unpaused time accumulates between ticks` (3 ticks 10 s apart → `watched_ms` 20000).
  - `paused time is not counted`.
  - `gap over 30 s counts as 30 s`.
  - `seeking forward adds no extra watch time` (position jumps 20 min in 10 s → watched +10000, `max_position_ms` updated).
  - `play closes after two missing polls and is finished at 90%`.
  - `changing item closes the old play and opens a new one`.
  - `two sessions on the same item make two plays`.
  - `non-video items are ignored`.
  - `onNewItem is called once per unseen item`.
  - `restart closes stale open plays at last_seen_at`.
  - `poll swallows fetch errors` (fetchSessions rejects → no throw, one log call).
- [ ] **Step 2: Run** `node --test test/stats-collector.test.js` → FAIL.
- [ ] **Step 3: Implement.** Keep an in-memory `Map(key -> {play, missing})` seeded from `stats.openPlays()`; persist with `upsertOpenPlay` every tick.
- [ ] **Step 4: Run** → PASS; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(stats): collect plays from Jellyfin sessions`.

### Task 3: Item metadata and library snapshot

**Files:**
- Create: `backend/src/stats/metadata.js`
- Test: `backend/test/stats-metadata.test.js`

**Interfaces:**
- Consumes: `StatsStore` (Task 1), `upstreams.json(url, options)` (existing).
- Produces: `class StatsMetadata { constructor({ stats, json, jellyfinUrl, apiKey: () => string, now }) ; queue(itemId) ; async flush() ; async refreshLibrary() }`.
  - `flush()` batches up to 50 queued ids into `GET {jellyfinUrl}/Items?Ids=a,b&Fields=Genres,People,Studios,MediaSources,MediaStreams,DateCreated,ProductionYear&EnableImages=false` and calls `stats.upsertItem`. Skips ids with `itemFetchedAt` within 24 h. Ids missing from the response keep their old row.
  - `refreshLibrary()` pages `GET /Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=DateCreated,MediaSources&EnableImages=false&StartIndex=N&Limit=500` and calls `stats.replaceLibrary`. Size = sum of `MediaSources[].Size`.
  - Auth header: `MediaBrowser Token="<apiKey>"` built like `RequestBoard.headers`.
- People mapping keeps only `Type` in `Actor|Director|Writer`, actors capped at the first 15 by `SortOrder`.

- [ ] **Step 1: Write failing tests** with a fake `json`: `flush maps genres, people, height and size`, `flush skips items fetched within 24 h`, `missing item keeps existing row`, `refreshLibrary pages until fewer than 500 items`, `no api key means no request`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(stats): store item metadata and library snapshot`.

### Task 4: Stats queries

**Files:**
- Create: `backend/src/stats/queries.js`
- Test: `backend/test/stats-queries.test.js` (seeds plays and items directly through `StatsStore`)

**Interfaces:**
- Consumes: `StatsStore.db`.
- Produces: `class StatsQueries { constructor(db, now) }` where every method takes `range` (`'7d'|'30d'|'year'|'all'`) and counts only closed-or-open plays with `watched_ms >= 120000`:
  - `overview(range) -> { totals:{watchMs, plays, activeViewers, titles, movies, episodes}, previousWatchMs, perDay:[{day:'YYYY-MM-DD', movieMs, seriesMs}], viewers:[{userId,name,watchMs,plays,topGenre}], titles:[{itemId,name,type,plays,watchMs,viewers,finishedPct}] (series roll up by series_id, top 20), genres:[{genre,watchMs}], actors:[{name,watchMs,titles}] (top 10), directors:[…] (top 10), resolution:{'4K','1080p','720p','SD'} as ms (height ≥2000, ≥1000, ≥700, else), playMethod:{DirectPlay,DirectStream,Transcode} ms, devices:[{device, watchMs}] }`
  - `insights(range) -> { neverWatched:{count,total,biggest:[{name,sizeBytes}] (5)}, givenUp:[{itemId,name}] (started by ≥2 users, none past 30%), newAdditionsWatchedPct (library rows added in range with ≥1 counted play), seriesFollowing:{started, continuing} (series with a first play in range; continuing = a play in the last 14 days), peak:{streams, at, transcoding} (max overlapping plays), transcodeReasons:[{reason, pct}], decades:[{decade, pct}], audioLanguages:[{lang,pct}], subtitlesOnPct }`
  - `title(itemId, range) -> { item, plays, viewers, watchMs, finishedPct, dropoff:[20 numbers, % of plays whose max position passed each 5% step], who:[{name,lastAt,progressPct,finishedCount,device}], perWeek:[{week, plays}] }` (a series id aggregates its episodes).
  - `viewer(userId, range) -> { name, watchMs, sharePct, plays, movies, episodes, topGenre, heatmap: 7×8 array of ms (Mon first, 3-hour buckets, local time), titles:[{itemId,name,watchMs,genre}] (top 10), devices:[{device,pct}] }`
  - `previousWatchMs` = the same-length window before the range (null for `all`).

- [ ] **Step 1: Write failing tests**, one per method plus: `plays under 2 minutes are excluded`, `series titles roll up episodes`, `year range starts on 1 January local time`, `peak counts overlapping plays`, `dropoff for a single half-watched play is 100 for the first 10 buckets and 0 after`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** in SQL where it is a plain GROUP BY; JS for peak overlap, dropoff and heatmap. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(stats): add analytics queries`.

### Task 5: Routes and wiring

**Files:**
- Create: `backend/src/stats/routes.js`
- Modify: `backend/src/server.js` (register after `registerRequestBoard`), `backend/src/config.js` (`statsEnabled: flag('STATS_ENABLED', true)`, `statsPollIntervalMs: 10_000`), `backend/package.json` `check` script (add the four stats files), `backend/test/server.test.js` setup (pass `statsPollIntervalMs: 0`).
- Test: `backend/test/stats-routes.test.js`

**Interfaces:**
- Consumes: Tasks 1–4; `app.requestBoard.libraryApiKey` (existing decoration) as the key source.
- Produces: `registerStats(app, store, upstreams, config)` and routes, all `Cache-Control: private, no-store`:
  - `GET /api/community/admin/stats/status` → `{ enabled, setupNeeded, collecting, since }` (`since` = first play's `started_at`).
  - `GET /api/community/admin/stats/overview?range=` → `overview()`; `setupNeeded: true` added when no key.
  - `GET /api/community/admin/stats/insights?range=`, `GET …/titles/:id?range=` (id `/^[0-9a-f]{32}$/`, 404 if unknown), `GET …/viewers/:id?range=` (same id rule).
- On `onReady`: when enabled and interval > 0, `collector.start()`, metadata `flush()` every 60 s, `refreshLibrary()` at start and every 24 h; timers `unref()`ed and cleared in `onClose`.

- [ ] **Step 1: Write failing tests:** `non-admin gets 403 on every stats route`, `disabled flag returns 503`, `bad range returns 400`, `admin overview returns setupNeeded when no key`, `admin overview returns seeded totals`, `unknown title id returns 404`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(stats): admin analytics API`.

### Task 6: Analytics page in the web patch

**Files (inside the prepared `upstream/jellyfin-web` tree, then regenerated into the patch):**
- Create: `src/apps/legacy/controllers/analytics.html`, `src/apps/legacy/controllers/analytics.js`, `src/scripts/community/analytics.js` (pure render helpers), `src/scripts/community/analytics.test.ts`, `src/scripts/community/analytics.scss`
- Modify: `src/apps/legacy/routes/legacyRoutes/user.ts` and `src/apps/modern/routes/legacyRoutes/user.ts` (route `analytics`, controller `analytics`, view `analytics.html`, added to the `householdFeaturesEnabled()` filter list), `src/apps/modern/components/drawers/MainDrawerContent.tsx` and `src/scripts/libraryMenu.js` (admin-only "Analytics" link, icon `insights`), `src/strings/en-us.json` and `cs.json` if the existing pages use strings there.

**Interfaces:**
- Consumes: Task 5 routes via `communityFetch` from `scripts/community/api.js`.
- Produces: helpers `formatHours(ms) -> string` (`"212 h"`, under 1 h → `"45 min"`), `barWidths(values:number[]) -> string[]` (percent of max), `rangeLabel(range)`, and three views switched by hash query: `#/analytics`, `#/analytics?title=<id>`, `#/analytics?viewer=<id>`. Layout and sections follow the mockups exactly; when `setupNeeded`, show a message linking to the Requests page where the library key is connected; when there are no plays yet, show "Stats start counting from now".

- [ ] **Step 1:** `sh scripts/prepare-web.sh`, then `cd upstream/jellyfin-web && npm ci --ignore-scripts` (drop `classlist.js` if the proxy blocks it, as before).
- [ ] **Step 2: Write failing tests** in `analytics.test.ts`: `formatHours`, `barWidths` (max → `100%`, zeros → `0%`), `renders setup message when setupNeeded`, `renders empty-state when totals.plays is 0`.
- [ ] **Step 3: Run** `npx vitest run src/scripts/community/analytics.test.ts` → FAIL. **Step 4: Implement** the helpers, controller and page. **Step 5: Run** → PASS; `npm run lint -- src/scripts/community src/apps/legacy/controllers/analytics.js` and `npx tsc --noEmit` → clean.
- [ ] **Step 6:** Regenerate the patch: commit in the upstream tree, `git format-patch --full-index --no-signature --no-stat -1`, drop the `From`/`Date` lines, overwrite `patches/0001-…patch`; confirm it applies to a fresh `prepare-web.sh` checkout.
- [ ] **Step 7: Commit** `feat(web): admin Analytics page`.

### Task 7: Docs and deploy

**Files:**
- Create: `docs/ANALYTICS.md` (what is counted, the rules above, that it needs the library API key, that the Playback Reporting plugin can be removed afterwards)
- Modify: `README.md` feature list, `deploy/truenas.compose.yml` and `compose.yml` (`STATS_ENABLED: "true"`, `TZ: Europe/Prague` on the community service), `docs/TRUENAS.md` (one line on `TZ`).

- [ ] **Step 1:** Write the docs and compose changes.
- [ ] **Step 2: Run** `cd backend && npm test && npm run check` → PASS.
- [ ] **Step 3: Commit** `docs: playback analytics`, push branch, open PR.
