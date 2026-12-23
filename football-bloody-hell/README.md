# Football: Bloody Hell!

> **The beautiful game needs a transfusion.**

A complete, original, browser-playable arcade football game: **Vampire FC** vs **Plasma FC** at
**Arterial Park**, played with a beating Heart for a ball and a Haemoglobin meter that turns into
**BLOODY HELL!** mode. The entire runtime — simulation, software renderer, pixel font, commentary
and audio synthesis — is pure, safe **Blood 0.0.19** compiled to a zero-import
`wasm32-unknown-unknown` module. A thin vanilla-JS shell blits the framebuffer, feeds input and
plays the audio. No images, fonts, samples, libraries or runtime network requests.

**Play now:** serve `web/` with any static server and open it:

```sh
python3 -m http.server 8080 --directory web
# open http://localhost:8080/
```

Press **Enter** on the title screen to kick off.

---

## Controls

| Action | P1 | P2 (local 2P) | Touch |
|---|---|---|---|
| Move | WASD or arrows | Arrow keys (in a 2P match) | D-pad |
| Shoot (hold to charge, release) | Space or J | Numpad 0 or Numpad Enter | SHOOT |
| Pass / switch player | Z or K | Numpad 1 | PASS |
| Slide / bite tackle | X or L | Numpad 2 | TACKLE |
| **BLOODY HELL!** (meter full) | C or Enter | Numpad 3 | RAGE |
| Confirm / start / skip | Enter (or SHOOT on menus) | Numpad 7 | tap SHOOT on menus |
| Pause | P or Esc | — | Pause button |
| Mute | M | — | Mute button |

WASD always belongs to P1. Arrow keys belong to P1 on menus and in 1P matches; during a 2P
match they move P2 (so after a 2P match they go back to P1/menus on the title screen). P1 can
still trigger **BLOODY HELL!** with C or Enter during play.

Title menu: **Up/Down** selects `KICK OFF - 1 PLAYER`, `KICK OFF - 2 PLAYERS` or
`DIFFICULTY: PRACTICE | NORMAL | BRUTAL`; **Enter** (or SHOOT) starts/cycles; **Left/Right**
cycles difficulty on the difficulty row. Pause with P/Esc; resume with P/Esc or Enter. Result
screen: **Enter/SHOOT** = instant rematch, **P/Esc** = title. The touch **pause** button pauses
and resumes; **SHOOT** confirms menus, rematches and skips half-time.

## How to play

- **3v3** including a goalkeeper, two 45-second halves with a half-time breather and sides swapped.
- Tied at full time? **BLOOD MOON — SUDDEN DEATH**: the next golden goal wins. First team to 5
  goals ends it early.
- Hold **shoot** to charge, aim with movement/facing, release to strike. Tap **pass** to find a
  teammate; with no ball it switches to your other outfield player.
- Presses made a touch early still count: release **shoot** or tap **pass** just before the ball
  arrives for a first-time shot or one-touch pass.
- **Keepers come off their line** to take the ball from anyone dribbling close to goal, so shoot
  or pass before you reach them.
- **Tackle** lunges for a slide/bite; win the ball and spray a little cartoon blood.
- Earn **Haemoglobin** for kicks, shots on target, tackles, saves, possession and goals. At a full
  meter press **RAGE** (or Enter) for ~6 seconds of **BLOODY HELL!**: crimson aura, faster legs,
  splattering **Blood Rockets**, an accelerating heartbeat and a very loud commentator.
- **Blood Bags** spawn on the pitch; grab one to top up the meter.
- The Heart ball beats faster as it nears goal. The crowd is hungry. Please clap.

## Features

- Title screen with drippy logo, bats, heartbeat, menu, controls and mute indicator.
- Full match loop: title → kickoff → play → goal celebrations → half-time → full time / Blood
  Moon golden goal → result → instant rematch.
- Deterministic 60 Hz fixed-step simulation with seeded PRNG, local 1P vs CPU AI at three
  difficulties, and local 2P.
- Software RGBA8888 512×288 framebuffer rendered entirely in Blood: pitch, stands, pixel-font
  commentary, eight-way sprites sorted by depth, particles, stains, trails, dithered glows from
  the Heart, goal maws, rage and Blood Moon, screen shake, hit stop and hit flash, overlays.
