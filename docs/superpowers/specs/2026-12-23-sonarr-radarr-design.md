# Add requests to Sonarr/Radarr: short design

Status: approved by David 2026-12-23. No code written yet. Size: small, one pull request.

## Why
David gets a request, copies its ID and adds the title to Radarr or Sonarr by hand. One press of **Add** should do that, and everyone should see that the request is being handled.
("Copies by hand" is Claude's reading; the rest is David's.)

## What David decided
- Only the admin sees **Add**, on the Requests page. The app is picked automatically: movie = Radarr, show = Sonarr.
- A successful Add sets the request to **In progress**, which everyone already sees.
- A **Requests** link in the top bar, admin only, right after Analytics.
- Settings per app: URL, API key, quality profile, root folder, Test connection. Profiles and folders are loaded from the app.
- API v3, lookup by `imdb:<id>`. All calls go through the server; keys never reach the browser.
- Title already in the app = success.
- No match or app unreachable: request stays publicly **Requested**, only the admin sees the error, can retry.
- Shows use the seasons stored with the request.

## What it looks like (admin)

    Dune: Part Two (2024)   Movie         [Add to Radarr]
      Petr    Requested   [status v]  [Remove request]

    after success:                        Sent to Radarr
      Petr    In progress

    after a failure:                      [Retry]
      "Radarr could not be reached. Nothing was changed."

    Settings (bottom of Requests page, once for each app)
      Radarr URL [http://192.168.0.3:7878]   API key [saved]
      [Test connection]  -> Connected
      Quality profile [HD-1080p v]   Root folder [/movies v]   [Save]

## Claude's calls (correct any of these)
1. **One Add per title, not per person.** If two people want different seasons, one press sends all of them and marks all open requests for that title In progress.
2. **Show already in Sonarr:** turn on the requested seasons and search for them. Counting it as success and stopping would download nothing. Seasons that are already on stay on.
3. **Only requested seasons are monitored.** Seasons announced later are not picked up automatically; new episodes of a requested season are.
4. **Movie already in Radarr:** success, nothing in Radarr is changed.
5. **The status dropdown stays a label only.** Changing it never contacts Sonarr/Radarr.
6. **"Sent" is remembered separately from the status.** The board already sets In progress by itself when some episodes exist, so status alone cannot tell whether a title was sent. If someone later adds a season, Add comes back.
7. **No IMDb ID at TMDB** = "no match", with a message saying so.
8. **The error is shown on the card, not stored.** After a page reload the card simply shows Add again.
9. **Changing the URL requires entering the key again**, so a saved key is never sent to a different address.
10. **Side menus stay as they are**; they already have Requests.

## Not included
Download progress, removing titles from the apps when a request is removed, per-request quality, automatic adding without David's press.

## Approaches
- **Chosen: the existing request server talks to Sonarr/Radarr directly.** Smallest change; reuses the request board and its private key storage.
- **Switch on the dormant Seerr connection.** Means running another app with its own users and requests, duplicating the board.
- **Call Sonarr/Radarr from the browser.** Would expose the keys. Ruled out.

"What triggers it": an Add button (chosen) or choosing In progress in the dropdown (rejected, because marking something by hand would start a download).

## Notes for the builder
- `backend/src/requestBoard.js`: reuse `identifiers()`, the `fail()` pattern and the 0600 temp-file-then-rename credential storage. Put the Sonarr/Radarr calls in their own small module.
- New nullable `sent_at` column on `request_board`, added like `available_at`. Clear it when `add()` merges new seasons.
- New admin-only routes: read settings (no key, only "key saved"), test, save, and add for a title. Block two simultaneous adds of one title.
- `upstreams.json()` times out after 5 s; lookups need longer. Errors must not contain the key or raw upstream text.
- An "already exists" reply from the POST is success too (re-check, then continue).
- Web: `requestBoard.js`, `requestmedia.html/js`; top bar link in `UserViewNav.tsx` (patch 0005). The other layout has no such top bar links.
- `imdb:` lookup was confirmed in the current source of Radarr and Sonarr v4. Sonarr v3 was not checked.
- Before release, test against real Radarr and Sonarr containers, especially which seasons end up monitored after a new show is added.
- Update `docs/REQUEST-BOARD.md`.
