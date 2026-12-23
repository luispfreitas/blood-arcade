# AGENTS.md — Football: Bloody Hell!

Arcade 3v3 football game: **Vampire FC vs Plasma FC** at Arterial Park. A pure, safe
**Blood 0.0.19** core compiles to a zero-import `wasm32-unknown-unknown` cdylib; a thin
vanilla-JS shell renders its 512x288 RGBA framebuffer and plays its synthesized audio.
No external assets, libraries, fonts, images or network at runtime — everything is
procedural in Blood.

## Layout

- `game/` — Blood core: `main.blood` (ABI v1 exports), `sim.blood` (fixed-step 60 Hz
  simulation), `render.blood` (framebuffer), `audio.blood` (32768 Hz stereo synth),
  `types.blood`, `package.blood`, and `game_tests.blood` (75 Blood tests: `test "..." { ... }`,
  run with `blood test`).
- `web/` — static shell: `index.html`, `app.js`, `style.css`, `audio-worklet.js`,
  `audio-fifo.js` (jitter buffer shared by the worklet and the ScriptProcessor fallback),
  `site-adapter.js`, plus the committed build artifact `football-bloody-hell.wasm`.
- `docs/SPEC.md` — game/presentation requirements. `docs/ABI.md` — authoritative wasm ABI v1
  (exports, slice rules, constants, phases, input bits, match flow, state hash). READ IT before
  touching the core or shell. `docs/screenshots/` — browser test captures (`title.png`,
  `playing.png`, `mobile.png`, optional `paused.png` / `mobile-playing.png`).
- `scripts/build.sh` — release wasm build + zero-import/full-export/ABI-version verification.
- `scripts/smoke.mjs` — Node ABI/mechanics smoke test (no npm deps).
- `scripts/browser-test.mjs` — headless Chromium end-to-end test (local static server +
  Playwright; no npm deps).
- `scripts/audio-test.mjs` — Node playback test of `web/audio-fifo.js` under realistic timing
  (no npm deps, no sound).
- `scripts/capture-frames.mjs` — deterministic direct-framebuffer 512x288 PNG captures
  (`docs/screenshots/frame-*.png`) using only the public wasm ABI.
- `workspace.blood` — pins the single-package workspace to toolchain `0.0.19`.

## Toolchain / setup

- Blood **0.0.19** required. `scripts/build.sh` uses, in order: `BLOOD_BIN` if set (must be
  executable and print a version containing `0.0.19`), `blood` on `PATH` if its `--version`
  contains `0.0.19`, otherwise `$HOME/.blood/bin/blood` if valid. It
  errors clearly if none match. `workspace.blood` also pins `toolchain: "0.0.19"`.
- Node >= 20; tests use Node built-ins only (**no npm dependencies**). Playwright is loaded
  from `/usr/lib/node_modules/@playwright/cli/node_modules/playwright` (fallback `playwright`);
  Chromium defaults to `/usr/bin/chromium` (override with `CHROMIUM_PATH`).

## Build & test

Run from the repo root:

```sh
scripts/build.sh                      # blood build --release --emit cdylib --target wasm32-unknown-unknown football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm
blood check && blood lint && blood test
node scripts/smoke.mjs                # ABI, 600 tick loop, determinism, goal reachability, mute, set_muted/set_difficulty, perf, sizes
node scripts/browser-test.mjs         # static server + headless Chromium, console/network checks, screenshots
node scripts/audio-test.mjs           # playback glitches under realistic display/device timing
```

- `scripts/build.sh` prints raw/gzip-9 artifact size, verifies zero imports, all required ABI
  exports (including `fbh_set_muted`, `fbh_set_difficulty`, `fbh_set_reduced_motion`, `fbh_root`) and
  `fbh_abi_version() === 1`. If the build fails on a missing export, fix the core rather than
  relaxing the list.
- `node scripts/smoke.mjs` checks: constants (512x288, 147456 frame words, 2048 i16 audio samples),
  zero imports, all ABI exports, `fbh_abi_version() === 1`, bad frame-length slice returning 0 with
  no writes/state change, 600 scripted ticks (546/547 audio frames every tick, every 60-tick window
  within the run sums to 32768, frame non-zero/non-blank/alpha=0xFF, no memory growth,
  getters/flags, score monotonic, pause toggle), determinism across fresh instances (same seed
  identical; different inputs or reset seed differ), `fbh_start_match` invalid-arg no-ops and
  KICKOFF->PLAY, `fbh_set_difficulty` TITLE-only rule, mute hash-invariance + zero samples with
  unchanged frame counts (twin comparison) + unmute non-silence, reduced-motion twin (same hash and
  audio, still title), scripted goal at 1P Practice, and report-only step timing
  (min/avg/p50/p95/max; never a flaky hard timing fail).
  - Env: `FBH_WASM=/abs/path.wasm` tests another artifact (e.g. a scratch build);
    `FBH_REQUIRE_GOAL=1` makes a not-reached scripted goal a hard failure (otherwise it is a
    loud WARN, and only exits 0 when core Blood tests covering scoring are detected in
    `game/**/*.blood`; add those tests or tune `attackMask()`).
  - Output ends with PASS/FAIL lines, a summary table, and a machine-friendly `FBH_SMOKE ...`
    line for README capture.
