#!/usr/bin/env bash
# Runs the integration and browser tests in parallel parts. Every part has its own *_test database
# (and its own port), so parts cannot disturb each other. Every test still runs.
#   scripts/test-shards.sh integration [parts]     default 3
#   scripts/test-shards.sh e2e [playwright args]   one part per screen size; needs `npm run build`
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.local ] && { set -a; . ./.env.local; set +a; }
base="${TEST_DATABASE_URL:?TEST_DATABASE_URL is not set}"
case "$base" in *_test) ;; *) echo "TEST_DATABASE_URL must end in _test" >&2; exit 1 ;; esac
kind="${1:?integration or e2e}"; shift
logs="$(mktemp -d)"; pids=(); names=()

shard_db() { # name of the part -> url of its own database, created when missing
  local url="${base%_test}_$1_test" db
  db="${url##*/}"
  [ "$(psql "$base" -Atc "select 1 from pg_database where datname = '$db'")" = 1 ] ||
    psql "$base" -qc "create database \"$db\"" >&2
  echo "$url"
}

if [ "$kind" = integration ]; then
  n="${1:-3}"
  for i in $(seq "$n"); do
    url="$(shard_db "i$i")"
    TEST_DATABASE_URL="$url" npx vitest run --project integration --shard="$i/$n" >"$logs/$i" 2>&1 &
    pids+=($!); names+=("$i")
  done
else
  port=3100
  for p in desktop-1366 desktop-1920 tablet-768 phone-360; do
    url="$(shard_db "${p//-/_}")"
    port=$((port + 1))
    TEST_DATABASE_URL="$url" E2E_PORT="$port" npx playwright test --trace off --project="$p" \
      --output="test-results/$p" "$@" >"$logs/$p" 2>&1 &
    pids+=($!); names+=("$p")
  done
fi

status=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then r=PASS; else r=FAIL; status=1; fi
  echo "== ${names[$i]}: $r"
  if [ "$r" = FAIL ]; then tail -n 80 "$logs/${names[$i]}"; else tail -n 6 "$logs/${names[$i]}"; fi
done
exit $status
