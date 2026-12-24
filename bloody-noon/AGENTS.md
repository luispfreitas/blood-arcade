# AGENTS.md — Bloody Noon

Single-player arcade game: a vampire has to last from sunrise to sunset by staying in moving shadows. A pure, safe
**Blood 0.0.19** core compiles to a zero-import wasm file; a thin plain-JavaScript page shows its 512x288 picture and
plays its sound. What is still open is in `README.md`.

## Layout

- `game/types.blood` — records and **all tuning constants**. `town.blood` — the generated town and where one can walk.
  `sim.blood` — one tick: vampire, people, shadows, sun. `draw.blood` — the picture. `sound.blood` — music and effects.
  `main.blood` — what the page and the scripts may call. `noon_tests.blood` — the rules, one test each.
- `web/` — `app.js` is the page: states, words, hints, input, the loop. Around it, without a DOM: `layout.js` (where the
  picture and the thumbs go), `steer.js` (a stick into eight ways), `gamepad.js`, `frame-pacer.js` (an even 60 ticks a
  second on any display) and `audio-fifo.js`. `sound.js` and `audio-worklet.js` play what the core made.
  `site-adapter.js` puts the game into an arcade page. `bloody-noon.wasm` is the committed build.
- `scripts/core.mjs` loads the wasm for Node and names its numbers; `player.mjs` holds the made-up players;
  `bots.mjs`, `try.sh`, `smoke.mjs`, `browser-test.mjs` and `capture-day.mjs` use them. `page-test.mjs` needs no wasm.

## Build and test

Run from this folder. Toolchain and commands are in `README.md`.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test`, then
  `node scripts/smoke.mjs`. Commit the wasm with it.
- After a change to `web/`: `node scripts/page-test.mjs` and `node scripts/browser-test.mjs`. With a part of a test's
  name it runs only that one. `SHOTS=<folder>` saves pictures; `docs/screenshots/title.png` and `touch.png` come from it.
- After a change to a rule or a constant: `node scripts/bots.mjs`, and update the table in `README.md`. Try constants
  with `scripts/try.sh` first. 48 towns still leave several points of chance in "sees the sunset".

## Rules

- **Zero wasm imports, no unsafe, no host clock or random.** The same seed and the same buttons give the same day.
- **What is drawn is what burns.** `cast_shadows` fills `shade` once per tick, and both `draw` and `feel_the_sun` read
  it. Never add a second idea of where the shade is.
- **The vampire casts no shadow.** `put_people` leaves it out, or it would shade itself.
- **Every day starts in the shade**, and that shade lasts at least `START_SHADE_TICKS`. Both kinds of test check it.
- **Points are for those who use the shade.** Without `HIDE_TICKS` of shade since the last bite, a bite is worth
  `OPEN_POINTS` and leaves the chain alone. After tuning, `greedy` in `scripts/bots.mjs` must still make clearly fewer
  points than `careful`: a bite cools, so heat alone does not tell who ignores the sun.
- **Nothing is allocated while playing.** The page owns the five pixel buffers and the sound buffer and passes them in.
  Pools are fixed arrays in `State` and `Sound`; their lengths match the constants in `types.blood`.
- **Sound and drawing only read the day.** `play_sound` and `draw` never touch `State`, so a day is the same whether it
  is heard or not, and with reduced motion too. `smoke.mjs` checks it.
- **No steady noise.** Between the notes a safe vampire hears nothing. The hiss is there only while it burns.
- **The title's day is not a day.** After `bn_idle`, start with `bn_reset`.
- **The page never decides a rule.** It counts ticks, not milliseconds, and asks `bn_get` for the rest.
- **Every word names the controls in hand** (`hand` in `app.js`: keys, pad or touch), and by touch nothing covers the
  picture but a hint at its upper or lower edge.
- **Leaving lets go of everything**, pauses and is silent. By touch in a frame the page may never have the focus, so only
  losing it counts as leaving.
- **In an arcade page** (`?embed=1`) the sound setting is `lf_arcade_mute`, and Escape outside play posts
  `arcade:eject`. All keys in `localStorage` start with `lf_arcade_bloody_noon_`.
- **The numbers of `bn_get`, `bn_person`, the screens of `bn_sound` and the `EV_*` bits** are repeated in `web/app.js`
  and `scripts/core.mjs`. Change all three together.
- Scratch files go in a temporary folder outside the repository.
