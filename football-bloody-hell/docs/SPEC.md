# Football: Bloody Hell! — build specification (working brief)

Tagline: **"The beautiful game needs a transfusion."**
Exact title / in-game branding: **Football: Bloody Hell!** (title screen: `FOOTBALL: BLOODY HELL!`).
Runtime: pure, safe **Blood 0.0.19** compiled to a zero-import `wasm32-unknown-unknown` cdylib,
fronted by a thin vanilla-JS shell. No external assets, fonts, images, libraries or network at
runtime. Everything is drawn and synthesized procedurally in Blood.

## Pitch / fiction

- **Vampire FC** (crimson/black, capes, fangs) vs **Plasma FC** (bone-white / plasma-cyan blood
  cells). Team 0 = Vampire FC (human in 1P), team 1 = Plasma FC (CPU in 1P).
- **Arterial Park**: dark crimson turf, plasma-coloured lines, vein/artery stands, crowd of
  blinking red cells and bats. The ball is **the Heart** — it visibly beats faster near goal.
  Goals are fanged maws / beating-heart nets. Everything is blood-themed: teams, pitch, ball,
  crowd, commentary, power-ups, UI, sounds.

## Format and flow

- 3v3 including a keeper (2 outfield + 1 GK per side).
- Two 45-second halves. Whole match should feel ~1.5–2 real minutes including stoppages.
- Half-time breather overlay, second half with sides swapped.
- Tied at full time → **Sudden Death** golden goal under a **BLOOD MOON**; next goal wins.
- First team to 5 goals ends the match early.
- 1-player vs CPU (default), local 2-player, difficulty Practice / Normal / Brutal. Instant
  rematch from the result screen (Enter). Back to title from result with P/Esc.
- Goal disallowed immediately after being scored until kickoff. Ball spawns/out-of-bounds resets
  safely; players stay in bounds. No constant own-goals.

## Controls

P1: WASD or arrows move; hold Space/J to charge and release to shoot; Z/K pass to teammate /
switch active player when defending; X/L slide/bite tackle; C/Enter trigger **Bloody Hell!** when
meter is full; P/Esc pause; M mute. P2: arrows move + Numpad (0/NumpadEnter/5 shoot, 1 pass,
2 tackle, 3 rage). Controls shown on title and pause screens. Responsive touch controls
(on-screen d-pad + SHOOT/PASS/TACKLE/RAGE, plus pause/mute) for coarse-pointer/mobile.

## Core feel

- Acceleration/friction movement; arcade ball physics with bounce/friction; kickoffs;
  dribbling/possession; hold-to-charge shots with aim from facing/movement; one-two passing;
  keeper AI (tracks, dives, saves, clears safely); simple but competitive teammate/opponent AI
  (chase, support, mark, pass, shoot, clear; avoid own goals).
- The **Haemoglobin / Blood Meter** per team (0..1000) fills from kicks, shots on target,
  tackles, saves, possession and goals. At full, trigger **BLOODY HELL!** for ~6 s (360 ticks):
  crimson aura, faster movement, shots become splattering **Blood Rockets** with trails, the
  heartbeat audio accelerates, screen tints crimson, commentary shouts it. AI teams also trigger
  it when full. Blood meter cannot be spent unless full; no negative meter.
- Tackles spray blood particles and leave temporary cosmetic stains. Cartoon splatter only.
- **Blood Bag** pickup on the pitch periodically: touching it grants a blood-meter boost and
  commentary; respawns after a while. Keep it simple and readable.

## Presentation (all procedural in Blood, RGBA8888 512x288, 5x7 pixel font)

- Title: drippy pixel logo `FOOTBALL: BLOODY HELL!`, animated drips/bats/heartbeat, tagline,
  menu (1P, 2P, difficulty), `PRESS ENTER TO KICK OFF`, controls summary, mute state.
