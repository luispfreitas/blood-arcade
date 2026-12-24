#!/usr/bin/env bash
# Compares settings from game/types.blood without changing it: each one is built in a copy, and the pilots fly it.
# Usage: scripts/try.sh VALLEYS PLAYERS "NAME=value NAME=value" "NAME=value" ...
#        scripts/try.sh 12 2,4 "BUCKET=420" "BUCKET=520 CATCH_ONE_IN=32"
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
valleys=$1 players=$2
shift 2

copy="$(mktemp -d)"
trap 'rm -rf -- "$copy"' EXIT
cp -r scripts web workspace.blood game "$copy"
for setting in "$@"; do
  cp game/types.blood "$copy/game/types.blood"
  for pair in $setting; do
    [[ "$pair" == *=* ]] || continue
    grep -qE "^priv const ${pair%%=*}: " "$copy/game/types.blood" || { echo "error: no constant ${pair%%=*} in game/types.blood" >&2; exit 1; }
    sed -i -E "s/^(priv const ${pair%%=*}: [a-z0-9]+ = ).*/\1${pair#*=}/" "$copy/game/types.blood"
  done
  echo "=== $setting"
  "$copy/scripts/build.sh" > "$copy/log" 2>&1 || { cat "$copy/log" >&2; exit 1; }
  node "$copy/scripts/bots.mjs" "$valleys" "$players" | tail -n +2
done
