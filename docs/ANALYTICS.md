# Playback analytics

An admin-only page at `/web/#/analytics` shows watch time, top titles and
per-user history. Non-administrators get 403 and no nav link.

## What is counted

The community service polls Jellyfin `/Sessions` every 10 seconds and records
video playback (movies, episodes, videos, music videos). Music and other media
are ignored.

- A play counts once it has 2 minutes of watched time.
- A play is finished when it reached 90% of the runtime.
- Paused time is not counted. Each poll adds at most 30 seconds, so gaps
  (restarts, network drops) do not inflate totals.
- Days are bucketed in the container's `TZ`.
- The "When people watch" heat map spreads each play's watch time over the
  3-hour slots it covered, assuming one sitting from when it started.

## Setup

Collection uses the Jellyfin library API key the Requests page already uses
(Requests → Automatic library checks), or `JELLYFIN_LIBRARY_API_KEY`. Without
it the Analytics page shows a setup message and nothing is collected.

`STATS_ENABLED` (default `true`) turns the feature off when set to `false`:
the routes return 503 and the collector does not start.

## Data

Stored in the same SQLite file as the rest of the community data and kept
indefinitely. History starts when the feature is first deployed. Data from the
old Playback Reporting plugin is not imported; once the numbers look right the
plugin can be uninstalled.