- Audio synthesized entirely in Blood at 32,768 Hz stereo: an eight-bar tune for harpsichord, bass
  and organ in time with the heartbeat, kick/pass thump,
  whistle, crowd murmur and swells, splatter, goal and power-up stingers, UI blips; AudioWorklet
  playback with a ScriptProcessor fallback.
- Touch overlay for coarse-pointer devices, keyboard controls, mute, pause, CSS scanlines.
- Follows the system "reduce motion" setting, live: no screen shake, flashes, blinking or pulsing.
- Local storage keys `lf_arcade_football_bloody_hell_*` for win streak, best streak, wins, matches,
  last difficulty and mute.

---

## Run, build and test

### Requirements

- A static web server (for playing) and a modern browser.
- Node 20+ for the smoke/browser tests.
- Blood **0.0.19** for rebuilding the wasm (the committed `web/football-bloody-hell.wasm` is
  enough to play; no build step is needed at runtime). The workspace pins
  `toolchain: "0.0.19"` in `workspace.blood`.

### Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

### Rebuild the cartridge

```sh
./scripts/build.sh
```

which runs, from the repo root:

```sh
blood build --release --emit cdylib --target wasm32-unknown-unknown \
  football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm
```

### Blood checks and tests

```sh
export PATH="/path/to/blood-0.0.19/bin:$PATH"   # scripts/build.sh also accepts BLOOD_BIN=/path/to/blood
blood check
blood lint
blood test
```

### Smoke and browser tests

```sh
node scripts/smoke.mjs          # ABI, 600+ ticks, determinism, sizes, timing
node scripts/browser-test.mjs   # headless Chromium: zero errors, rendering, input, screenshots
```

Screenshots from the browser test are written to `docs/screenshots/`. Deterministic
framebuffer captures (title, play, goal, rage, half-time, full-time, Blood Moon) come from:

```sh
node scripts/capture-frames.mjs
```

---

## Measured numbers

All figures below come from the committed artifact and commands in this repo (Blood 0.0.19
`#5e13f0cd`, Node v26.14.0, Chromium 159 headless on Linux x86-64). Re-run the commands to
reproduce them; step timing is hardware-dependent and reported, not asserted.

| measurement | result |
|---|---|
| wasm artifact | `web/football-bloody-hell.wasm` — **139,837 bytes raw**, **53,551 bytes gzip-9** (Node `zlib`; system `gzip -9 -n` reports 53,170 bytes) |
| imports / exports | **0 imports**, 25 wasm exports (20 `fbh_*` + `memory`, `__wasm_call_ctors`, `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`) |
| Blood state size | 5,016-byte flat fixed-size `State` behind a checked `std.hot` handle |
| `fbh_step` time (Node 26, 900 ticks after 180 warm-up, sim+render+audio) | min 0.202–0.205 ms, **avg 0.272–0.279 ms** across runs, p50 0.240–0.244 ms, p95 0.428–0.435 ms, max 0.51–0.58 ms (≈3,600–3,700 fps equivalent; report-only) |
| Browser step time reported by shell (`window.__fbh.stepTimeMs()`) | ~0.40–0.56 ms in headless Chromium |
| startup | module compile ~0.28–0.32 ms, instantiate ~0.05 ms, alloc+create+reset ~0.09–0.16 ms in Node; page ready in headless Chromium within ~0.5 s |
| audio cadence | 546 or 547 stereo frames every tick (32,768 Hz); 35/35 smoke checks including 541 consecutive 60-tick windows all summing to 32,768 frames within a reset epoch; muted ticks are all-zero with unchanged hashes and counts |
| audio signal (smoke run) | nonzero on every scripted tick; peak ~17,400 of 32,767; loud peaks bend smoothly instead of clipping; mute verified byte-zero |
| `blood check` / `blood lint` | ok / **0 findings** |
| `blood test` (dev and `--release`) | **75 passed, 0 failed, 0 skipped** |
| `scripts/smoke.mjs` | **35 passed, 0 failed, 0 warnings, 0 skipped** (zero imports, 600 scripted ticks, 900-tick determinism, scripted Practice goal reached, mute/reduced-motion/setter/pause/slice contracts, memory unchanged across 600 steps) |
| `scripts/browser-test.mjs` | **50 passed, 0 failed, 0 warnings, 0 skipped**; 0 console errors/warnings, 0 page errors, 0 failed/non-2xx requests, 18 total requests all same-origin (0 external) |
| `scripts/audio-test.mjs` | **8 of 8 timing cases pass**: no glitches with ordinary display/device timing, latency about 37–70 ms |
| screenshots | full-page browser captures: `docs/screenshots/title.png`, `playing.png`, `paused.png`, `mobile.png`, `mobile-playing.png` from headless Chromium at 1360×900 and 390×844 touch contexts; direct 512×288 framebuffer captures: `frame-title.png`, `frame-play.png`, `frame-goal.png`, `frame-rage.png`, `frame-result.png`, `frame-halftime.png`, `frame-bloodmoon.png` from `node scripts/capture-frames.mjs` |

