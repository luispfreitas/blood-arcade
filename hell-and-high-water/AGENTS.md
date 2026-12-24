# AGENTS.md — Hell & High Water

A single-player arcade game: a water-bomber helicopter over a burning night valley of 1536x288 simulated cells. A pure,
safe **Blood 0.0.19** core compiles to a zero-import wasm file; a thin plain-JavaScript page shows its 512x288 picture
and plays its sound. What the game is, how to run it and what is open is in `README.md`.

## Layout

- `game/types.blood` — records and **all tuning constants**. `land.blood` — a valley grown from its number.
  `fire.blood` — one tick of fire (`burn`) and of water, steam and embers (`flow`). `heli.blood` — helicopter, bucket,
  falling water, people taking the bucket. `night.blood` — wind, lightning, houses, rain, points. `game.blood` — title,
  pause, result, lesson, messages. `pilot.blood` — computer pilots. `shapes.blood` — pixels and text. `draw.blood` —
  the valley. `hud.blood` — everything written over it. `audio.blood` — the sound. `main.blood` — what the page and the
  scripts may call. `valley_tests.blood` — the rules, one test each.
- `web/` — `app.js` (loop, buttons, leaving, storage), `gamepad.js`, `touch-layout.js`, `frame-pacer.js`, `audio-fifo.js`,
  `audio-worklet.js`, `site-adapter.js` (for an arcade page), and the committed build, `hell-and-high-water.wasm`.
- `scripts/core.mjs` loads the wasm for Node and names its numbers; the other scripts use it.

## Build and test

Run from this folder. Toolchain and commands are in `README.md`.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test`, then
  `node scripts/smoke.mjs`. Commit the wasm with it.
- After a change to `web/` or to a screen: `node scripts/browser-test.mjs FOLDER`, and look at the pictures it leaves
  there, also at the phone sizes.
- After a change to a rule or a constant: `node scripts/bots.mjs`, and update the table in `README.md`. Try constants
  with `scripts/try.sh` first. 24 valleys still leave a house of chance either way.

## Rules

- **All of the game is Blood.** No game logic, drawing or sound in JavaScript. Zero wasm imports, no unsafe, no host
  clock or random: the same valley and the same presses give the same night.
- **What is drawn is what burns.** `flame` is both the picture of the fire and what lights fuel. Never add a second idea
  of where the fire is.
- **Fuel is a layer behind the water** (`fuel` next to `kind`). When trunks were cells of their own, they dammed the
  water on every slope.
- **Too easy is the usual mistake.** After tuning, `careless` in `scripts/bots.mjs` must still lose houses on most
  nights, and `good` must have most houses burn at some time.
- **Only `awake` blocks are simulated.** Whatever changes a cell from outside `burn` and `flow` has to `wake` its block.
- **Sound never touches the night**: `audio.blood` draws from `s.noise`, never from `s.rng`. Smoke checks it.
- **No steady low noise.** The rotor stays soft and the fire is a band of 300 to 1500 Hz with crackles.
- **Reduced motion**: decorations move with `decor(s)`, never with `s.tick`. The title stands still, the morning view
  does not wander, and lightning does not light the sky.
- **Texts that matter are drawn at twice the size**, or phones cannot show them. A text that names a button has a
  version for each `Control`.
- **What closes a menu does not drop water**: `take_off` makes the buttons that are down deaf until they are let go.
- **Leaving pauses** through `hw_pause`, which does nothing outside a night. Never send a PAUSE press for it: in a pause
  that would go on with the night.
- **State holds vectors**, so inside `with_box_mut` it cannot be lent out together with a slice of the page. `hw_draw`
  and `hw_step` first change the state and then copy out of it with `with_box`.
- **The numbers of `hw_get`** are repeated in `web/app.js` and `scripts/core.mjs`. Change all three together.
- Nothing is allocated while playing. Scratch files go in a temporary folder outside the repository.