- HUD: team names/colours, score, clock, half indicator, blood meters, `BLOODY HELL!` indicator,
  commentary/pun ticker. Puns such as `A VENOMOUS STRIKE!`, `HE'S GOT NO BLOOD LEFT!`,
  `THAT'S A CLOT!`, `PLASMA'S PULSING!`, `BLOODY HELL!`, `BLOOD MOON RISING!`,
  `WHAT A SAVE!`, `ARTERIAL PARK ERUPTS!`, `FANG-TASTIC FINISH!`, `BLOOD BAG!`.
- Players face the way they aim in eight directions, and nearer players overlap farther ones. The
  Heart, player markers and charge bars always stay on top.
- Glowing things light the turf and stands around them in dithered steps: the goal maws, the Heart (with
  each beat), Blood Rockets and their trails, raging players, the Blood Bag and the Blood Moon. A goal
  flares in the scorers' colour. Light never covers players, the Heart or the HUD, and the Heart must
  stay easy to see inside any glow.
- Bites and saves land with a short hit stop, screen shake and a white flash on the struck player.
- Goal celebration: screen shake, splatter burst, crowd bats, big caption (`GOAL!`), hit-stop,
  crowd swell. Ball trail, pulsing heart ball, particles, stains, rage aura.
- With the system "reduce motion" setting on, only the match itself moves: no screen shake, flashes,
  blinking, pulsing or flying bats, and goals glow slowly instead of bursting. It plays exactly the same.
- Pause overlay with controls and mute indicator. Half-time overlay. Full-time/result screen with
  winner text, final score, rematch hint, best-streak note handled by shell DOM.
- Pause/mute/half-time/golden-goal overlays all legible. Cohesive palette: blacks, deep crimson,
  plasma cyan/white, bone/amber accents. Crisp pixel look, readable sprites; no external assets.
- Compact 5x7 bitmap font (A–Z, 0–9, punctuation `. , : ; ! ? ' " - + / ( ) % & # _` and space).
  Text helpers should support 1x/2x/3x scaling and centred alignment, with clipping safety.

## Audio (all synthesized in Blood, 32768 Hz stereo i16 interleaved)

- JS plays only what Blood writes. Heartbeat percussion/music loop, kick thump, whistle, crowd
  murmur and swell, splatter, goal stinger, UI blips, Bloody Hell power-up stinger. Heartbeat
  accelerates during rage (and can intensify near goal). Mute outputs silence (zeros), audio
  frames still returned. No JS samples/assets. Avoid clipping/DC clicks.

## Architecture

- Blood core: deterministic fixed-step simulation + software framebuffer + audio synth. ABI in
  `docs/ABI.md`; no imports, no host clock/random, deterministic PRNG inside Blood, fixed buffers,
  allocation-free per step. Handle via `std.hot` (see current `game/main.blood` stub).
- JS shell: loads `web/football-bloody-hell.wasm`, allocates frame/audio buffers with
  `blood_alloc`, fixed-timestep accumulator at 60 Hz (clamp catch-up), input mask, canvas blit via
  ImageData/Uint32 view, audio ring via AudioWorklet with ScriptProcessor fallback, gesture-gated
  AudioContext, scaling, touch overlay, localStorage keys
  `lf_arcade_football_bloody_hell_*`, debug hook `window.__fbh`, zero console errors, no runtime
  network requests beyond serving the static files.
- Committed wasm artifact at `web/football-bloody-hell.wasm`; build script; smoke and browser
  tests; README; AGENTS.md.

## Definition of done

- `blood check`, `blood lint`, `blood test` pass. Release wasm built.
- Blood tests cover determinism, bounds, scoring, kickoff/half-time/full-time/golden-goal/first-to-5
  transitions, blood meter gain/spend, no score decrement.
- `scripts/smoke.mjs` validates zero imports, 600 scripted ticks, non-blank frame, nonzero audio,
  identical hash across two fresh instances, sizes, average step time, scripted goal if feasible.
- Browser page loads and plays via static server with no JS errors; screenshots verified.
- README reports measured numbers and honest limitations.

## Non-goals

Online, accounts, leaderboards, crypto/TLS, real clubs/leagues/players, copyrighted references,
external assets/libraries, modifying other projects, publishing, gore realism.
