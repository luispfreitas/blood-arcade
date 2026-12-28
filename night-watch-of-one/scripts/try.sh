#!/usr/bin/env bash
# Compares settings of the rules without changing them: each one is built in a copy, and the made-up players play it.
# Usage: scripts/try.sh NIGHTS PLAYERS "NAME=value NAME=value" "NAME=value" ...
# Env:   SHORT=1 prints less, FROM=1000 begins with another night
#        scripts/try.sh 60 careless,novice "" "BLOOD_MAX=2400" "LEECH=180 REACH=20"
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
nights=$1 players=$2
shift 2

copies="$(mktemp -d)"
trap 'rm -rf -- "$copies"' EXIT
n=0
for setting in "$@"; do
  n=$((n + 1))
  copy="$copies/$n"
  mkdir "$copy"
  cp -r game scripts web workspace.blood "$copy"
  IFS=' ' read -ra pairs <<< "$setting"
  for pair in "${pairs[@]}"; do
    file="$(grep -lE "^priv const ${pair%%=*}: " "$copy"/game/*.blood)" || { echo "error: no constant ${pair%%=*}" >&2; exit 1; }
    sed -i -E "s/^(priv const ${pair%%=*}: [^=]+ = ).*/\1${pair#*=}/" "$file"
  done
  { "$copy/scripts/build.sh" > "$copy/log" 2>&1 && THREADS=1 node "$copy/scripts/bots.mjs" "$nights" "$players"; } \
    > "$copy/out" 2> "$copy/err" &
  # Three at a time, one thread each: other work may be going on on this computer.
  if (( n % 3 == 0 )); then wait; fi
done
wait
for i in $(seq "$n"); do
  echo "=== ${!i}"
  if [[ -s "$copies/$i/out" ]]; then cat "$copies/$i/out"; else cat "$copies/$i/log" "$copies/$i/err" >&2; fi
done
