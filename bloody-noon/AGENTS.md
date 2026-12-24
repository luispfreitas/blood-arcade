# AGENTS.md — Bloody Noon

**Prototype** of a single-player arcade game: a vampire has to last from sunrise to sunset by staying in moving
shadows. A pure, safe **Blood 0.0.19** core compiles to a zero-import wasm file; a thin plain-JavaScript page shows
its 512x288 picture. The question it has to answer, and what is still open, is in `README.md`.

## Layout

- `game/types.blood` — records and **all tuning constants**. `town.blood` — the generated town and where one can walk.
  `sim.blood` — one tick: vampire, people, shadows, sun. `draw.blood` — the picture. `main.blood` — what the page and
  the scripts may call. `noon_tests.blood` — the rules, one test each.
- `web/` — `index.html`, `style.css`, `app.js` and the committed build, `bloody-noon.wasm`.
- `scripts/core.mjs` loads the wasm for Node and names its numbers; `player.mjs` holds the made-up players;
  `bots.mjs`, `try.sh`, `smoke.mjs`, `browser-test.mjs` and `capture-day.mjs` use them.

## Build and test

Run from this folder. Toolchain and commands are in `README.md`.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test`, then
  `node scripts/smoke.mjs`. Commit the wasm with it.
- After a change to `web/`: `node scripts/browser-test.mjs`.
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
- **Nothing is allocated while playing.** The page owns the five pixel buffers and passes them in. Pools are fixed
  arrays in `State`; their lengths match the constants in `types.blood`.
- **The numbers of `bn_get`, `bn_person` and the `EV_*` bits** are repeated in `web/app.js` and `scripts/core.mjs`.
  Change all three together.
- Scratch files go in a temporary folder outside the repository.
