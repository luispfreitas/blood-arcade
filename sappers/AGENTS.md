# AGENTS.md — Sappers

A two-miner duel in a cavern that can be blown to pieces. A pure, safe **Blood 0.0.19** core compiles to a zero-import
wasm file; a thin plain-JavaScript page shows its 512x288 picture. Rules, controls and what is still open are in
`README.md`.

## Layout

- `game/types.blood` — records and **all tuning constants**. `cave.blood` — the cavern: how it is made, what holds, how
  rubble falls, rays and blasts. `sim.blood` — one tick: miners, hooks, shots, magma. `match.blood` — title, rounds,
  pause, result. `lessons.blood` — Learn to play. `cpu.blood` — the computer player. `draw.blood`, `screens.blood`,
  `text.blood` — the picture. `audio.blood` — the sound. `main.blood` — what the page and the scripts may call.
  `game_tests.blood` — the rules, one test each.
- `web/` — `app.js` (loop, canvas, storage), `keys.js` (keyboard and gamepads), `touch.js`, `sound.js` with
  `audio-worklet.js` and `audio-fifo.js`, `frame-pacer.js`, `site-adapter.js`, and the committed build, `sappers.wasm`.
- `scripts/core.mjs` loads the wasm for Node and names its numbers; `player.mjs` plays matches and holds the made-up
  players; `bots.mjs`, `try.sh`, `smoke.mjs`, `browser-test.mjs` and `capture.mjs` use them.

## Build and test

Run from this folder. Toolchain and commands are in `README.md`.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test`, then
  `node scripts/smoke.mjs`. Commit the wasm with it. `blood lint` advises against copying `Miner` and `Mind`; that is
  on purpose.
- After a change to `web/`: `node scripts/browser-test.mjs`. `SHOTS=folder` keeps a picture of every screen size.
- After a change to a rule, a constant or the computer player: `node scripts/bots.mjs 300 normal:normal,hard:hard`, and
  update the numbers in `README.md`. The two sides have to stay within two sigma; if they do not, run more matches
  before believing it (`FIRST=1001` gives other caverns).

## Rules

- **Everything but the page is Blood.** No rules, drawing or sound in JavaScript.
- **Zero wasm imports, no unsafe, no host clock or random.** The same seed and buttons give the same match, also after
  another one: `start_match` clears whatever a match leaves behind.
- **Neither side may have an edge.** New caverns are mirrored, rubble is looked at from the left and from the right in
  turn, the miners take turns at going first in `world_step`, and the computer player on the right looks at everything
  in a mirror (`hand_of`). A plain `for who in 0..2` in the world, or "left before right" in `cpu.blood`, undoes that.
- **Nothing goes through a wall.** Whatever moves fast goes from cell to cell with `cast`.
- **Rubble costs only where it moves.** Each row knows the part that is awake (`wake`). Every write that opens or fills
  a cell has to wake it, or rubble hangs in the air.
- **Miners are in the cells only while things fly and fall**, as `BODY` with the number of the miner.
- **Nothing is allocated while playing.** The page owns the pixel buffers and passes them in. Pools are fixed arrays in
  `State`; their lengths match the constants in `types.blood`.
- **The numbers of `sp_get`, `sp_miner`, `sp_set` and the buttons** are repeated in `web/app.js`, `web/keys.js` and
  `scripts/core.mjs`. Change them together.
- **Words live in `screens.blood` and `lessons.blood`.** `~ $ @` stand for the names of the move, jump and fire buttons
  of whatever the player holds; a test checks that the lessons fit on the screen for all of them.
- The page keeps its settings under `lf_arcade_sappers_*`, and shares `lf_arcade_mute` with the arcade.
- Scratch files go in a temporary folder outside the repository.
