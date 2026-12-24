# AGENTS.md — Football: Bloody Hell!

Arcade 3v3 football game: **Vampire FC vs Plasma FC** at Arterial Park. A pure, safe
**Blood 0.0.19** core compiles to a zero-import `wasm32-unknown-unknown` cdylib; a thin
vanilla-JS shell renders its 512x288 RGBA framebuffer and plays its synthesized audio.
No external assets, libraries, fonts, images or network at runtime — everything is
procedural in Blood.

## Layout

- `game/` — Blood core: `main.blood` (ABI v1 exports), `sim.blood` (fixed-step 60 Hz
  simulation), `render.blood` (framebuffer), `audio.blood` (32768 Hz stereo synth),
  `types.blood`, `package.blood`, and `game_tests.blood` (154 Blood tests: `test "..." { ... }`,
  run with `blood test`).
- `web/` — static shell: `index.html`, `app.js`, `style.css`, `audio-worklet.js`,
  `audio-fifo.js` (jitter buffer shared by the worklet and the ScriptProcessor fallback),
  `frame-pacer.js` (game steps per display frame), `touch-layout.js` (place and size of the picture and
  the touch controls; `style.css` positions them from the values `app.js` sets on `<html>`),
  `gamepad.js` (what the gamepads press, and for which player),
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
- `scripts/pacing-test.mjs` — Node test of `web/frame-pacer.js` across display rates and timers
  (no npm deps).
- `scripts/gamepad-test.mjs` — Node test of `web/gamepad.js` with made-up pads (no npm deps).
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

Run from this folder:

```sh
scripts/build.sh                      # blood build --release --emit cdylib --target wasm32-unknown-unknown football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm
blood check && blood lint && blood test
node scripts/smoke.mjs                # ABI, 600 tick loop, determinism, goal reachability, mute, set_muted/set_difficulty, perf, sizes
node scripts/browser-test.mjs         # static server + headless Chromium, console/network checks, screenshots
node scripts/audio-test.mjs           # playback glitches under realistic display/device timing
node scripts/pacing-test.mjs          # even steps per frame at the right speed, 30 to 240 Hz
node scripts/gamepad-test.mjs         # what made-up pads press, for whom, and when they must not
```

- `scripts/build.sh` prints raw/gzip-9 artifact size, verifies zero imports, all required ABI
  exports (including `fbh_set_muted`, `fbh_set_difficulty`, `fbh_set_reduced_motion`, `fbh_set_controls`, `fbh_root`) and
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
  audio, still title), controls twins (same hash, audio and play, other menu screens), scripted goal at 1P Practice, and report-only step timing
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
  checks that `prefers-reduced-motion` reaches the core on load and live. The `layout.*` checks measure
  the page in play on the `TOUCH_SCREENS` sizes (controls on screen and >= 44 px, nothing over goals or
  meters, picture size, page away) and what brings it back; the `dpad.*` checks steer with real CDP
  touches and read the mask per tick. The `leave.*` checks move the real focus to a second page and hide a real
  tab, most of them on frames the test hands out one by one (`handDrivenFrames`), and listen to what reaches the
  speakers. The `pad.*` checks play with made-up pads (`fakePads` replaces `navigator.getGamepads`) on such frames.
  The `embed.*` checks play in a host page with a stage like the arcade's (`openHostPage`). It
  saves screenshots into `docs/screenshots/` even on failures. On a partial/stub wasm ABI the strict
  real-game transition/mute/Numpad5/touch-start checks are skipped with an explicit note
  (derived from missing wasm exports, not stub quirks). Timing is not asserted (no flaky
  thresholds).
- Scratch files go in a temporary folder outside the repository. Never commit them or temp fixtures, and never
  modify files outside this folder for the sake of this game.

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
  32768), menu/transition behavior, `fbh_set_muted`/`fbh_set_difficulty`/`fbh_set_reduced_motion`/`fbh_set_controls` rules.
- `fbh_state_hash` is deterministic canonical state (FNV-1a-style word mixing): includes reset
  seed/match serial/RNG/full particle+stain fields/synth state/latches with MUTE bit masked off;
  excludes mute and reduced-motion flags, controls, frame/audio output buffers, handle, shell storage.
  Toggling mute or calling `fbh_set_muted`/`fbh_set_reduced_motion`/`fbh_set_controls` must never change the hash or
  advance simulation. Unbounded uptime counters use wrapping arithmetic so near-2^32 ticks never
  trap.
