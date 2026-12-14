# Remove from Next Up

Jellyfin has no way to hide a show from Next Up. A show someone stopped
watching can sit there for up to a year (the "Max days in Next Up" setting).

## How it works

- The ⋯ menu on an episode card in a Next Up row (home page, the Shows page's
  Next Up tab, and the full Next Up list) has **Remove from Next Up**.
- The web app tells the community service: hide this show, which was suggesting
  this episode (`POST /api/community/next-up/hidden`). Only that person's list
  changes. Jellyfin's watch history is not touched.
- The gateway (`deploy/Caddyfile`) sends every `/Shows/NextUp` request through
  the community service (`backend/src/nextUp.js`). It asks Jellyfin as usual,
  then leaves out hidden shows. It asks for a few extra so the row stays full.
- A show stays hidden only while Next Up keeps suggesting the same episode.
  When the person watches more of it, Next Up moves on, the show comes back,
  and the hide is forgotten.

## Safety

- If the community service is down, Caddy sends Next Up straight to Jellyfin.
- If the service can't work out who is asking, or can't read Jellyfin's
  answer, it passes Jellyfin's answer on unchanged.
- Apps that talk to Jellyfin through the gateway also get the filtered list,
  but only the web app has the menu option.
