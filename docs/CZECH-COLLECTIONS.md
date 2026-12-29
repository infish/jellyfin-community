# Czech collections

New films that are originally Czech are put into two collections made by hand in
Jellyfin: fairy tales into **České Pohádky**, all others into **České Filmy**. The
community service checks every ten minutes (`backend/src/czechCollections.js`).

- **Which films are Czech:** the original language, found the same way as for
  [Czech titles](CZECH-TITLES.md). A Czech dub does not count.
- **Which are fairy tales:** the ones with the genre Fantasy. A fairy tale without it
  lands in České Filmy; move it by hand and it stays moved.
- **Nothing is ever taken out**, so films added by hand stay, Czech or not.
- **Only once per film:** one that is removed or moved by hand stays that way. If its
  file is replaced, Jellyfin may see a new film, and it is then sorted again.
- A film already in either collection is left alone. Shows are not added.
- A new film without genres waits a day, in case Jellyfin is still fetching them.

The collections are found by name (capitals don't matter) and are not created. If one
is renamed or deleted, its films wait until there is one with that name again.

It uses the same Jellyfin API key and TMDB token as Czech titles.
`CZECH_COLLECTIONS_ENABLED` (default `true`) turns it off when set to `false`.
