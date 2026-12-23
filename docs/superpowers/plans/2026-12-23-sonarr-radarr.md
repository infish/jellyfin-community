# Sonarr/Radarr from the request board: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline, without subagents. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One admin press of "Add" sends a requested title to Radarr or Sonarr, starts the search, and sets the request to In progress.

**Architecture:** A new backend module, `downloadApps.js`, owns settings and all Sonarr/Radarr HTTP. `requestBoard.js` picks the app, finds the IMDb ID and records the result. The Requests page gets the button and two settings forms; the top bar gets one link.

**Tech Stack:** Node 24 ESM, Fastify, node:sqlite, node:test; Jellyfin Web (vanilla JS page, React top bar), vitest.

**Spec:** `/mnt/project-files/specs/2026-12-23-sonarr-radarr-design.md` (approved by David 2026-12-23)

## Global Constraints

- One branch, one pull request. First commit copies the spec to `docs/superpowers/specs/` and this plan to `docs/superpowers/plans/`. Merging needs David's explicit OK.
- API v3; lookup `term=imdb:<id>`; key only in the `X-Api-Key` header, never in a URL, response, log or error text.
- Any failure leaves the request's status unchanged, so everyone still sees Requested. Only the admin sees the error.
- All new routes: `board.access(user)` first, then 403 unless `user.isAdmin`.
- App failures answer **502**, never the app's own status (a passed-through 401 looks like a Jellyfin sign-out; 500 hides the message). Admin input mistakes answer 400.
- No new dependencies. Follow the compact style of `requestBoard.js`.

- David runs **Sonarr 5.0.0.3119** (image by home-operations). Its source (`v5-develop`) still has API v3 with everything used here; the version check must accept 4 and 5. Always send lookup results back with all their fields (Sonarr 5 adds some, such as `seasonType` and `language`).

## Review Focus

- Show already in Sonarr with the season off: the season is turned on and searched, others untouched (Task 1).
- TMDB and Sonarr disagree on seasons: clear error, nothing changed in Sonarr (Task 1).
- Double click or two tabs: one POST only (Task 2).
- A season is requested while Add is running, or after it: it must not count as sent (Task 2).
- URL typed with a trailing slash or base path (`http://nas:7878/radarr/`): works (Task 1).

---

### Task 1: Sonarr/Radarr client and settings storage

**Files:**
- Create: `backend/src/downloadApps.js`, `backend/test/download-apps.test.js`
- Modify: `backend/src/upstreams.js` (`json`), `backend/package.json` (add the file to `check`)

**Interfaces:**
- `Upstreams.json(url, options, timeoutMs = this.config.upstreamTimeoutMs)`; existing callers unchanged.
- `export const APPS = {radarr:{label:'Radarr',type:'movie'}, sonarr:{label:'Sonarr',type:'tv'}}`
- `export class DownloadApps`, `constructor(upstreams, config)`:
  - `settings()` -> `{radarr:{configured,url,keySaved,qualityProfileId,rootFolder}, sonarr:{...}}` (never the key)
  - `async test(app, {url,apiKey})` -> `{version, qualityProfiles:[{id,name}], rootFolders:[path]}`
  - `async save(app, {url,apiKey,qualityProfileId,rootFolder})` -> `settings()`
  - `async addMovie(imdbId)` and `async addSeries(imdbId, seasons)` -> `{existing:boolean}`

**Decisions:**
- Stored in `download-apps.json` beside the database, using the same temp file, rename and mode 0600 as `library-credentials.json`. In memory only when `databasePath` is `:memory:`.
- URL: http/https only, no username/password/query/hash, trailing slashes removed, base path kept.
- Blank `apiKey` means "use the saved key", allowed only if the URL equals the saved URL; otherwise 400 `Enter the API key for this address`.
- `test` calls `/api/v3/system/status`, `/qualityprofile`, `/rootfolder`. It rejects when `appName` is not the expected app, and Sonarr below version 4 (`Sonarr 4 or newer is needed`).
- `save` runs `test` first and accepts only a profile and folder from that answer.
- Calls use a 30 s timeout. Errors (502), with `<App>` as the label:
  - upstream 401: `<App> did not accept the API key`
  - other upstream status: `<App> returned an error (<status>)`
  - no answer: `<App> could not be reached`
  - not configured: `<App> is not set up yet. Fill in its settings at the bottom of this page.`
  - empty lookup, or `imdbId` in the result differs: `<App> found no match for <imdbId>`
