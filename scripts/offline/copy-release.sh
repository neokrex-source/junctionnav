#!/usr/bin/env bash
# Copies a region's offline maps from the repository they were published on before (FROM) to the
# site repository, when it does not have them yet: the files of the current version, the build
# key, and the catalog entry with its addresses pointing at the new release. Used once, when the
# maps move to a new repository; afterwards the release is here and this does nothing. If FROM has
# no such release (or cannot be read), nothing is copied and the region is built as usual.
# Needs GH_TOKEN (FROM public, or readable with it).
# Usage: scripts/offline/copy-release.sh <region id> <from owner/name>
set -euo pipefail
ID=$1
FROM=$2
REPO=${SITE_REPO:-$GITHUB_REPOSITORY}
TAG="maps-$ID"
if [ -z "$FROM" ] || [ "${FROM,,}" = "${REPO,,}" ]; then exit 0; fi
if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  echo "$TAG is here already"
  exit 0
fi
if ! gh release view "$TAG" -R "$FROM" >/dev/null 2>&1; then
  echo "$TAG is not on $FROM: it will be built"
  exit 0
fi

DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
gh release download "$TAG" -R "$FROM" -p entry.json -p build-key.txt -D "$DIR"
# The files of the version the entry lists (the release also keeps the one before it).
OLD="https://github.com/${FROM}/releases/download/${TAG}/"
NEW="https://github.com/${REPO}/releases/download/${TAG}/"
node -e '
const e = require(process.argv[1]);
for (const f of e.manifest.files) for (const p of f.parts) {
  if (!p.path.startsWith(process.argv[2])) throw new Error("not on the old release: " + p.path);
  console.log(p.path.slice(process.argv[2].length));
}' "$DIR/entry.json" "$OLD" > "$DIR/files.txt"
echo "copying $(wc -l < "$DIR/files.txt") files of $TAG from $FROM"
while read -r name; do
  for i in 1 2 3; do gh release download "$TAG" -R "$FROM" -p "$name" -D "$DIR" --clobber && break; sleep 10; done
  [ -f "$DIR/$name" ] || { echo "::error::could not download $name from $FROM"; exit 1; }
done < "$DIR/files.txt"
sed -i "s#${OLD}#${NEW}#g" "$DIR/entry.json"
if grep -q "github.com/${FROM}/" "$DIR/entry.json"; then echo "::error::the entry still points at $FROM"; exit 1; fi

TITLE=$(gh release view "$TAG" -R "$FROM" --json name -q .name)
gh release view "$TAG" -R "$FROM" --json body -q .body > "$DIR/notes.md"
gh release create "$TAG" -R "$REPO" --title "$TITLE" --notes-file "$DIR/notes.md" --prerelease --latest=false
# The pack's files first, a few at a time (a failed one is tried again), then the entry and key.
xargs -P 4 -I{} sh -c 'for i in 1 2 3; do gh release upload "$0" "$1/{}" -R "$2" --clobber && exit 0; sleep 10; done; exit 1' "$TAG" "$DIR" "$REPO" < "$DIR/files.txt"
gh release upload "$TAG" "$DIR/entry.json" "$DIR/build-key.txt" -R "$REPO" --clobber
echo "copied $TAG from $FROM ($(du -sh "$DIR" | cut -f1))"
