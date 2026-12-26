# Czech titles

Films and shows that are originally Czech get their Czech name, description and
pictures. Everything else keeps the language of its library.

Jellyfin has one language per library, or one chosen by hand per title. Every ten
minutes the community service (`backend/src/czechTitles.js`) looks for new Czech
titles, sets their language to Czech and asks Jellyfin to fetch them again.

- **How it knows a title is Czech:** the original language saved in Jellyfin. Older
  titles don't have one, so TMDB is asked, for at most 50 titles per check.
- **Left alone:** locked titles, and titles that already have a language chosen.
- **Only once per title:** one that is switched back by hand stays that way.
- **Genres stay as they are**, by locking that one field. Otherwise the genre lists
  would show both "Comedy" and "Komedie".
- Pictures picked by hand on a title that is not locked are replaced by the refresh.
  Lock the title to keep them.

It uses the Jellyfin API key and TMDB token already saved for the request board
(see [REQUEST-BOARD.md](REQUEST-BOARD.md)). Without the key it does nothing.
`CZECH_TITLES_ENABLED` (default `true`) turns it off when set to `false`.
