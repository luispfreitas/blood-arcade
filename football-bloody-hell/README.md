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

Press **Enter** on the title screen to kick off, or a button on a gamepad.

---

## Controls

| Action | P1 | P2 (local 2P) | Touch | Gamepad |
|---|---|---|---|---|
| Move | WASD or arrows | Arrow keys (in a 2P match) | D-pad, eight ways: slide the thumb between directions | Left stick or d-pad |
| Shoot (hold to charge, release) | Space or J | Numpad 0 or Numpad Enter | SHOOT | Right: B / Circle |
| Pass / switch player | Z or K | Numpad 1 | PASS | Bottom: A / Cross |
| Slide / bite tackle | X or L | Numpad 2 | TACKLE | Left: X / Square |
| **BLOODY HELL!** (meter full) | C or Enter | Numpad 3 | RAGE | Top: Y / Triangle |
| Confirm / start / skip | Enter (or SHOOT on menus) | Numpad 7 | START or SHOOT on menus | Bottom, or Start / Options |
| Pause | P or Esc | — | Pause button | Start / Options |
| Mute | M | — | Mute button | — |

WASD always belongs to P1. Arrow keys belong to P1 on menus and in 1P matches; during a 2P
match they move P2 (so after a 2P match they go back to P1/menus on the title screen). P1 can
still trigger **BLOODY HELL!** with C or Enter during play.

Title menu: **Up/Down** selects `KICK OFF - 1 PLAYER`, `KICK OFF - 2 PLAYERS` or
`DIFFICULTY: PRACTICE | NORMAL | BRUTAL`; **Enter** (or SHOOT) starts/cycles; **Left/Right**
cycles difficulty on the difficulty row. Pause with P/Esc; resume with P/Esc or Enter. Result
screen: **Enter/SHOOT** = instant rematch, **P/Esc** = title. The touch **pause** button pauses
and resumes; **START** and **SHOOT** confirm menus, rematch and skip half-time. START is only there
when it does something: on the title, at half-time, on the result screen and while paused.

If you switch to another window or tab during a match, it pauses by itself. After a goal or at half-time it
pauses at the next kick-off, unless you are back by then. It stays paused until you resume it, and the game
makes no sound while you are away.

During a match played by touch, the game fills the screen and the rest of the page is out of the
way. It comes back at full time, or as soon as P1 uses a key, the mouse or a gamepad. **TOUCH PAD** under the
game shows the pad always (ON), never (OFF) or on touch devices and narrow windows (AUTO).

### Gamepads

Plug in a pad or pair it, before or after opening the page, and press a button. The keyboard keeps working next to it.

- The buttons go by position, so on a pad with other letters it is still the bottom one that passes.
- **One player:** every pad plays Vampire FC.
- **Two players, two pads:** one each. The pad that was used first is P1.
- **Two players, one pad:** the pad is P2 and P1 has the keyboard, so nobody needs the numeric keypad.
- On the result screen the bottom button is a rematch and the right one goes back to the title. Like every other control
  there, they wait for most of a second, so that a shot or pass at the final whistle does not skip the result.
- The game's screens show a pad's buttons as four dots with one lit, once you use the pad.
- The line under the game says who has which pad. In menus a pad lights up there while you press something on it.
- If a pad in use drops out during a match, the match pauses. Plug it back in, or play on without it, and resume.
  A second pad that comes during a match goes to the player who has none; nobody else changes sides.
- Some browsers want a click or a key before they play sound. The sound button then says **CLICK FOR SOUND**.

## How to play

- **3v3** including a goalkeeper, two 45-second halves with a half-time breather and sides swapped.
- Tied at full time? **BLOOD MOON — SUDDEN DEATH**: the next golden goal wins. First team to 5
  goals ends it early.
- Hold **shoot** to charge, aim with movement/facing, release to strike. Tap **pass** to find a
  teammate; with no ball it switches to your other outfield player, even while yours is on the ground.
- **Your teammate plays too.** Whoever of you is better placed goes for the ball: the other one covers the way
  to goal and slides in when the carrier comes near. When you have the ball it runs into space for a pass.
  Win the ball with either of them and you control that player.
- **Pick a corner.** Near goal, hold **up** or **down** as well as forward when you let go of shoot and the
  shot goes just inside that post; a longer charge puts it closer to the post. Shoot at the corner the
  keeper leaves open: straight at the keeper is usually a save.
