# Scoped LG webOS fallback

Implemented and approved for publication and TrueNAS deployment as v0.1.0-alpha.9 on 2026-11-08.

## Scope

Disable household Community, Requests, chat and online presence only when the user agent identifies LG webOS (`Web0S` or `webOS`, case insensitive) and `Element.prototype.replaceChildren` is not a function. The reported LG 65NANO913NA on webOS 5.6 uses Chromium 68; replaceChildren requires Chromium 86. TV user agents do not reliably identify individual models, so the exclusion targets this compatibility case, not a guessed model name.

A webOS client with the required API retains all custom features. Non-webOS devices retain their existing behavior, even when missing that API. This deliberately does not introduce a general unsupported-browser policy or change upstream Jellyfin compatibility.

## Behavior

Skip construction of custom homepage previews and the global chat/presence initializer. Standard homepage loading, resume, pause and teardown remain operational. Hide the custom header control and both interfaces' custom navigation entries. Exclude the Community and Requests routes on the affected clients. Guard the chat initializer and heartbeat as well, preventing accidental later initialization or presence polling.

Do not change authentication, library access, media, database records, playback settings, or the volume-wheel fix. The deferred 24-hour Declined-request cleanup remains unimplemented.

## Verification

Two orchestration tests first failed against the previous code because the old LG client still constructed homepage previews and initialized chat. After gating, they pass and confirm standard library sections still load/resume. Additional tests cover LG spelling variants, supported LG clients, desktop/mobile/Tizen controls, and exclusion/preservation of custom routes in both interfaces. All 201 web tests and the TypeScript check pass. The production build passes with the two existing bundle-size warnings. The aggregate distribution patch was applied using git am in a disposable checkout and reproduced every changed file.

Actual TV startup, remote navigation and playback still require acceptance testing on the affected television. A simulated older DOM is not a physical webOS test.

## Release prerequisite

Alpha.8 was stopped by the backend dependency audit before image publication. The follow-up release updates Fastify 5.12.5 to 5.12.6 and compatible fast-uri dependencies to patched versions. All 23 backend tests pass and the production audit reports zero vulnerabilities. No backend product behavior or schema changes were added.

## Very old webOS (3.x, Chromium 38)

Reported 2026-12-10 on an LG UJ635V (webOS 3.5): the app connects, then stays on the Jellyfin logo. The web build targets ES5 for these engines, but only Babel-transpiles the node_modules packages listed in `webpack.common.js`. Our dependency hardening raised DOMPurify from 2.5.9 to 3.4.17, whose distribution uses ES2015 syntax (`let`, arrow functions), so the bundle failed to parse before any app code ran. Upstream avoids this by blocking DOMPurify major updates.

Fix: DOMPurify is added to the transpiled package list, keeping the 3.x security fixes. Upstream's `npm run escheck` (ES5 check of `dist`) now runs in CI and in the web image build, so any future dependency that ships too-new syntax fails the build instead of reaching TVs. The app then loaded on the UJ635V, but title pages kept spinning.

### DOMPurify 3 at runtime

The TV crash reporter (below) showed `TypeError: Illegal invocation` inside DOMPurify 3's `sanitize` when the details page cleans the overview text, so the page never finished loading and Play did nothing. DOMPurify 3 does not run on Chromium 38 even when transpiled. All app imports now go through `src/scripts/dompurify.js`, which tries DOMPurify 3 once and falls back to DOMPurify 2.5.9 (installed as the alias `dompurify-legacy`, the version stock Jellyfin 12.0 to 12.4 ships) only if that throws. Every other browser keeps 3.x.

## TV crash reports

Old TV browsers fail silently (for example, Play spinning forever on webOS 3.5). An inline ES5 script in `index.html` runs before the app bundle on TV user agents (webOS, Tizen, SmartTV) only. It sends uncaught errors, resource load failures and `console.error` output (at most 60 per page load, plus one "hello" entry that confirms it is active) to `POST /api/community/client-errors` with the signed-in user's token. The backend saves each report in its SQLite database (table `client_errors`) and logs it, so reports survive restarts and nightly updates. Administrators read the newest 200 with `GET /api/community/client-errors` (add `?limit=2000` for more).

The backend's own warnings and errors are saved the same way (table `server_logs`, read with `GET /api/community/server-logs`), because the container log is lost when an update replaces the container. Both tables delete rows older than 90 days, checked at start-up and every hour, and keep at most 20,000 rows each.

Limits: the reporter only sends once the TV has a stored Jellyfin sign-in, so a failure before or during the first sign-in is queued but never sent. It only runs when the TV loads the web app through the community gateway; a client that talks straight to Jellyfin Server (port 8096) never loads it.