The wasm raw size is inside the brief's rough "≤150 KB" aim (about 50 KB over the wire gzipped)
with zero imports; no wasm-opt post-processing is applied, and `blood build --release` output is
committed as-is.

---

## Architecture

```
workspace.blood, game/package.blood     pinned Blood 0.0.19 workspace + caps: [] package
game/*.blood                            pure Blood simulation, AI, renderer, audio, tests
web/football-bloody-hell.wasm           committed zero-import release cdylib
web/index.html, style.css               static shell + responsive arcade cabinet
web/app.js                              loader, fixed-step loop, input, canvas blit, audio, storage
web/audio-worklet.js                    AudioWorklet stereo player
web/audio-fifo.js                       jitter buffer between the game loop and the audio device
web/site-adapter.js                     optional personal-site cartridge registration shim
scripts/build.sh                        exact rebuild command
scripts/smoke.mjs                       Node ABI/determinism/performance smoke
scripts/browser-test.mjs                Playwright headless Chromium acceptance test
scripts/audio-test.mjs                  playback glitch test under realistic timing
scripts/capture-frames.mjs              deterministic 512x288 framebuffer PNG captures
docs/ABI.md                             authoritative wasm ABI, phases, input bits, menu rules
docs/SPEC.md                            build specification
docs/screenshots/                       real browser + framebuffer screenshots
```

### Data flow

1. `app.js` fetches `football-bloody-hell.wasm`, instantiates it with an empty imports object,
   allocates the 512×288 `u32` framebuffer and 2048-sample stereo `i16` audio buffer once with
   `blood_alloc`, and gets an opaque handle from `fbh_create`.
2. Input events update a 32-bit held-button mask. Every fixed tick (1/60 s) the shell calls
   `fbh_set_buttons(handle, mask)` then
   `fbh_step(handle, framePtr, 147456, audioPtr, 2048)`.
3. Blood advances the deterministic simulation, redraws the full RGBA8888 framebuffer and
   synthesizes 546/547 stereo audio frames in place; it returns the audio frame count.
4. The shell copies pixels into an `ImageData` canvas and pushes copied audio chunks to the
   AudioWorklet (or ScriptProcessor fallback), where `audio-fifo.js` keeps a small reserve so
   uneven timing is never heard. Accumulator catch-up is clamped; rendering uses
   `image-rendering: pixelated`.
5. `window.__fbh` exposes read-only debug getters for tests; `document.documentElement.dataset.fbhReady`
   becomes `"true"` after the first rendered frame.

### wasm ABI (v1)

Full contract in [`docs/ABI.md`](docs/ABI.md). Summary:

| export | JS signature | purpose |
|---|---|---|
| `fbh_abi_version` | `() -> u32` | `1` |
| `fbh_create` / `fbh_destroy` | `() -> u64` / `(h: u64) -> u32` | handle lifecycle (`std.hot`) |
| `fbh_reset` | `(h: u64, seed: u32) -> u32` | deterministic reset to title |
| `fbh_set_buttons` | `(h: u64, mask: u32) -> u32` | held input mask |
| `fbh_step` | `(h, framePtr, frameWords, audioPtr, audioSamples) -> u32` | one 1/60 s tick; returns audio frames |
| `fbh_state_hash` | `(h: u64) -> u64` | canonical FNV-1a 64 simulation hash |
| `fbh_start_match` | `(h, mode, difficulty) -> u32` | direct match start for tests/tools |
| `fbh_set_muted` | `(h, muted: u32) -> u32` | sets mute in any phase; returns effective 0/1; no hash change |
| `fbh_set_reduced_motion` | `(h, reduced: u32) -> u32` | stills everything but the match in any phase; returns effective 0/1; picture only |
| `fbh_set_difficulty` | `(h, difficulty: u32) -> u32` | sets difficulty in TITLE (0..2); returns 1 on success, 0 if rejected |
| `fbh_get_phase` | `(h) -> u32` | 0 TITLE, 1 KICKOFF, 2 PLAY, 3 GOAL, 4 HALF_TIME, 5 RESULT, 6 PAUSED, 7 GOLDEN_GOAL |
| `fbh_get_score` | `(h, team) -> u32` | 0 Vampire FC, 1 Plasma FC |
| `fbh_get_mode` / `fbh_get_difficulty` | `(h) -> u32` | 0 1P / 1 2P; 0 Practice, 1 Normal, 2 Brutal |
| `fbh_get_flags` | `(h) -> u32` | bit0 mute, bit1 rage, bit2 golden goal, bit3 paused, bit4 in match, bit5 reduced motion |
| `fbh_get_clock` / `fbh_get_team_blood` / `fbh_get_frame_count` | getters | clock ticks, blood 0..1000, total ticks |

