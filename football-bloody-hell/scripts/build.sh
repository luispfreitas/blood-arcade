#!/usr/bin/env bash
# Build the Football: Bloody Hell! wasm core with Blood 0.0.19.
# Usage: scripts/build.sh   (run from anywhere; resolves repo root from this script)
# Env:   BLOOD_BIN=/path/to/blood (optional explicit override; must contain 0.0.19)
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

BLOOD_REQUIRED="0.0.19"
BLOOD_FALLBACK="$HOME/.blood/bin/blood"
OUT_REL="web/football-bloody-hell.wasm"

version_matches() {
  local bin="$1" out
  [[ -x "$bin" ]] || return 1
  out="$("$bin" --version 2>&1 || true)"
  [[ "$out" == *"$BLOOD_REQUIRED"* ]]
}

BLOOD=""
FOUND_NOTE=""

if [[ -n "${BLOOD_BIN:-}" ]]; then
  if version_matches "$BLOOD_BIN"; then
    BLOOD="$BLOOD_BIN"
  else
    {
      echo "error: BLOOD_BIN='$BLOOD_BIN' is not an executable Blood $BLOOD_REQUIRED."
      if [[ -x "$BLOOD_BIN" ]]; then
        echo "  its --version output: $("$BLOOD_BIN" --version 2>&1 || true)"
      else
        echo "  (file missing or not executable)"
      fi
      exit 1
    } >&2
  fi
fi

if [[ -z "$BLOOD" ]]; then
  if PATH_BLOOD="$(command -v blood 2>/dev/null || true)"; then
    if [[ -n "$PATH_BLOOD" ]]; then
      if version_matches "$PATH_BLOOD"; then
        BLOOD="$PATH_BLOOD"
      else
        FOUND_NOTE="blood on PATH at $PATH_BLOOD is: $("$PATH_BLOOD" --version 2>&1 || true)"
      fi
    fi
  fi
fi

if [[ -z "$BLOOD" && -x "$BLOOD_FALLBACK" ]]; then
  if version_matches "$BLOOD_FALLBACK"; then
    BLOOD="$BLOOD_FALLBACK"
  else
    FOUND_NOTE="${FOUND_NOTE:+$FOUND_NOTE; }fallback $BLOOD_FALLBACK is: $("$BLOOD_FALLBACK" --version 2>&1 || true)"
  fi
fi

if [[ -z "$BLOOD" ]]; then
  {
    echo "error: Blood $BLOOD_REQUIRED is required but was not found."
    echo "  - BLOOD_BIN not set"
    echo "  - checked 'blood' on PATH (must print a version containing $BLOOD_REQUIRED)"
    echo "  - checked fallback $BLOOD_FALLBACK"
    if [[ -n "$FOUND_NOTE" ]]; then
      echo "  - details: $FOUND_NOTE"
    fi
    echo "Install Blood $BLOOD_REQUIRED, add it to PATH, or set BLOOD_BIN=/path/to/blood."
  } >&2
  exit 1
fi

echo "Blood:  $BLOOD ($("$BLOOD" --version 2>&1 | head -n 1))"
echo "Root:   $ROOT"

cd "$ROOT"
mkdir -p web

"$BLOOD" build --release --emit cdylib --target wasm32-unknown-unknown football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm

if [[ ! -s "$OUT_REL" ]]; then
  echo "error: build did not produce $OUT_REL" >&2
  exit 1
fi

raw_size="$(wc -c < "$OUT_REL" | tr -d '[:space:]')"

if command -v node >/dev/null 2>&1; then
  gzip_size="$(node -e '
    const fs = require("node:fs");
    const zlib = require("node:zlib");
    const bytes = fs.readFileSync(process.argv[1]);
    process.stdout.write(String(zlib.gzipSync(bytes, { level: 9 }).length));
  ' "$OUT_REL")"
else
  gzip_size="$(gzip -9 -n -c "$OUT_REL" | wc -c | tr -d '[:space:]')"
fi

echo "Artifact: $OUT_REL"
echo "Size raw:    $raw_size bytes"
echo "Size gzip-9: $gzip_size bytes"

if command -v node >/dev/null 2>&1; then
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const required = [
      "memory", "blood_alloc", "blood_free",
      "fbh_abi_version", "fbh_create", "fbh_destroy", "fbh_reset", "fbh_set_buttons", "fbh_step",
      "fbh_state_hash", "fbh_start_match", "fbh_set_muted", "fbh_set_difficulty",
      "fbh_set_reduced_motion", "fbh_set_controls",
      "fbh_get_phase", "fbh_get_score", "fbh_get_mode", "fbh_get_difficulty", "fbh_get_flags",
      "fbh_get_clock", "fbh_get_team_blood", "fbh_get_frame_count", "fbh_root",
    ];
    const bytes = fs.readFileSync(file);
    let mod;
    try {
      mod = new WebAssembly.Module(bytes);
    } catch (err) {
      console.error("error: built artifact is not a valid wasm module: " + err);
      process.exit(1);
    }
    const imports = WebAssembly.Module.imports(mod);
    if (imports.length !== 0) {
      console.error("error: wasm has " + imports.length + " import(s); expected zero:");
      for (const imp of imports) console.error("  - " + imp.module + "." + imp.name + " (" + imp.kind + ")");
      process.exit(1);
    }
    const descs = new Map(WebAssembly.Module.exports(mod).map((e) => [e.name, e.kind]));
    const missing = required.filter((name) => descs.get(name) !== (name === "memory" ? "memory" : "function"));
    if (missing.length) {
      console.error("error: wasm is missing " + missing.length + " required ABI export(s): " + missing.join(", "));
      if (missing.includes("fbh_root")) {
        console.error("note: fbh_root must be exported with @export(\"fbh_root\") on game/main.blood (keep-alive root required by ABI v1)");
      }
      process.exit(1);
    }
    let ex;
    try {
      ex = new WebAssembly.Instance(mod, {}).exports;
      if (typeof ex.__wasm_call_ctors === "function") ex.__wasm_call_ctors();
    } catch (err) {
      console.error("error: wasm failed to instantiate with zero imports: " + err);
      process.exit(1);
    }
    let abi;
    try {
      abi = ex.fbh_abi_version() >>> 0;
    } catch (err) {
      console.error("error: fbh_abi_version() trapped: " + err);
      process.exit(1);
    }
    if (abi !== 1) {
      console.error("error: fbh_abi_version() returned " + abi + ", expected 1");
      process.exit(1);
    }
    console.log("Imports: 0 (verified)");
    console.log("Exports: " + descs.size + " total, all " + required.length + " required ABI exports present");
    console.log("ABI:     fbh_abi_version() === 1");
  ' "$OUT_REL"
else
  echo "Note: node not found; skipped zero-import/ABI export verification" >&2
fi

echo "Build OK: $OUT_REL"
