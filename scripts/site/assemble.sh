#!/usr/bin/env bash
# Puts together the public site repository's main branch from this source: its front page, the
# workflows that run there, where Actions minutes are free (the data jobs: traffic news, places and
# offline maps, which run here too until SITE_REPO is set; and its own Pages deploy,
# scripts/site/workflows) and what they run (the data builders and the few source files they share
# with the app). Nothing else of the app's source goes there.
#
#   scripts/site/assemble.sh <folder>
#
# SITE_REPO  owner/name of the public repository, for the addresses on its front page
set -euo pipefail
OUT=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
SITE_REPO=${SITE_REPO:-neokrex-source/junctionnav-site}
OWNER=${SITE_REPO%%/*}
NAME=${SITE_REPO##*/}

rm -rf "$OUT"
mkdir -p "$OUT/.github/workflows"
cp "$ROOT"/.github/workflows/{traffic-news,places,offline-pack}.yml "$ROOT"/scripts/site/workflows/*.yml "$OUT/.github/workflows/"
for p in \
  scripts/site/publish.sh \
  scripts/traffic \
  scripts/places \
  scripts/offline \
  src/traffic/roads.ts \
  src/places/format.ts \
  src/offline/graphLayout.ts \
  src/offline/terrainLayout.ts; do
  mkdir -p "$OUT/$(dirname "$p")"
  cp -Rp "$ROOT/$p" "$OUT/$p"
done
# The builders are ES modules with no dependencies beyond Node itself.
printf '{\n  "name": "%s",\n  "private": true,\n  "type": "module"\n}\n' "$NAME" > "$OUT/package.json"
sed -e "s#{{SITE_REPO}}#${SITE_REPO}#g" -e "s#{{SITE_URL}}#https://${OWNER,,}.github.io/${NAME}/#g" \
  "$ROOT/scripts/site/public/README.md" > "$OUT/README.md"
echo "Put together $(find "$OUT" -type f | wc -l) files for ${SITE_REPO} (main)"
