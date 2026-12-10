#!/bin/sh
# Fetch the pinned Jellyfin Web source and add our changes on top:
#   1. copy our own files from web/ (one commit), then
#   2. apply the small per-feature edits to Jellyfin's files from patches/, in order.
# See docs/WEB-CHANGES.md for how to change a feature.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
base=0a580ce8df89282dfd120b6d5efb8e106da23bd5
target="$root/upstream/jellyfin-web"
if [ -e "$target" ]; then
    echo "Refusing to overwrite existing upstream checkout: $target" >&2
    echo "Use a fresh clone of this deployment repository to prepare release source." >&2
    exit 1
fi
mkdir -p "$root/upstream"
git init "$target"
git -C "$target" remote add origin https://github.com/jellyfin/jellyfin-web.git
git -C "$target" fetch --depth=1 origin "$base"
git -C "$target" checkout --detach FETCH_HEAD
test "$(git -C "$target" rev-parse HEAD)" = "$base"
gitc() {
    git -C "$target" -c user.name='Jellyfin Household Maintainer' -c user.email='maintainer@localhost' "$@"
}
# Our own files must not replace any of Jellyfin's files.
(cd "$root/web" && find . -type f) | while read -r f; do
    if [ -e "$target/$f" ]; then
        echo "web/$f would overwrite a Jellyfin file; change it with a patch instead." >&2
        exit 1
    fi
done
cp -R "$root/web/." "$target/"
gitc add -A
gitc commit -q -m 'Add community files from web/'
gitc am "$root"/patches/*.patch