`fbh_root(x: u64) -> u64 { x }` is the cdylib root anchor. The module imports nothing, uses no
FFI, no host calls, no clocks, no randomness outside its own PRNG. `std.hot` handles are checked
opaque 64-bit values (passed as BigInt from JS). Framebuffer and audio are written directly
through slice pointers owned by JS, refreshed after any `memory.grow`; there are no
`fbh_frame_ptr` exports because the buffers live in host-allocated slices instead of inside the
handle.

### Design notes and trade-offs

- **No `frame_ptr`/`audio_ptr`:** the original brief suggested pointer getters; the final ABI
  passes host-allocated slices into `fbh_step` instead. That keeps the core free of raw pointers
  and `unsafe`, makes buffer lengths explicit, and avoids exposing internal `std.hot` state
  layout. JS still allocates once and makes zero allocations per tick.
- **Walls instead of throw-ins:** Arterial Park is an enclosed arcade pitch with solid boards and
  goal mouths, so the ball bounces back into play instead of stopping for out-of-bounds restarts;
  the ball and players are also clamped/reset safely if they ever leave the playable area.
- **Sides swap at half-time**, so Vampire FC attacks left in the second half. Player controls stay
  with the team, not the direction.
- **Half length** is 45 in-game seconds at 60 ticks per second, so two halves are 90 seconds plus
  celebrations/breathers, matching the 1.5–2 minute target.

---

## Site readiness (`window.Arcade.carts`)

This repo is standalone and does **not** modify `luisfreitas-site`. `web/site-adapter.js` is a
small optional shim that registers the cartridge when loaded alongside the site's arcade; it is a
harmless no-op standalone. The intended registry entry follows the existing site cart shape
(`id`, `label`, `meta`, `tagline`, `color`, `bestKey`, `help`, `icon`, `mount(stage)`):

- **id:** `football-bloody-hell`
- **label:** `Football: Bloody Hell!`
- **tagline:** `The beautiful game needs a transfusion.`
- **best key:** `lf_arcade_football_bloody_hell_best_streak`
- **runtime files:** `web/football-bloody-hell.wasm`, `web/app.js`, `web/audio-worklet.js`,
  `web/audio-fifo.js`, `web/style.css`, `web/index.html` (the site can embed `web/index.html` in an iframe or load the
  adapter, depending on how the host stage is structured).

No site files were edited. See `web/site-adapter.js` comments for the exact assumptions made from
the existing `public/shared.js` / `public/app.js` conventions.

---

## Tests and verification coverage