- An `id` above 0 in the lookup result means the title is already in the app. If a POST answers 400, look up once more; an `id` now means existing, otherwise report the error.
- **Movie, new:** POST `/api/v3/movie` with the lookup result plus `qualityProfileId, rootFolderPath, monitored:true, minimumAvailability:'released', addOptions:{searchForMovie:true}`. **Existing:** no further calls.
- **Series, new:** POST `/api/v3/series` with the lookup result plus `qualityProfileId, rootFolderPath, monitored:true, seasonFolder:true, monitorNewItems:'none', seasons` (`monitored` true only for requested), `addOptions:{monitor:'skip',searchForMissingEpisodes:true}`. `skip` makes Sonarr use the season flags.
- **Series, existing:** GET `/api/v3/series/{id}`, PUT it back with `monitored:true` and the requested seasons on (skip the PUT if nothing changes), then POST `/api/v3/command` `{name:'SeasonSearch',seriesId,seasonNumber}` per requested season.
- Before any POST/PUT, if a requested season is missing from Sonarr's list: `Sonarr does not list season <n> of this show`.

- [ ] **Step 1: Write failing tests** with a fake `fetch` that records calls:
  - `settings and errors never contain the API key`
  - `saved settings survive a restart with mode 0600`
  - `changing the URL requires the key again`
  - `base path and trailing slash are kept usable` (first call goes to `http://nas:7878/radarr/api/v3/system/status`)
  - `test accepts Sonarr 4 and 5.0.0.3119, and rejects the wrong app and Sonarr 3`
  - `a new movie is posted with profile, folder and search`
  - `an existing movie makes no POST`
  - `a POST answering 400 for a title that now exists counts as existing`
  - `a new series monitors only requested seasons`: request `[2]`, assert seasons 0 and 1 false, 2 true, and `monitorNewItems==='none'`
  - `an existing series turns on the missing season and searches it`: exactly one PUT, one SeasonSearch for season 2, season 1 unchanged
  - `an unknown season changes nothing`: no POST or PUT
  - `refused key, server error, no answer and no match give their own messages`: assert the exact texts above and `statusCode===502`