- Presses made a touch early still count: release **shoot** or tap **pass** just before the ball
  arrives for a first-time shot or one-touch pass.
- **Your keeper dives for you.** Against the computer they stop whatever their gloves can reach, but a shot
  well into the corner still beats them, so close the shooter down.
- **Keepers come off their line** to take the ball from anyone dribbling close to goal, so shoot
  or pass before you reach them.
- **Tackle** lunges for a slide/bite; win the ball and spray a little cartoon blood.
- **Watch for the `!`**: a computer player crouches for a moment before it slides at you. Turn away, pass
  or shoot before it goes.
- Earn **Haemoglobin** for kicks, shots on target, tackles, saves, possession and goals. At a full
  meter press **RAGE** (or Enter) for ~6 seconds of **BLOODY HELL!**: crimson aura, faster legs,
  splattering **Blood Rockets**, an accelerating heartbeat and a very loud commentator.
- **You will know when it is ready.** Three rising notes sound once, and a golden ring of fangs lies at the feet
  of the player you control until you use it.
- **The last ten seconds of each half** count down in fangs under the score, while the band speeds up, the heart
  pounds and a clock ticks. In a second half that can still turn, it ticks twice as fast for the last five.
- **Blood Bags** spawn on the pitch; grab one to top up the meter.
- The Heart ball beats faster as it nears goal. The crowd is hungry. Please clap.

## Features

- Title screen with drippy logo, bats, heartbeat, menu, controls and mute indicator.
- Full match loop: title → kickoff → play → goal celebrations → half-time → full time / Blood
  Moon golden goal → result → instant rematch.
- Deterministic 60 Hz fixed-step simulation with seeded PRNG, local 1P vs CPU AI at three
  difficulties, and local 2P.
- Software RGBA8888 512×288 framebuffer rendered entirely in Blood: pitch, stands, pixel-font
  commentary, eight-way sprites sorted by depth, diving keepers, scorers who celebrate at the corner,
  particles, stains, trails, dithered glows from the Heart, goal maws and rage, screen shake, hit stop and
  hit flash, overlays.
- Each end wears the colors of the team defending it: fans, net and goal light. A goal lights up the
  scorers' fans. In sudden death a huge, faint Blood Moon shines on the grass.
- Aimed shots: up or down picks a corner, charge decides how close to the post.
- Computer players show a slide coming, so it can be dodged.
- A full meter shows at your player's feet, not only at the top of the screen.
- Audio synthesized entirely in Blood at 32,768 Hz stereo: an eight-bar tune for harpsichord, bass
  and organ in time with the heartbeat, faster in the last ten seconds of a half, kicks, bites and thuds off
  the boards panned to where they happen, whistle, a call when your meter is full, a crowd that is silent
  until it has something to roar about, goal and power-up stingers, a victory tune, a darker sting when the CPU
  scores or wins, UI blips; AudioWorklet playback with a ScriptProcessor fallback.
- Touch controls beside or below the picture, whichever leaves it larger, and over the pitch only
  where there is no room for either; then they stay off the goals and the meters.
- Even motion at any display rate: the shell spreads the 60 steps a second evenly over the frames.
- One or two gamepads: they work from the first press, share a match with the keyboard, and can come and go.
- Keyboard controls, mute, pause, CSS scanlines. Pauses and goes quiet by itself when you leave.
- Follows the system "reduce motion" setting, live: no screen shake, flashes, blinking or pulsing.
- Local storage keys `lf_arcade_football_bloody_hell_*` for win streak, best streak, wins, matches,
  last difficulty and mute.

---

## Run, build and test

### Requirements

- A static web server (for playing) and a modern browser.
- Node 20+ for the smoke, browser, audio and pacing tests.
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

### Smoke, browser, audio, pacing and gamepad tests