- **Reduced motion:** decorations in `render.blood` animate from `s.decor_tick()`, never `s.tick`, so
  they stand still when it is on. Anything driven by another timer must check `s.reduced_motion`
  (the hop in a goal celebration does). Players may still run then: the simulation never reads the flag.
- **Sound never affects play:** effects must not draw on `s.rng`. A state field that only sound uses still
  goes into the state hash (`ball.boards_quiet`, for example).
- **No steady background noise:** the crowd is silent between swells (a player found its old murmur growled).
- **A full meter calls once:** `ready_call` speaks to people only, once per filling, and waits until no fanfare,
  whistle, roar or shot covers it. Its mark is drawn on the grass, under players and goals, with a gap round the Heart.
- **The last ten seconds** come from `last_seconds` for both the picture and the sound. Every sound in them is short
  and on the music's own steps, so changing the tempo keeps them in time.
- **Seeing the Heart comes first:** `draw_match_screen` draws it after the players, splatter and rage tint. Keep
  its bone rim at 4.5:1 or better against the turf (a test checks both ends, the middle and the moon).
- **New player poses** go in `draw_pose` and draw through its `Pen`; Vampire FC's rim and the white hit flash
  then come for free. Use `Pen.streak` for speed lines, which get no rim.
- **Human help stays human:** aim help belongs in `human_shot`, never in `do_shoot`, which CPU players and a
  human's CPU-run teammate share. CPU slides must wind up first (`Player.windup`); human slides start at once.
- **A dive stops what it covers:** in 1P the human's keeper stops a hard shot anywhere its drawn dive reaches
  (`dive_onto_ball`); the CPU's keeper and both keepers in 2P only have `KEEPER_REACH`. The picture and the
  simulation share the `DIVE_*` constants, and a test checks that the gloves end at `DIVE_REACH`.
- **The teammate is not the CPU opponent:** a human's CPU-run outfielder defends and runs through the `mate_*`
  functions; `ai_support` and `ai_is_chaser` are the CPU side's. People act before CPU-run players
  in `play_step`; otherwise player 2's teammate gets an edge in 2P. After tuning either, check 1P win rates on all
  three difficulties and that 2P stays even.
- **Touch:** the d-pad is one control: its arrows are pictures, and the angle from its centre picks
  one of eight directions. Controls never cover a goal or a meter in play, and START shows only where it
  does something. The desktop page (no pad) must not change when the touch layout does.
- **Leaving pauses:** `leave`, `comeBack` and `withPauseDue` in `app.js` decide per tick, from the phase the core is in.
  Never send PAUSE from an event handler: it resumes a paused match and leaves the result screen. React to losing the
  focus, not to being without it. Silence while away is `AudioFifo.quiet`, never the mute setting.
- **Gamepads:** `gamepad.js` decides everything about pads and knows nothing of the page; `app.js` reads them once per
  frame and asks for the bits once per tick. A button whose meaning changes with the phase must be let go first, or the
  press that starts a match also passes. Browsers report pads to pages without the focus, so `readPads` has to check.
  Losing a pad pauses through `withPauseDue`, like leaving. Without a pad the page must not look for one every frame,
  and must look the same as before there were pads.
- **Screens name what is in hand:** a text in `render.blood` that names a button gets a version for each of `Hands`, and
  tests check that it fits and names nothing else. `^ > _ <` in a text draw a gamepad's button by position. Only
  `syncControls` in `app.js` tells the core what is in hand.
- **In the arcade** (`EMBED` in `app.js`, and `site-adapter.js`): the sound setting is the arcade's `lf_arcade_mute`, and
  Escape on the title and the pause screen leaves instead of doing nothing or resuming. The page of its own keeps its own
  setting, and Escape there only pauses and resumes. An arcade page takes a copy of `web/`: see the root `README.md`.
- **Frame pacing:** steps per display frame come only from `web/frame-pacer.js`. It may run the game at
  most 0.2% off real time, because `audio-fifo.js` has to follow; run both timing tests after a change.
- Audio cadence: 546/547 frames every tick; any 60 consecutive ticks within a reset epoch sum to
  32,768. `fbh_reset` restarts the cadence at carry 0, so a window straddling reset is exempt.
- **Commit the wasm artifact** (`web/football-bloody-hell.wasm`) whenever the core changes;
  never ignore it. Keep `docs/screenshots/*.png` tracked and lockfiles unignored.
- **No score decrement** within a match, scores increment by 1 per goal, all panels/overlays
  legible, keep 60 Hz step well under 16.6 ms, zero browser console errors.
- `.blood/` is local build cache (gitignored). Do not edit `.git` history or commit unless asked
  (the lead handles commits).
