# Football: Bloody Hell! — build specification (working brief)

Tagline: **"The beautiful game needs a transfusion."**
Exact title / in-game branding: **Football: Bloody Hell!** (title screen: `FOOTBALL: BLOODY HELL!`).
Runtime: pure, safe **Blood 0.0.19** compiled to a zero-import `wasm32-unknown-unknown` cdylib,
fronted by a thin vanilla-JS shell. No external assets, fonts, images, libraries or network at
runtime. Everything is drawn and synthesized procedurally in Blood.

## Pitch / fiction

- **Vampire FC** (crimson/black, capes, fangs) vs **Plasma FC** (bone-white / plasma-cyan blood
  cells). Team 0 = Vampire FC (human in 1P), team 1 = Plasma FC (CPU in 1P).
- **Arterial Park**: dark crimson turf, plasma-coloured lines, vein/artery stands, bats, and
  each team's fans behind the goal it defends. The ball is **the Heart** — it visibly beats faster near goal.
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
  Presses in the first 0.75 s of the result screen do nothing: they were meant for the match.
- Goal disallowed immediately after being scored until kickoff. Ball spawns/out-of-bounds resets
  safely; players stay in bounds. No constant own-goals.

## Controls

P1: WASD or arrows move; hold Space/J to charge and release to shoot; Z/K pass to teammate /
switch active player when defending; X/L slide/bite tackle; C/Enter trigger **Bloody Hell!** when
meter is full; P/Esc pause; M mute. P2: arrows move + Numpad (0/NumpadEnter shoot, 1 pass,
2 tackle, 3 rage). Controls shown on title and pause screens. Responsive touch controls
(on-screen eight-way d-pad + SHOOT/PASS/TACKLE/RAGE, plus pause/mute, and START where it does
something) for coarse-pointer/mobile. A thumb can slide between directions and past the d-pad's edge.
In a match played by touch the game has the whole screen, with the controls beside or below the
picture; only without room for that do they go over the pitch, and never over a goal or a meter.