```sh
node scripts/smoke.mjs          # ABI, 600+ ticks, determinism, sizes, timing
node scripts/browser-test.mjs   # headless Chromium: zero errors, rendering, input, touch layout, gamepads, leaving, screenshots
node scripts/audio-test.mjs     # playback glitches under realistic display/device timing
node scripts/pacing-test.mjs    # even steps per frame at the right speed, 30 to 240 Hz
node scripts/gamepad-test.mjs   # what made-up pads press, for whom, and when they must not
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
| wasm artifact | `web/football-bloody-hell.wasm` — **171,886 bytes raw**, **65,960 bytes gzip-9** (Node `zlib`; system `gzip -9 -n` reports 65,441 bytes) |
| imports / exports | **0 imports**, 26 wasm exports (21 `fbh_*` + `memory`, `__wasm_call_ctors`, `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`) |
| Blood state size | 5,032-byte flat fixed-size `State` behind a checked `std.hot` handle |
| `fbh_step` time (Node 26, 900 ticks after 180 warm-up, sim+render+audio) | min 0.20 ms, **avg 0.240–0.252 ms** across runs, p50 0.237–0.238 ms, p95 0.272–0.409 ms, max 0.48–0.54 ms (≈4,000 fps equivalent; report-only) |
| Browser step time reported by shell (`window.__fbh.stepTimeMs()`) | ~0.40–0.56 ms in headless Chromium |
| startup | module compile ~0.28–0.36 ms, instantiate ~0.05–0.07 ms, alloc+create+reset ~0.09–0.16 ms in Node; page ready in headless Chromium within ~0.5 s |
| audio cadence | 546 or 547 stereo frames every tick (32,768 Hz); 36/36 smoke checks including 541 consecutive 60-tick windows all summing to 32,768 frames within a reset epoch; muted ticks are all-zero with unchanged hashes and counts |
| audio signal (smoke run) | nonzero on every scripted tick; peak ~20,800 of 32,767; loud peaks bend smoothly instead of clipping; mute verified byte-zero |
| `blood check` / `blood lint` | ok / **0 findings** |
| `blood test` (dev and `--release`) | **154 passed, 0 failed, 0 skipped** |
| `scripts/smoke.mjs` | **36 passed, 0 failed, 0 warnings, 0 skipped** (zero imports, 600 scripted ticks, 900-tick determinism, scripted Practice goal reached, mute/reduced-motion/controls/setter/pause/slice contracts, memory unchanged across 600 steps) |
| `scripts/browser-test.mjs` | **133 passed, 0 failed, 0 warnings, 0 skipped**; 0 console errors/warnings, 0 page errors, 0 failed/non-2xx requests, 310 total requests all same-origin (0 external) |
| `scripts/audio-test.mjs` | **12 of 12 timing cases pass**: no glitches with ordinary display/device timing or when the player leaves and comes back, latency about 40–72 ms |
| `scripts/pacing-test.mjs` | **29 of 29 timing cases pass**: no uneven frames once settled (3 s at most) at 11 display rates from 30 to 240 Hz, with exact and 1 ms timers; game speed within 0.1% |
| `scripts/gamepad-test.mjs` | **20 of 20 tests pass** |
| screenshots | full-page browser captures: `docs/screenshots/title.png`, `playing.png`, `paused.png`, `mobile.png`, `mobile-playing.png` from headless Chromium at 1360×900 and 390×844 touch contexts; direct 512×288 framebuffer captures: `frame-title.png`, `frame-play.png`, `frame-goal.png`, `frame-rage.png`, `frame-result.png`, `frame-halftime.png`, `frame-bloodmoon.png` from `node scripts/capture-frames.mjs` |

The wasm raw size is about 15% over the brief's rough "≤150 KB" aim (about 66 KB over the wire gzipped)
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
web/frame-pacer.js                      how many game steps each display frame runs
web/touch-layout.js                     where the picture and the touch controls go
web/gamepad.js                          what the gamepads press, and for which player
web/audio-worklet.js                    AudioWorklet stereo player
web/audio-fifo.js                       jitter buffer between the game loop and the audio device
web/site-adapter.js                     optional personal-site cartridge registration shim
scripts/build.sh                        exact rebuild command
scripts/smoke.mjs                       Node ABI/determinism/performance smoke
scripts/browser-test.mjs                Playwright headless Chromium acceptance test
scripts/audio-test.mjs                  playback glitch test under realistic timing
scripts/pacing-test.mjs                 frame pacing test across display rates and timers
scripts/gamepad-test.mjs                gamepad test with made-up pads
scripts/capture-frames.mjs              deterministic 512x288 framebuffer PNG captures
docs/ABI.md                             authoritative wasm ABI, phases, input bits, menu rules
docs/SPEC.md                            build specification
docs/screenshots/                       real browser + framebuffer screenshots
```