- [ ] **Step 2:** `cd backend && node --test test/download-apps.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Same command, expected PASS. `npm run check` exits 0.
- [ ] **Step 5:** Commit `Add Sonarr and Radarr client`.

### Task 2: Add a requested title from the board

**Files:**
- Modify: `backend/src/requestBoard.js`, `backend/test/request-board.test.js`, `docs/REQUEST-BOARD.md`

**Interfaces:**
- Consumes: `DownloadApps`, `APPS` from Task 1.
- Produces:
  - `GET /api/community/request-board/download-apps` -> `settings()`
  - `POST /api/community/request-board/download-apps/:app/test` -> `test()` result
  - `PUT /api/community/request-board/download-apps/:app` -> `settings()`
  - `POST /api/community/request-board/title/:type/:id/add` -> `{app:'Radarr'|'Sonarr', existing}`
  - For admins only, each request in the board list gains `sent:boolean`.

**Decisions:**
- New nullable column `sent_at INTEGER`, migration row 6 if that number is free (check the other modules), otherwise the next free one, written like `migrateCompletion()`.
- "Open" requests: not removed, status `requested` or `in_progress`. Add covers every open request for the title; seasons are their union. None open: 404 `Request not found`.
- IMDb ID comes from `details()` with the same `tt` check as `identifiers()`; share that check. None: 502 `This title has no IMDb ID, so <App> cannot match it`.
- After success, in one transaction, set `status='in_progress', sent_at=now, updated_at=now` on the open rows whose `seasons` still equal the value read at the start.
- A title already being added: 409 `This title is already being added`. Release the lock in `finally`.
- In `add()`, set `sent_at=NULL` when the merge adds a season or resets the status to `requested`.
- The status dropdown route does not touch Sonarr/Radarr.

- [ ] **Step 1: Write failing tests** (extend `setup` to answer Sonarr/Radarr hosts):
  - `only administrators reach download app settings and add`: 403 for all four routes as `requester`
  - `adding a movie marks every open request in progress and sent`: two requesters; the ordinary user's list has no `sent` key
  - `adding a show sends the union of requested seasons`
  - `a failed add leaves the request as requested and can be retried`: 502, status `requested`, then a second call succeeds
  - `two adds at once send one POST`: the other gets 409
  - `a season requested later or during the add is not marked sent`
  - `changing the status by hand contacts no download app`
  - `a title without an IMDb ID is refused with a clear message`
- [ ] **Step 2:** `cd backend && node --test test/request-board.test.js`. Expected: new tests FAIL, old ones pass.
- [ ] **Step 3:** Implement. Update `docs/REQUEST-BOARD.md`: setup, what Add does, the credentials file (keep it in private backups), and the sentence saying Sonarr/Radarr are not changed now applies to removal only.
- [ ] **Step 4:** `npm test && npm run check` in `backend`. Expected: all pass.
- [ ] **Step 5:** Commit `Send requests to Sonarr and Radarr`.

### Task 3: Add button and settings on the Requests page

**Files:**
- Modify in `web/src/`: `scripts/community/requestBoard.js`, `scripts/community/community.scss`, `apps/legacy/controllers/requestmedia.html`, `apps/legacy/controllers/requestmedia.js`
- Test: `web/src/scripts/community/requestBoard.test.ts`

**Interfaces:** Consumes the four Task 2 routes and `sent`.

**Decisions:**
- Non-compact cards, admin only. Any open request with `sent` false: button `Add to Radarr` (movie) or `Add to Sonarr` (show). Otherwise, if any is open: text `Sent to Radarr` / `Sent to Sonarr`. Nothing open: neither.
- Pressing disables the button and shows `Adding…`. Success calls `onChange()`. Failure shows the server's message on the card (`role="alert"`) and the button becomes `Retry`.
- Two admin-only forms, Radarr then Sonarr, after the library-check form and in its style: URL, API key (password field, placeholder `Saved` when `keySaved`), `Test connection`, then quality profile and root folder lists, `Save`. Lists and Save stay disabled until a test succeeds; saved choices are preselected. Editing URL or key disables them again.
- Clear both key fields and hide both forms on `viewhide` and at the start of `onResume`, like the TMDB field.

- [ ] **Step 1: Write failing tests:**
  - `only administrators see Add, and it names the right app`
  - `a failed add shows the error and offers Retry`
  - `sent and finished titles show no Add button`
  - `profiles and folders unlock only after a successful test`
  - `download app keys are cleared when the page is left`
- [ ] **Step 2:** In a prepared checkout (`sh scripts/prepare-web.sh`; see project memory for the `classlist.js` install problem), copy the edited `web/` files in and run `npx vitest run src/scripts/community/requestBoard.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement, copying files into the checkout to test.
- [ ] **Step 4:** Same command, expected PASS. Then lint the changed files with the checkout's own ESLint.
- [ ] **Step 5:** Commit `Add Sonarr and Radarr controls to Requests`.

### Task 4: Requests link in the top bar

**Files:**
- Modify: `patches/0005-Add-community-pages-to-menus-and-routes.patch`, through the checkout (`UserViewNav.tsx`) and `scripts/save-web.sh` as described in `docs/WEB-CHANGES.md`

**Decisions:** Directly after the Analytics button, same admin condition and pattern: label `Requests`, `to='/request-media'`, icon `AddToQueue` from `@mui/icons-material/AddToQueue`. Side menus unchanged.

- [ ] **Step 1:** Edit, fold into the 0005 commit, run `sh scripts/save-web.sh`.
- [ ] **Step 2:** `git status` here. Expected: only patch 0005 changed; other patches differ at most in index lines.
- [ ] **Step 3:** Run the checkout's type check and `node scripts/check-navigation.mjs`. Expected: no new errors.
- [ ] **Step 4:** Commit `Add Requests to the admin top bar`.

### Task 5: Try it against real apps and open the pull request

- [ ] **Step 1:** Start Docker, the local Jellyfin setup from project memory `/known-limits.md`, and real Radarr and Sonarr 5 containers (Sonarr: the home-operations image, as close to David's 5.0.0.3119 as available). If an image or the apps' metadata service is blocked here, say so in the pull request; do not claim this step passed.
- [ ] **Step 2:** Check in the apps themselves: a new movie has the right profile and folder and a search started; a new show has only the requested seasons **and their episodes** on; requesting another season turns on just that one; pressing Add for an existing movie succeeds.
- [ ] **Step 3:** Stop Radarr, press Add. Expected: the error on the admin's card, Requested for an ordinary user, and Retry works after restarting it.
- [ ] **Step 4:** Search responses, backend logs and the browser's network list for both API keys. Expected: none.
- [ ] **Step 5:** Screenshot the board and settings for David. Push, open the pull request, and ask David for the merge OK.