Gamepads (the browser's "standard" layout, buttons by position): left stick and d-pad move, bottom pass, right shoot,
left tackle, top **Bloody Hell!**, Start/Options pause and resume. In menus the bottom button and Start confirm; on the
result screen the right button goes to the title. In 1P every pad is P1. In 2P two pads are one each, the one used first
P1; a single pad is P2 and P1 has the keyboard. The keyboard works next to any pad. Nobody changes sides during a match.
A button held while its meaning changes does nothing until it is let go. The page says under the game who has which
pad, and that a pad with another layout cannot be used.

Leaving the window or tab during a match pauses it, or the next kick-off if a goal or half-time is on screen and
the player is still away by then. The match waits on the pause screen until the player resumes it: coming back, or the
click that does it, does not. The page's own controls, turning the phone and full screen do not count as leaving.
Losing a gamepad that somebody plays with pauses in the same way. While the player is away, gamepads do nothing.

## Core feel

- Acceleration/friction movement; arcade ball physics with bounce/friction; kickoffs;
  dribbling/possession; hold-to-charge shots with aim from facing/movement; one-two passing;
  keeper AI (tracks, dives, saves, clears safely); simple but competitive teammate/opponent AI
  (chase, support, mark, pass, shoot, clear; avoid own goals).
- A human facing goal from sensible range shoots inside the posts: up or down picks that corner, straight
  ahead the nearest spot, and a longer charge goes closer to the post as well as faster. A full charge at an
  open corner usually beats the keeper but not always. Any other shot goes exactly where the player faces.
- CPU players crouch with a `!` over their head before they slide, for 0.4 seconds on Practice, a third of
  a second or a little more on Normal and just under a quarter on Brutal. Turning away, passing or shooting in that time beats the slide; keeping the same course
  toward it does not. A human's slide starts at once.
- A human's CPU-run teammate defends actively. When it is better placed than the human, or the human is down
  or beaten, it cuts the carrier off and slides; otherwise it stands between the Heart and its goal and slides
  at a carrier who comes near. In attack it runs to open space. It crouches with a `!` before a slide only for
  as long as a person needs to dodge it, so against the CPU the crouch is short and has no mark.
- Normal is for somebody who is new to the game: a player who aims badly and reacts late should win more often
  than not. Practice is clearly easier and Brutal clearly harder.
- PASS switches players even while yours is on the ground or sliding.
- Against the CPU, a human's keeper stops a hard shot anywhere its dive is drawn, so the Heart never goes in
  through its gloves: about seven in ten of the CPU's shots on target. It must still let some in.
- A keeper's clearance starts out over the other team's heads: nobody can take it out of the keeper's hands.
- Aiming for a corner is a better plan than running straight at goal, on every difficulty.
- The **Haemoglobin / Blood Meter** per team (0..1000) fills from kicks, shots on target,
  tackles, saves, possession and goals. At full, trigger **BLOODY HELL!** for ~6 s (360 ticks):
  crimson aura, faster movement, shots become splattering **Blood Rockets** with trails, the
  heartbeat audio accelerates, screen tints crimson, commentary shouts it. AI teams also trigger
  it when full. Blood meter cannot be spent unless full; no negative meter.
- A full meter must reach a person who is watching the ball. A golden ring of fangs lies on the grass at the
  outfielder they control, flares for half a second when the meter fills, again at each kick-off, and then stays
  still until the meter is spent. It moves with a switch of player. In 1P only the human gets it; in 2P both do.
  It names no key, lies under players and goals, and leaves a gap round the Heart.
- Tackles spray blood particles and leave temporary cosmetic stains. Cartoon splatter only.
- **Blood Bag** pickup on the pitch periodically: touching it grants a blood-meter boost and
  commentary; respawns after a while. Keep it simple and readable.

## Presentation (all procedural in Blood, RGBA8888 512x288, 5x7 pixel font)

- Title: drippy pixel logo `FOOTBALL: BLOODY HELL!`, animated drips/bats/heartbeat, tagline,
  menu (1P, 2P, difficulty), `PRESS ENTER TO KICK OFF`, controls summary, mute state.
- Title, half-time, pause and result screens name the buttons of what the players have in hand: keys, a gamepad's
  (four dots with one lit, by position) or the touch controls. They follow whatever was used last.
- HUD: team names/colours, score, clock, half indicator, blood meters, `BLOODY HELL!` indicator,
  commentary/pun ticker. Puns such as `A VENOMOUS STRIKE!`, `HE'S GOT NO BLOOD LEFT!`,
  `THAT'S A CLOT!`, `PLASMA'S PULSING!`, `BLOODY HELL!`, `BLOOD MOON RISING!`,
  `WHAT A SAVE!`, `ARTERIAL PARK ERUPTS!`, `FANG-TASTIC FINISH!`, `BLOOD BAG!`.
- In the last ten seconds of each half the clock becomes a countdown: large seconds on a crimson plate, with a
  fang on each side for every second left, dropping from the outside in. The plate is brighter in a second half
  that is level or one goal apart, and lights up once a second. It holds whenever the clock does. Sudden death has
  no countdown. The plate stays clear of the pitch, the score and the meters.
- Players face the way they aim in eight directions, and nearer players overlap farther ones. The
  Heart, player markers and charge bars always stay on top, over the splatter and the rage tint too.
- Vampire FC wear a dull violet rim in every pose, because their cape, hair and legs are as dark as the turf.
  Bone is the Heart's own color: nothing else on the pitch gets a bone outline.
- Each end belongs to the team defending it, and changes hands at half-time: its fans, net and goal light are
  crimson for Vampire FC and blue for Plasma FC. Fans are dim and stir one at a time, so the stands never flash
  or pull the eye off the pitch. After a goal the scorers' fans light up and the others go quiet until kickoff.
- In sudden death the pitch lines and the jaws and heart of each maw turn gold, but the fans, nets and light keep
  their team's color. The Blood Moon is a large, faint, cratered light on the grass, under the lines and players.
- Glowing things light the turf and stands around them in dithered steps: the goal maws, the Heart (with
  each beat), Blood Rockets and their trails, raging players, the Blood Bag and the Blood Moon. A goal
  flares in the scorers' colour. Light never covers players, the Heart or the HUD, and the Heart must
  stay easy to see inside any glow: its bone rim keeps a contrast of at least 4.5:1 with the turf around it
  (4:1 for a blazing Blood Rocket), so the lights near it are weaker during a rage.
- Bites and saves land with a short hit stop, screen shake and a white flash on the struck player.
- Keepers of both teams throw themselves full length, gloves first, at a hard shot to either side of them.
- Goal celebration: screen shake, splatter burst, crowd bats, big caption (`GOAL!`), hit-stop,
  crowd swell. The scorers run to the corner below that goal and hop with their arms up; the beaten side stands
  with heads down. The Heart in the net and the caption stay the focus. Ball trail (unbroken however fast the
  shot), pulsing heart ball, particles, stains, rage aura.
- With the system "reduce motion" setting on, only the match itself moves: no screen shake, flashes,
  blinking, pulsing or flying bats, goals glow slowly instead of bursting, and scorers hold their arms up
  without hopping. The crowd holds still, and a goal only changes its colors. The full meter's ring does not
  flare and the countdown does not flash; both stay plain to see. It plays exactly the same.
- Pause overlay with controls and mute indicator. Half-time overlay. Full-time/result screen with
  winner text, final score, rematch hint, best-streak note handled by shell DOM.
- Pause/mute/half-time/golden-goal overlays all legible. Cohesive palette: blacks, deep crimson,
  plasma cyan/white, bone/amber accents. Crisp pixel look, readable sprites; no external assets.
- Compact 5x7 bitmap font (A–Z, 0–9, punctuation `. , : ; ! ? ' " - + / ( ) % & # _` and space).
  Text helpers should support 1x/2x/3x scaling and centred alignment, with clipping safety.

## Audio (all synthesized in Blood, 32768 Hz stereo i16 interleaved)

- JS plays only what Blood writes. Heartbeat percussion/music loop, kick thump, whistle, crowd
  roars, splatter, goal stinger, UI blips, Bloody Hell power-up stinger. Heartbeat
  accelerates during rage (and can intensify near goal). Mute outputs silence (zeros), audio
  frames still returned. No JS samples/assets. Avoid clipping/DC clicks.
- The page is silent while the player is away, on every screen. The sound fades out and in within a few
  milliseconds, does not lag afterwards, and the player's mute setting stays as it was.
- The crowd is silent until something happens: kick-off, half time, a save, a goal, BLOODY HELL!, sudden death
  or the end of a match. It then rises and dies away smoothly. No steady noise plays under the match, because it
  growls and gets tiring; near a goal only the heartbeat quickens.
- When a person's meter fills, three rising notes of the chord being played sound once, from their player's side. The
  call waits for a fanfare, whistle, roar or shot to pass, so a goal that fills the meter calls at the kick-off.
- In the last ten seconds of a half the band goes from 112 to 129 beats per minute (150 in a rage), the heart
  beats harder and higher each second, and a dry clock ticks between its beats, left then right. For the last five
  seconds of a second half that is level or one goal apart, the clock ticks twice as fast. It rests while the
  match clock stands still, except in a hit stop.
- Sounds that happen on the pitch are panned to that side: right of the centre spot is louder on the right.
- Hits must come through on phones and laptops: a short knock opens each thump, brighter for harder hits.
  The heartbeat gets much less of it, because it plays all match.
- The boards thud when the Heart bounces off them firmly, louder for harder bounces. Soft contacts are
  silent and a corner thuds once.
- A goal gets a fanfare and a crowd roar that lasts through the celebration. A win gets a cheer and, once the
  whistle ends, a short victory tune: the title melody turned to a major key. It plays once, in time with
  the heartbeat, and leaving the result screen cuts it short. When the CPU scores against a human or beats
  one, a short dark falling sting plays instead and the crowd stays low.
  With two humans every goal and win is celebrated. A tie at full time is not an ending: it brings
  the Blood Moon stinger and sudden death.
- Sound never affects play: effects must not draw on the match's random numbers.

## Architecture

- Blood core: deterministic fixed-step simulation + software framebuffer + audio synth. ABI in
  `docs/ABI.md`; no imports, no host clock/random, deterministic PRNG inside Blood, fixed buffers,
  allocation-free per step. Handle via `std.hot` (see current `game/main.blood` stub).
- JS shell: loads `web/football-bloody-hell.wasm`, allocates frame/audio buffers with
  `blood_alloc`, fixed timestep at 60 Hz paced evenly at any display rate (backlog dropped after a
  stall), input mask, canvas blit via
  ImageData/Uint32 view, audio ring via AudioWorklet with ScriptProcessor fallback, gesture-gated
  AudioContext, scaling, touch layout, localStorage keys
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
