#!/usr/bin/env bash
# Runs the browser checks (scripts/dev/*-check.cjs): builds the app the ways they need, serves each
# build on its port, and runs the checks given, or all of them. Writes one line per check to
# $OUT/summary.tsv (name, pass/FAIL, ok lines, FAIL lines, exit code, seconds), and its output and
# pictures to $OUT/<check>/. Exits non-zero if any check failed.
#
#   bash scripts/dev/run-checks.sh                 # every check
#   bash scripts/dev/run-checks.sh alert tomtom    # some
#
# Needs `npm ci` done, Playwright with Chromium (NODE_PATH pointing at it, as in validate.yml), and
# ffmpeg for the drive camera check's test videos.
set -u
cd "$(dirname "$0")/../.."
OUT=${OUT:-check-results}
mkdir -p "$OUT"

# The build (port) each check runs against.
port_of() {
  case "$1" in
    pins | places | tomtom | traffic) echo 4180 ;; # places and traffic news from test addresses
    myplaces) echo 4181 ;;                         # accounts (a stand-in Supabase) and Google links
    *) echo 4184 ;;                                # no sign-in needed
  esac
}

serve() { # port outDir [VAR=value ...]
  local port=$1 dir=$2
  shift 2
  if [ ! -f "$dir/index.html" ]; then
    env "$@" npx vite build --outDir "$dir" --logLevel warn >"$OUT/build-$port.log" 2>&1 || {
      echo "build for port $port failed:"
      tail -20 "$OUT/build-$port.log"
      return 1
    }
  fi
  (npx vite preview --outDir "$dir" --port "$port" --strictPort >"$OUT/preview-$port.log" 2>&1 &)
  for _ in $(seq 1 60); do
    curl -sf "http://localhost:$port/" >/dev/null && return 0
    sleep 1
  done
  echo "preview on port $port did not start"
  return 1
}

if [ $# -gt 0 ]; then
  checks=("$@")
else
  mapfile -t checks < <(ls scripts/dev/*-check.cjs | sed 's#.*/##; s#-check\.cjs$##')
fi
needs() { for c in "${checks[@]}"; do [ "$(port_of "$c")" = "$1" ] && return 0; done; return 1; }
wants() { for c in "${checks[@]}"; do [ "$c" = "$1" ] && return 0; done; return 1; }

# What some checks need besides the app.
DATA="$OUT/_data"
mkdir -p "$DATA"
if { wants align || wants tomtom-map; } && [ ! -f "$DATA/route-align/routes.json" ]; then
  # Routes drawn apart from the roads, and the real road tiles: the route-align report.
  mkdir -p "$DATA/route-align"
  git fetch -q --depth 1 origin route-align && git archive FETCH_HEAD routes.json tiles | tar -x -C "$DATA/route-align" ||
    echo "could not get the route-align report (branch route-align)"
fi
if wants drivecam && [ ! -f "$DATA/drivecam/seg-002.jpg" ]; then
  # Two 6-second parts of a recording, and a still of each (any picture will do).
  mkdir -p "$DATA/drivecam"
  for n in 1 2; do
    ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=360x640:rate=30" -t 6 -c:v libvpx -b:v 400k -pix_fmt yuv420p "$DATA/drivecam/seg-00$n.webm" &&
      ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=360x640" -frames:v 1 "$DATA/drivecam/seg-00$n.jpg" ||
      echo "could not make the drive camera media (needs ffmpeg)"
  done
fi
# The arguments each check takes after the address (most: the folder for its pictures).
args_of() {
  case "$1" in
    align | tomtom-map) echo "$DATA/route-align $OUT/$1" ;;
    drivecam) echo "$OUT/$1 $DATA/drivecam" ;;
    *) echo "$OUT/$1" ;;
  esac
}

fail=0
if needs 4184; then serve 4184 dist-check VITE_AUTH_REQUIRED=false || fail=1; fi
if needs 4180; then serve 4180 dist-check-traffic VITE_AUTH_REQUIRED=false VITE_PLACES_URL=https://places.test/places/ VITE_TRAFFIC_NEWS_URL=https://news.test/news.json || fail=1; fi
if needs 4181; then serve 4181 dist-check-mp VITE_SUPABASE_URL=https://sb.test VITE_SUPABASE_ANON_KEY=anon VITE_GOOGLE_MAPS_KEY=gk-test || fail=1; fi

for c in "${checks[@]}"; do
  f="scripts/dev/$c-check.cjs"
  if [ ! -f "$f" ]; then
    echo "no such check: $c"
    printf '%s\tFAIL\t0\t1\t127\t0\n' "$c" >>"$OUT/summary.tsv"
    fail=1
    continue
  fi
  mkdir -p "$OUT/$c"
  start=$(date +%s)
  # shellcheck disable=SC2046
  timeout 900 node "$f" "http://localhost:$(port_of "$c")/" $(args_of "$c") >"$OUT/$c/output.txt" 2>&1
  code=$?
  secs=$(($(date +%s) - start))
  fails=$(grep -cE '^ *FAIL' "$OUT/$c/output.txt")
  oks=$(grep -cE '^ *(PASS|ok )' "$OUT/$c/output.txt")
  status=pass
  if [ "$code" -ne 0 ] || [ "$fails" -gt 0 ]; then
    status=FAIL
    fail=1
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$c" "$status" "$oks" "$fails" "$code" "$secs" >>"$OUT/summary.tsv"
  echo "$status $c ($oks ok, $fails failed, exit $code, ${secs}s)"
  if [ "$status" = FAIL ]; then
    grep -E '^ *FAIL' "$OUT/$c/output.txt" | head -20
    [ "$fails" -gt 0 ] || tail -15 "$OUT/$c/output.txt"
  fi
done
exit $fail