- **Blood unit/integration tests (`game/game_tests.blood`, 75 tests, dev + release):** ABI
  constants, enum numbers and state size; reset/start-match/rematch determinism and seed
  sensitivity; mute hash-invariance and zero audio; 60-tick audio cadence / no clipping; tuning,
  shared beat, smooth loud peaks and spare voices; player and ball bounds under random play plus
  wall bounces; scoring only in live play, both teams scoring, no score decrement; no goals outside
  live phases; half-time swap/auto-resume/skip and 30/31-tick boundary; full-time winner, tie →
  Blood Moon golden goal → winner, goal on the final tick, first-to-5 early finish; blood meter
  sources/caps, rage speed/rockets/360-tick duration, AI rage trigger; tackle
  win/stun/blood/cooldown; pass own-goal safety; formation bounds; a scripted bot full 1P match;
  title menu/difficulty/2P selection and direction conflicts; held-confirm edge latching; pause
  freeze/charge-clear/resume; result rematch/title; ABI slice/mute/difficulty/setter/latch contracts
  through handles; renderer opaque pixels in all phases; allocation-free hot step; hash coverage of
  particle/stain fields; wrap-safe near-max uptime counters; goal net-box clamp through hit-stop;
  backward passes not hijacked by the own-goal guard; routine keeper pickups not counted as saves,
  Blood Rocket stops always counted; sudden-death shake timing; monotonic difficulty scaling
  parameters; switching works from either outfield player; keepers smother close dribblers but never
  their own team or a carrier outside the box; the ball outline stays visible against a Vampire
  shirt; the kickoff banner never covers the ball or a player, and the goal banner leaves the goal
  mouth visible; hit stop freezes clock, rage and players but not the shake; early shots, passes and
  tackles act on time and expire; every facing draws a different sprite and nearer players overlap
  farther ones; lights only brighten the pitch and never overflow, leave players, the Heart and the
  HUD untouched, and flare in the scorers' color; reduced motion holds every screen still, drops the
  shake and flashes, and changes nothing but the picture.
- **`scripts/smoke.mjs`:** independent Node ABI harness. Verified all required exports, zero
  imports, ABI v1, handle lifecycle, slice-length safety (wrong frame length returns 0 and
  writes/advances nothing), 600 scripted ticks with getter/flag/score invariants, 546/547 audio
  frames and 60-tick sums, frame opacity/non-blankness, memory stability, determinism across two
  fresh instances (state hash, frame and audio hash every tick), input and seed sensitivity,
  `fbh_start_match`/`fbh_set_difficulty`/`fbh_set_muted`/`fbh_set_reduced_motion` contracts,
  scripted Practice goal reachability through the public ABI (goal detected, score +1, phase GOAL,
  retained after the celebration), and report-only performance.
- **`scripts/audio-test.mjs`:** plays a pure tone through `web/audio-fifo.js` with simulated display
  jitter, stalls, clock drift and device block sizes, and counts clicks, gaps and dips.
- **`scripts/browser-test.mjs`:** headless Chromium against a real static server. Verified page
  ready state, 512×288 canvas non-blankness and pixel changes, debug hook, Numpad5 unmapped,
  Enter/touch-SHOOT start, KICKOFF→PLAY, keyboard input advancing frames, P pause (phase 6, clock
  frozen while `frameCount` keeps ticking to draw/audio) and resume, M mute toggle/restore,
  AudioWorklet running after a gesture, touch layout visibility/taps, reduced motion on load and
  live, zero console/page errors, zero failed/non-2xx requests, zero external requests, and
  screenshots.
- **Independent adversarial verification (DeepSeek Flash Max agents, scratch only, no repo
  edits):** a design/ABI review before implementation; a technical verifier that ran 239 custom
  ABI checks, 104,000 ABI fuzz ticks (all phases, goals, rematches, pause, mute, rage), 200,000
  internal fuzz ticks, a 100k+ tick reset/cadence audit, and source-vs-artifact hash checks; and
  a gameplay/visual/audio verifier using direct-wasm and browser harnesses (160 ABI checks,
  90 bot + 30 idle matches, 80-match pathology scan, audio statistics/worklet unit sims,
  desktop/mobile/landscape/embed scaling checks, visual screenshot review). Findings that
  survived review were fixed and added as regression tests where practical (stale artifact
  rebuild, hash coverage, uptime wrap, net-box hit-stop clamp, cross-player menu conflicts,
  invalid-handle ordering, mobile touch-panel occlusion and landscape specificity bug, mobile
  embed scrolling, in-canvas control labels, title logo shadow, title CTA contrast, own-goal
  pass-guard hijacking, inflated saves, bats/meter labels, difficulty-curve retune, touch button
  sizing, docs/ABI clarifications).

---

## Honest limitations