### Data flow

1. `app.js` fetches `football-bloody-hell.wasm`, instantiates it with an empty imports object,
   allocates the 512×288 `u32` framebuffer and 2048-sample stereo `i16` audio buffer once with
   `blood_alloc`, and gets an opaque handle from `fbh_create`.
2. Input events update a 32-bit held-button mask. On each display frame `frame-pacer.js` says how
   many ticks (1/60 s) to run: always the same number, or an even pattern when the display rate is
   not a multiple of 60. After a stall or a hidden tab it drops the backlog. Every tick the shell calls
   `fbh_set_buttons(handle, mask)` then
   `fbh_step(handle, framePtr, 147456, audioPtr, 2048)`.
3. Blood advances the deterministic simulation, redraws the full RGBA8888 framebuffer and
   synthesizes 546/547 stereo audio frames in place; it returns the audio frame count.
4. The shell copies pixels into an `ImageData` canvas and pushes copied audio chunks to the
   AudioWorklet (or ScriptProcessor fallback), where `audio-fifo.js` keeps a small reserve so
   uneven timing is never heard. Rendering uses `image-rendering: pixelated`.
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
| `fbh_set_controls` | `(h, alone, first, second: u32) -> u32` | whose buttons the menu screens name: 0 keyboard, 1 gamepad, 2 touch; returns 1, 0 if rejected; picture only |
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
  `web/audio-fifo.js`, `web/frame-pacer.js`, `web/touch-layout.js`, `web/gamepad.js`, `web/style.css`,
  `web/index.html` (the site can embed `web/index.html` in an iframe or load the adapter, depending
  on how the host stage is structured).

No site files were edited. See `web/site-adapter.js` comments for the exact assumptions made from
the existing `public/shared.js` / `public/app.js` conventions.

---

## Tests and verification coverage

- **Blood unit/integration tests (`game/game_tests.blood`, 154 tests, dev + release):** ABI
  constants, enum numbers and state size; reset/start-match/rematch determinism and seed
  sensitivity; mute hash-invariance and zero audio; 60-tick audio cadence / no clipping; tuning,
  shared beat, smooth loud peaks and spare voices; sounds pan to the side they happen on, hits and the
  heartbeat keep enough energy for small speakers, the boards thud once per firm bounce, only a CPU goal or
  win sounds dark, any other win gets the victory tune once and after the whistle, the crowd roars
  through a celebration without growling and is silent when nothing happens, and no sound draws on the
  match's random numbers; player and ball bounds under random play plus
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
  HUD untouched, and flare in the scorers' color; splatter and the rage tint never cover the Heart, whose
  rim keeps 4.5:1 contrast with the turf at both ends, in the middle and under the moon; each end wears its
  defenders' colors, and a goal lights up the scorers' fans without flashing; every Vampire pose has a rim;
  the moon lies under the lines, the corner arcs stay on the pitch, and the title's heartbeat and menu
  highlight sit clear of the text; PASS switches while a player is down or sliding; human
  shots at goal land inside the chosen post for both teams, other shots and CPU shots go exactly where the
  player faces; the CPU winds up before a slide, can be dodged and gives up when it should; a clearance
  cannot be taken from the keeper's hands and both keepers see a shot on the same tick; scorers run to the
  corner and the beaten side stops; a human's teammate wins the Heart back alone, cuts carriers off, leaves
  the Heart to a better placed human, covers the way to goal, runs where a pass can reach it, and in a 2P
  match sees the other side's moves no sooner than theirs sees ours; fast shots leave an unbroken trail; both keepers dive both ways;
  against the CPU the human's keeper stops whatever its dive covers, no more, and most shots but not all;
  reduced motion holds every screen still, drops the shake and flashes, and changes nothing but the picture;
  a full meter calls once for each filling, only for people, in tune, and waits for a fanfare, whistle or shot;
  its mark is at the player each person controls and at nobody else, and lies under the Heart, the players and the
  goals; the countdown and the ticking run for the last 600 ticks of play in both halves, never in sudden death,
  cover no score, meter or pitch and rest while the clock stands still; neither adds a steady noise or changes
  the match.
