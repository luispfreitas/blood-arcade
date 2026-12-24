#!/usr/bin/env bash
# Build the Night Watch of One wasm core with Blood 0.0.19 and check that it imports nothing.
# Usage: scripts/build.sh   (from anywhere)
# Env:   BLOOD_BIN=/path/to/blood (optional; must be 0.0.19)
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

OUT=web/night-watch-of-one.wasm
BLOOD=""
for candidate in "${BLOOD_BIN:-}" "$(command -v blood || true)" "$HOME/.blood/bin/blood"; do
  if [[ -x "$candidate" && "$("$candidate" --version 2>&1 || true)" == *0.0.19* ]]; then BLOOD="$candidate"; break; fi
done
if [[ -z "$BLOOD" ]]; then
  echo "error: Blood 0.0.19 not found. Add it to PATH or set BLOOD_BIN=/path/to/blood." >&2
  exit 1
fi

"$BLOOD" build --release --emit cdylib --target wasm32-unknown-unknown night_watch_of_one.nwo_root -o "$OUT"
node -e '
  const bytes = require("node:fs").readFileSync(process.argv[1]);
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes));
  if (imports.length) { console.error("error: the wasm has imports", imports); process.exit(1); }
  console.log(`${process.argv[1]}: ${bytes.length} bytes, ${require("node:zlib").gzipSync(bytes, { level: 9 }).length} gzipped, 0 imports`);
' "$OUT"