- **No human playtest session.** Balance and feel were validated with deterministic bots,
  scripted inputs, fuzzing and headless browser runs, not by a person playing at length. A
  300-match sweep per cell (scratch debug harness, not in this repo) gives these P1 win rates.
  A precise scripted bot that shoots: Practice 84%, Normal 73%, Brutal 33%. The same bot with
  deliberately clumsy inputs: 67%, 19%, 5%. Dribbling to the goal line instead of shooting still
  pays somewhat better (precise 95%, 83%, 40%; clumsy 75%, 31%, 18%). Those are bot results, not
  a promise about human feel. They predate queued presses, which turn some lost presses into passes
  and shots: a bot that already waits until its player can act wins equally often with and without
  the queue and hit stop (4,000 matches per difficulty). Tuning constants live in `game/types.blood` and `game/sim.blood`.
- **Kickoff order:** Vampire FC kicks off the first half and a Blood Moon golden goal; Plasma FC
  kicks off the second half. Bot mirror matches were sensitive to bot policy; no human 2P
  fairness trial was run.
- **2P on touch is not supported:** the touch pad is P1-only and 2P needs a keyboard (Numpad).
  The title menu still allows selecting 2P on a touch-only device (the mode is playable only with
  a keyboard attached). No gamepad input is implemented.
- **Idle 2P:** in a 2P match, both active outfield players are human; if both sit idle the AI
  teammates/keepers do not take over, so a 0–0 can drift into an untimed golden goal. In 1P the
  active player is human and the rest is AI. Golden goal itself has no time cap by design.
- **The current sound has not been judged by ear yet.** The first version was played on real
  speakers and sounded bad, so the player and the synth were rewritten. The new ones are checked by
  measurement (tuning, glitches, levels) and in headless Chromium only, and not on mobile
  Safari/Firefox. Audio is retro chiptune-style synthesized tones/noise, not sampled
  instruments; there is no volume slider beyond mute. Paused play keeps the heartbeat/crowd bed
  (only mute guarantees zero samples), and `fbh_reset` restarts the 60-tick audio cadence.
- **Browser coverage:** automated only in headless Chromium 159 on Linux. The repo browser test
  covers 1360×900 and a 390×844 touch context; additional scratch Playwright checks covered
  844×390, 667×375 and 740×360 touch landscape (touch pad overlays the canvas inside the
  viewport, all controls reachable, legend below the fold) and `?embed=1` portrait/landscape
  touch contexts. Real phones, tablets, Firefox and Safari were not tested.
- **Reduced motion:** follows the system setting only; there is no in-game switch. Splatter particles,
  the ball's trail and the ticker's changing lines stay, and the crimson rage tint still switches on
  and off at once.
- **Pixel scaling:** the shell snaps to exact integer device-pixel texels when close (1024×576
  on 1360×900 and 390×844 @3x). On some widths/DPRs (e.g. 390×844 @2x or 1280×720 @1.25x) it
  fills the width with fractional device-pixel texels and relies on `image-rendering: pixelated`
  (crisp, nearest-neighbour, but texel widths can alternate).
- **Paused frame counter:** `fbh_get_frame_count` counts every `fbh_step` call (ticks continue so
  the overlay/audio can update); gameplay clock, physics, rage and timers are frozen while
  paused.
- **Rendering/text:** no transparent sprites or text (dimming/tints are channel-scaled, glows
  are light added to the pitch), the font is an
  uppercase 5×7 bitmap font, and there is no replay/rewind, online play, leaderboard, Blood Bag
  variety, or multiple stadiums. Only one Blood Bag pickup exists on the pitch at a time.
- **State hash:** word-wise FNV-1a-style 64-bit mixing, not a bytewise canonical FNV-1a digest; it
  excludes the mute and reduced-motion flags, handle and output buffers, and a 60-tick audio window
  that straddles an `fbh_reset` call is not guaranteed to sum to 32,768.
- **Site adapter:** `web/site-adapter.js` is a standalone optional iframe-mount shim shaped from
  reading the site conventions; it was not wired into or tested inside `luisfreitas-site` (no
  site files were modified).

---

## Credits and lineage

- Built in the lineage of **Blood Duo** (a zero-import Blood wasm core behind a thin web shell):
  simulation + generated framebuffer + synthesized audio in linear memory, shell handles browser
  I/O.
- Engine: [Blood](https://github.com/anomalyco/blood) v0.0.19. Pure safe Blood, no external
  libraries, no crypto/TLS, no network, no FFI beyond declaring the module's own `fbh_*` exports.
- All art, characters, names, commentary, music and sound effects are original and procedurally
  generated in Blood. No real clubs, leagues, players, kits, logos, fonts, images or third-party
  code/assets are used.