- **`scripts/smoke.mjs`:** independent Node ABI harness. Verified all required exports, zero
  imports, ABI v1, handle lifecycle, slice-length safety (wrong frame length returns 0 and
  writes/advances nothing), 600 scripted ticks with getter/flag/score invariants, 546/547 audio
  frames and 60-tick sums, frame opacity/non-blankness, memory stability, determinism across two
  fresh instances (state hash, frame and audio hash every tick), input and seed sensitivity,
  `fbh_start_match`/`fbh_set_difficulty`/`fbh_set_muted`/`fbh_set_reduced_motion` contracts,
  scripted Practice goal reachability through the public ABI (goal detected, score +1, phase GOAL,
  retained after the celebration), and report-only performance.
- **`scripts/audio-test.mjs`:** plays a pure tone through `web/audio-fifo.js` with simulated display
  jitter, stalls, clock drift and device block sizes, and counts clicks, gaps and dips. The frames go
  through the page's own `web/frame-pacer.js`. When the player leaves the window or hides the tab again
  and again, the sound must stop and start without a click and lag no more afterwards.
- **`scripts/pacing-test.mjs`:** runs `web/frame-pacer.js` on the frame times of 11 display rates from
  30 to 240 Hz, with 0.05 ms jitter and with a timer rounded to 1 ms, each from 25 starting moments.
  Checks that the steps per frame are even and the speed is right, that a display that changes rate
  stays close to real time, and that missed frames, stalls and a hidden tab cause no fast-forward.
- **`scripts/gamepad-test.mjs`:** gives `web/gamepad.js` made-up pads and reads what they press tick by tick:
  buttons per phase and player, held buttons when a menu opens or closes, the stick's directions and dead zone
  without flicker at their edges, presses shorter than a tick, who gets which pad and has one in hand, and pads that drop out, come back,
  have an unknown layout or send odd values.
- **`scripts/browser-test.mjs`:** headless Chromium against a real static server. Verified page
  ready state, 512×288 canvas non-blankness and pixel changes, debug hook, Numpad5 unmapped,
  Enter/touch-SHOOT start, KICKOFF→PLAY, keyboard input advancing frames, P pause (phase 6, clock
  frozen while `frameCount` keeps ticking to draw/audio) and resume, M mute toggle/restore,
  AudioWorklet running after a gesture, touch layout visibility/taps, reduced motion on load and
  live, zero console/page errors, zero failed/non-2xx requests, zero external requests, and
  screenshots. On eight touch screens, two of them `?embed=1`, it measures the layout in play: all
  controls visible without scrolling and at least 44 px, START and the page hidden, the picture as
  large as it should be, and no goal, meter or (where there is room) pitch covered. Real touches
  drive the d-pad through all eight directions, between the arrows, off its edge, together with
  SHOOT, in quick taps, and through cancel, blur, page hide and rotation. Leaving is tested in every
  phase with real focus changes and a really hidden tab, mostly one tick at a time: the match pauses once,
  also when the player presses P or Esc in the same moment, coming back does not resume it, and Enter does.
  What reaches the speakers is silent meanwhile, and mute stays as it was. The page's own controls, full
  screen and turning the phone do not pause, nor does a match played by touch in an iframe that never had
  the focus. Page hide, a touch page's hidden tab and keys that arrive just after leaving are sent by hand.
  Gamepads are made up as well: `navigator.getGamepads` is replaced, and the game behind it is real. One and two pads
  play from the title to the result and back, a pad drops out in play and during a goal, and pads do nothing while the
  page has no focus. Without a pad the page looks for one once and shows nothing about pads. The page tells the core
  what is in hand, so the game's own screens follow each switch between keys, touch and pads.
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

