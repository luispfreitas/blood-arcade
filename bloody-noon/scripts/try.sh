#!/usr/bin/env bash
# Compares settings from game/types.blood without changing it: each one is built in a copy, and the bots play it.
# Usage: scripts/try.sh TOWNS PLAYERS "NAME=value NAME=value" "NAME=value" ...
#        scripts/try.sh 24 careful,hunter "HUNGER=0.85" "HUNGER=0.95 SUN_HOT=5.5"
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
towns=$1 players=$2
shift 2

copies="$(mktemp -d)"
trap 'rm -rf -- "$copies"' EXIT
n=0
for setting in "$@"; do
  n=$((n + 1))
  copy="$copies/$n"
  mkdir "$copy"
  cp -r game scripts web workspace.blood "$copy"
  for pair in $setting; do
    grep -qE "^priv const ${pair%%=*}: " "$copy/game/types.blood" || { echo "error: no constant ${pair%%=*} in game/types.blood" >&2; exit 1; }
    sed -i -E "s/^(priv const ${pair%%=*}: [a-z0-9]+ = ).*/\1${pair#*=}/" "$copy/game/types.blood"
  done
  { "$copy/scripts/build.sh" > "$copy/log" 2>&1 && node "$copy/scripts/bots.mjs" "$towns" "$players"; cat "$copy/log" >&2; } \
    > "$copy/out" 2> "$copy/err" &
  export JOBS="${JOBS:-4}"
done
wait
for i in $(seq "$n"); do
  echo "=== ${!i}"
  cat "$copies/$i/out"
  [[ -s "$copies/$i/out" ]] || cat "$copies/$i/err" >&2
done