- `node scripts/browser-test.mjs` serves `web/` on `127.0.0.1` (ephemeral port, correct MIME
  types), launches headless Chromium (no `--disable-web-security`), asserts `fbhReady`, zero
  console errors/page errors/failed/non-2xx requests, zero external requests (same-origin
  `http://127.0.0.1:*` + optional `data:` favicon only), canvas `#game` 512x288 non-blank with
  >10 colours, debug hook (`window.__fbh.ready`, `abiVersion() === 1`, `frameCount > 0`),
  Numpad5 stays unmapped on TITLE, Enter starts a match, canvas changes, gameplay keys advance
  `frameCount`, pause via P (PAUSED phase 6 + frozen clock), mute via M toggles `flags` bit0,
  and a second coarse-pointer context (390x844, touch) shows `#touch-controls`, taps
  `[data-btn="shoot"]` (starts the match via core confirm) and `[data-btn="up"]`; a third context
  checks that `prefers-reduced-motion` reaches the core on load and live. It saves
  screenshots into `docs/screenshots/` even on failures. On a partial/stub wasm ABI the strict
  real-game transition/mute/Numpad5/touch-start checks are skipped with an explicit note
  (derived from missing wasm exports, not stub quirks). Timing is not asserted (no flaky
  thresholds).
- Scratch files go in `/tmp/opencode/football-dev/` — never commit scratch outputs or temp
  fixtures, and never modify files outside this repo.

## Non-negotiable rules

- **Pure, safe Blood only**: no unsafe, no FFI, no host capabilities, **zero wasm imports**,
  no host clock/random. Deterministic PRNG inside Blood; fixed 60 Hz ticks; `fbh_step` must
  not allocate/grow memory (buffers preallocated via `blood_alloc`, state behind the
  `std.hot` handle; memory may grow only during `blood_alloc`/`fbh_create`).
- **No external assets or runtime network**: no fetched images/fonts/audio/libraries; all
  visuals/audio synthesized in Blood; shell audio comes only from `fbh_step` output.
- **ABI is a contract**: `docs/ABI.md` is authoritative. Keep `fbh_abi_version() === 1`,
  all required exports, phase ids, constants (`KICKOFF_TICKS=75`, `HALF_TICKS=2700`, etc.),
  input bits (reserved bits 20..31 masked off; Numpad5 unmapped), flags bits, slice rules
  (wrong frame length returns 0 writes nothing; audio 546/547 frames every tick, 60 ticks =
  32768), menu/transition behavior, `fbh_set_muted`/`fbh_set_difficulty`/`fbh_set_reduced_motion` rules.
- `fbh_state_hash` is deterministic canonical state (FNV-1a-style word mixing): includes reset
  seed/match serial/RNG/full particle+stain fields/synth state/latches with MUTE bit masked off;
  excludes mute and reduced-motion flags, frame/audio output buffers, handle, shell storage.
  Toggling mute or calling `fbh_set_muted`/`fbh_set_reduced_motion` must never change the hash or
  advance simulation. Unbounded uptime counters use wrapping arithmetic so near-2^32 ticks never
  trap.
- **Reduced motion:** decorations in `render.blood` animate from `s.decor_tick()`, never `s.tick`, so
  they stand still when it is on. Anything driven by another timer must check `s.reduced_motion`.
- Audio cadence: 546/547 frames every tick; any 60 consecutive ticks within a reset epoch sum to
  32,768. `fbh_reset` restarts the cadence at carry 0, so a window straddling reset is exempt.
- **Commit the wasm artifact** (`web/football-bloody-hell.wasm`) whenever the core changes;
  never ignore it. Keep `docs/screenshots/*.png` tracked and lockfiles unignored.
- **No score decrement** within a match, scores increment by 1 per goal, all panels/overlays
  legible, keep 60 Hz step well under 16.6 ms, zero browser console errors.
- `.blood/` is local build cache (gitignored). Do not edit `.git` history or commit unless asked
  (the lead handles commits).
