#!/usr/bin/env bash
# Whether a workflow's checks have anything to check: writes run=true or run=false to $GITHUB_OUTPUT.
#
#   bash scripts/ci/changed.sh '<extended regex of the paths that matter>'
#
# main requires the Validate and Android checks, and a skipped job counts as passed. So a push that
# changes none of those paths (only docs, say) skips the checks and can still merge; anything else runs them.
# - Anything but a push (run by hand, on a schedule): run.
# - A push to main: the files that push changed, or with SINCE=<tag>, every file changed since the
#   commit that tag marks (the Android workflow's last published build), so a run cancelled or
#   skipped in between cannot lose a change.
# - A push to a work branch: every file the branch changes from main, so a last commit that only
#   touches docs cannot carry code the checks have not passed.
# Whenever it cannot tell, it says run.
set -euo pipefail
pattern="$1"
remote="${REMOTE:-origin}"
zero=0000000000000000000000000000000000000000

say() {
  [ -n "${GITHUB_OUTPUT:-}" ] && echo "run=$1" >> "$GITHUB_OUTPUT"
  echo "run=$1: $2"
  exit 0
}

[ "${GITHUB_EVENT_NAME:-push}" = push ] || say true "started by ${GITHUB_EVENT_NAME}"

if [ "${GITHUB_REF:-}" = refs/heads/main ]; then
  base=""
  if [ -n "${SINCE:-}" ]; then
    git rev-parse -q --verify "refs/tags/$SINCE^{commit}" >/dev/null \
      || git fetch -q --no-tags --filter=blob:none --depth=1 "$remote" "+refs/tags/$SINCE:refs/tags/$SINCE" 2>/dev/null \
      || true
    base=$(git rev-parse -q --verify "refs/tags/$SINCE^{commit}" || true)
    [ -n "$base" ] || echo "no tag $SINCE: comparing with the push before"
  fi
  [ -n "$base" ] || base="${BEFORE:-}"
  { [ -n "$base" ] && [ "$base" != "$zero" ]; } || say true "no earlier commit of main to compare with"
  git cat-file -e "$base^{commit}" 2>/dev/null \
    || git fetch -q --no-tags --filter=blob:none --depth=1 "$remote" "$base" 2>/dev/null \
    || say true "could not fetch ${base::7}"
else
  git fetch -q --no-tags --filter=blob:none --unshallow "$remote" main 2>/dev/null \
    || git fetch -q --no-tags --filter=blob:none "$remote" main 2>/dev/null \
    || say true "could not fetch main"
  base=$(git merge-base FETCH_HEAD HEAD 2>/dev/null) || say true "no common commit with main"
fi

files=$(git diff --name-only "$base" HEAD) || say true "could not compare with ${base::7}"
[ -n "$files" ] || say false "no files changed since ${base::7}"
if printf '%s\n' "$files" | grep -qE "$pattern"; then
  say true "checked files changed since ${base::7}: $(printf '%s\n' "$files" | grep -E "$pattern" | head -5 | tr '\n' ' ')"
fi
say false "only other files changed since ${base::7}: $(printf '%s\n' "$files" | head -8 | tr '\n' ' ')"
