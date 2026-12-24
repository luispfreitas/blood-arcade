#!/usr/bin/env bash
# Compares settings from game/types.blood without changing it: each one is built in a copy, and the bots play it.
# Usage: scripts/try.sh MATCHES PAIRS "NAME=value NAME=value" "NAME=value" ...
#        scripts/try.sh 40 easy:easy,normal:normal "BLAST_HURT=21.0" "BLAST_HURT=17.0 RELOAD=40"
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
matches=$1 pairs=$2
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
  "$copy/scripts/build.sh" > "$copy/log" 2>&1 || { cat "$copy/log" >&2; exit 1; }
  echo "=== $setting"
  node "$copy/scripts/bots.mjs" "$matches" "$pairs"
done
