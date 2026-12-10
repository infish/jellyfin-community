#!/bin/sh
# Save changes made in upstream/jellyfin-web back into this repository:
#   - our own files (those that exist in web/) are copied back to web/
#   - each commit after "Add community files from web/" becomes one file in patches/
# Commit edits to Jellyfin's files into the matching feature commit first
# (see docs/WEB-CHANGES.md). New files of our own: create them in web/ directly.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
base=0a580ce8df89282dfd120b6d5efb8e106da23bd5
target="$root/upstream/jellyfin-web"
own=$(git -C "$target" rev-list --reverse "$base..HEAD" | head -n 1)
test "$(git -C "$target" log -1 --format=%s "$own")" = 'Add community files from web/' || {
    echo 'The first commit after the pinned base must be "Add community files from web/".' >&2
    exit 1
}
(cd "$root/web" && find . -type f) | while read -r f; do
    cp "$target/$f" "$root/web/$f"
done
list="$root/upstream/.own-files"
(cd "$root/web" && find . -type f | sed 's#^\./##') > "$list"
if git -C "$target" diff --name-only "$own" HEAD | grep -Fxq -f "$list"; then
    echo 'A patch commit changes one of our own files; move that change into web/ instead.' >&2
    exit 1
fi
rm -f "$root"/patches/*.patch
git -C "$target" format-patch -q -N --full-index --no-signature -o "$root/patches" "$own..HEAD"
for f in "$root"/patches/*.patch; do
    sed -i.bak '1{/^From [0-9a-f]\{40\} /d;}; /^Date: /d' "$f" && rm -f "$f.bak"
done
echo "Saved. Review with: git status && git diff"
