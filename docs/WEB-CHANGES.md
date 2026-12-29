# How our web changes are stored

Jellyfin Web itself is not in this repository. `scripts/prepare-web.sh` downloads
the pinned Jellyfin Web commit into `upstream/jellyfin-web/` and adds our changes
in two parts:

1. **`web/`: files that are entirely ours** (community board, chat, reports,
   analytics, popups, tests, small helpers). The folder mirrors Jellyfin Web's
   layout, so `web/src/scripts/community/chat.js` becomes
   `src/scripts/community/chat.js`. They are copied in as one commit,
   "Add community files from web/". A file in `web/` may never replace one of
   Jellyfin's own files; the script stops if it would.
2. **`patches/`: small edits to Jellyfin's own files**, one patch per feature,
   applied in number order:

   | Patch | What it changes in Jellyfin's files |
   | --- | --- |
   | 0001 Update web dependencies | `package.json`, `package-lock.json` |
   | 0002 DOMPurify old-TV wrapper | DOMPurify imports, `webpack.common.js` |
   | 0003 TV crash reporter | `src/index.html` (`tvErrorReporter` script) |
   | 0004 Reload once after an update | `src/index.html` (`staleChunkReload`), `ErrorBoundary.tsx`, `global.d.ts` |
   | 0005 Community pages in menus and routes | both `user.ts` route lists, header nav, drawer, `libraryMenu.js` |
   | 0006 Community rows on the home page | `hometab.js`, `homesections.js` |
   | 0007 Report button on item pages | `itemDetails/index.html`, `itemDetails/index.js` |
   | 0008 Remove from Continue Watching | `itemContextMenu.js`, `multiSelect.js`, `cs.json`, `en-us.json` |
   | 0009 Volume scroll over volume controls | `playback/video/index.js` |
   | 0010 Remove from Next Up | `itemContextMenu.js`, home `nextUp.ts`, `tvrecommended.html`, `list.js`, `cs.json`, `en-us.json` |
   | 0011 Recent searches | search page `routes/search.tsx`, `cs.json`, `en-us.json` |
   | 0012 Identify the app on its live connection | `utils/jellyfin-apiclient/compat.ts` |
   | 0013 Drop pages that load after you left them | `viewContainer.js`, `ViewManagerPage.tsx`, `viewManager.js` |

## Changing one of our own files

Edit it in `web/` and commit. Nothing else is needed. To test it, copy it into
an existing `upstream/jellyfin-web/` checkout, or start from a fresh clone and
run `sh scripts/prepare-web.sh`.

A **new** file of our own goes straight into `web/` at the path it should have
inside Jellyfin Web.

## Changing a feature's edits to Jellyfin's files

1. `sh scripts/prepare-web.sh` (fresh clone, or delete `upstream/` first).
2. In `upstream/jellyfin-web/`, edit the Jellyfin file.
3. Fold the edit into that feature's commit, for example for Continue Watching:
   `git commit -a --fixup=":/Add Remove from Continue Watching"` then
   `git rebase -i --autosquash 0a580ce8df89282dfd120b6d5efb8e106da23bd5`.
   A brand-new feature gets its own new commit instead (`git commit -a`).
4. `sh scripts/save-web.sh` writes every commit back into `patches/` and copies
   our own files back into `web/`.
5. `git status` in this repository: only the patches you meant to change should
   differ.

## Moving to a new Jellyfin Web version

Change `base` in both scripts to the new verified commit, run
`prepare-web.sh`, and fix whichever numbered patch stops applying (`git am`
names it). The files in `web/` usually need no change. Regenerate
`package-lock.json` for 0001 with `npm install` rather than hand-merging it. Then
run `save-web.sh` and the full checks in `RELEASING.md`.
