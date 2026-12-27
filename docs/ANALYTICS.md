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
- The "Averages" card (overview, and per viewer) follows the date range:
  - Watch time per day divides by every day in the range that stats cover
    (for "All time", days since the first play); "per day with watching" only
    by days that had a play. "Per person" divides by active viewers.
  - A sitting is one person's plays back to back: the next play starts
    within 30 minutes of the previous one ending. Sitting length is the
    watch time in it; episodes per sitting counts only sittings with episodes.
  - "How far people get" is the average furthest point reached, as a share of
    runtime (plays without a known runtime are left out). Skipping ahead counts.
  - Usual start time is the average start of sittings on a 24-hour circle
    (23:00 and 01:00 give midnight), rounded to 15 minutes.
  - Added to first watched (overview only) counts items added to the library
    after stats began whose first counted play falls in the range.
  - Longest daily streak is the most calendar days in a row with a play
    (overview: anyone, plus the best single person).
- The change against the previous period is shown only once stats cover that
  whole period.
- Resolution goes by width as well as height, so a widescreen 1920x800 film
  counts as 1080p. A transcode counts at the size it was sent in.
- "Never watched" leaves out titles any user has played, started or marked as
  watched in Jellyfin, including before stats began. It is updated daily and
  when the community service starts.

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