- **Little human play.** One person has played it so far. After Normal became easier and the teammate more
  active they won 5-3, lost 4-5 and found that their keeper let nearly everything in. It now stops about 72%
  of the CPU's shots on target on Normal instead of 47%, measured with deterministic bots, but not yet tried
  by a person. These are
  P1 win rates in 1P over 400 matches per cell (give or take 5 points; scratch debug harness, not in
  this repo). They show that picking a corner is the better plan, not what a person will win:

  | bot | Practice | Normal | Brutal |
  |---|---|---|---|
  | runs straight at goal, mixed charges | 99% | 92% | 17% |
  | picks the open corner, mixed charges, never dodges | 100% | 100% | 80% |
  | picks the open corner, dodges, reacts after 14 ticks | 100% | 100% | 93% |
  | picks the open corner, dodges, reacts after 16 ticks, some slips | 100% | 100% | 54% |
  | shoots at a random spot, dodges, reacts after 18 ticks, many slips | 100% | 88% | 9% |

  A bot alone with the keeper that charges fully on the run and turns to the open corner at the end scores
  99%, 98% and 80% of the time. CPU against CPU gives about 3.6, 4.9 and 6.1 goals a match. Tuning constants live in
  `game/types.blood` and `game/sim.blood`.
- **Kickoff order:** Vampire FC kicks off the first half and a Blood Moon golden goal; Plasma FC
  kicks off the second half. In 1,000 2P matches for each of four bots playing against themselves,
  P1 won 49–52% (give or take 3 points); no human 2P fairness trial was run.
- **2P on touch alone is not supported:** the touch pad is P1-only, and P2 needs a gamepad or a keyboard (Numpad).
  The title menu still allows selecting 2P on a touch-only device (the mode is playable only with
  a keyboard or a gamepad attached; with one gamepad P1 plays by touch and P2 on the pad).
- **Gamepads were tested without a real one:** only with made-up pads in headless Chromium 159, not in Firefox or
  Safari. How the stick feels has not been tried by hand.
- **Gamepad layouts:** only pads that the browser reports with the "standard" layout work. For any other the page says
  so and the pad presses nothing. There is no way to change the buttons, no rumble and no mute on the pad.
- **Two pads and the browser:** Firefox shows a pad only after a press on it, so press a button on both before starting
  a match for two.
- **Idle 2P:** in a 2P match, both active outfield players are human; if both sit idle the AI
  teammates/keepers do not take over, so a 0–0 can drift into an untimed golden goal. In 1P the
  active player is human and the rest is AI. Golden goal itself has no time cap by design.
- **The newest sounds have not been judged by ear yet:** the crowd, the call of a full meter and the last ten
  seconds of a half. A player found the rest of the sound fine but the crowd's steady murmur irritating: it
  growled. The crowd is now silent until something happens and has a new, smoother roar. These three, like the
  sound as a whole, are checked by measurement (tuning, glitches, levels, stereo
  sides, small-speaker range, growl) and in headless Chromium, and not on mobile
  Safari/Firefox. Audio is retro chiptune-style synthesized tones/noise, not sampled
  instruments; there is no volume slider beyond mute. Paused play keeps the heartbeat while you are
  at the game (only mute guarantees zero samples from the core), and `fbh_reset` restarts the 60-tick audio cadence.
- **Browser coverage:** automated only in headless Chromium 159 on Linux. The repo browser test
  covers 1360×900 and emulated touch screens from a 360×203 embed to a 1024×768 tablet; scratch
  checks swept 336 more sizes and emulated notches, and compared the desktop page before and after
  the touch layout. Real phones, tablets, Firefox and Safari were not tested.
- **Leaving on real devices:** the pause on leaving was tested in headless Chromium only, not on a phone or
  in Firefox or Safari. An embed played by touch that never had the focus notices only when its tab is hidden.
- **Small touch embeds:** an embed with no room beside or below the picture, such as 360×203, still
  has see-through controls over about 30% of the pitch. On an upright phone they fit below the
  picture once the embed is about 390 px tall.
- **Frame pacing:** on a display that is almost 60 Hz (59.94), the game runs at the display's rate,
  0.1% slow, rather than doubling a frame every 17 seconds. With a 1 ms timer at 144 or 165 Hz, a few
  frames can be uneven in the first three seconds.
- **Reduced motion:** follows the system setting only; there is no in-game switch. Splatter particles,
  the ball's trail and the ticker's changing lines stay, and the crimson rage tint still switches on
  and off at once.
- **Pixel scaling:** the shell snaps to exact integer device-pixel texels when close (1024×576
  on 1360×900, or the title on 390×844 @3x). On other widths/DPRs (e.g. a touch match on a phone, or
  1280×720 @1.25x) it fills the width with fractional device-pixel texels and relies on
  `image-rendering: pixelated` (crisp, nearest-neighbour, but texel widths can alternate).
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
