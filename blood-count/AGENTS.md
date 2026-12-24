# AGENTS.md — Blood Count

A board duel for one player against eight vampires. A pure, safe **Blood 0.0.19** core compiles to a zero-import wasm
file: rules, search, picture, sound and every screen. A thin plain-JavaScript page steps it 60 times a second. What the
game is, and what was measured, is in `README.md`.

## Layout

- `game/board.blood` — the floor as 49 bits, moves, and the rooms. `mind.blood` — the search, and what each habit does
  to it. `duel.blood` — a match as the rules see it, and whole matches without a picture. `court.blood` — **the eight
  opponents: numbers and every word they say.**
- `game/types.blood` — the state and the timings. `main.blood` — what the page and the scripts may call, and one tick.
  `menu.blood` — buttons. `scene.blood` — the match on the screen, the player's hand, the opponent's manners.
  `lesson.blood`, `review.blood` — how to play, and "My mistakes".
- `game/draw.blood` — pens and words. `font.blood`, `face.blood` — letters and faces. `paint.blood` — the table.
  `screens.blood` — title, court, pause, result. `audio.blood` — all sound.
- `game/mind_tests.blood`, `play_tests.blood` — the tests.
- `web/` — the page and the committed build, `blood-count.wasm`. `site-adapter.js` puts it in an arcade page.
- `scripts/core.mjs` loads the wasm for Node and plays it from scripts (`Game`). `bots.mjs`, `smoke.mjs`,
  `browser-test.mjs` and `capture.mjs` use it.

## Build and test

Run from this folder. Toolchain and commands are in `README.md`.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test`, then
  `node scripts/smoke.mjs`. Commit the wasm with it.
- After a change to `web/`, or to a screen: `node scripts/browser-test.mjs`, and look at the pictures that
  `--shots=folder` leaves.
- After a change to a mind, a room or the rules: `node scripts/bots.mjs`, and update the tables in `README.md`. It
  takes about a minute and a half; name one table or `--who=6,7` for less.

## Rules

- **The game stays in Blood.** The page has no rules, no drawing and no sound of its own.
- **Zero wasm imports, no unsafe, no host clock or random.** The seed comes from the page once. The same seed and the
  same input give the same pictures and sound.
- **Budgets are counted in positions, never in milliseconds.** `Think.go_on` stops after so many and goes on in the
  next tick; a test checks that small steps give the same move as one large one.
- **Opponents never play at random.** Each is a depth, some weights and one habit. Whoever loses has to be able to say
  why it did what it did. Only made-up players have `noise`.
- **A habit has to show**: in `tells`, in the face, in the eyes of the mind display or on the squares that light up.
- **The display does not lie.** It shows the search as it is: `last_depth`, `seen`, the ideas, and `hopes`.
- **Drawing and pressing both ask `menu`** where the buttons are. Never place one by hand.
- **Words have to fit** both layouts; a test measures every line. `#` in a text stands for a digit.
- **Do not name the 1990 game** that made these rules known. The rules are free to use; the name is not.
- Nothing is allocated while playing. The page owns the buffers.
- The numbers of `bc_get`, `bc_set`, `bc_news` and the buttons are repeated in `web/app.js` and `scripts/core.mjs`.
  Change all three together. A new shape of record needs a new version number in `bc_save`.
- Scratch files go in a temporary folder outside the repository.

## Add an opponent or a room

A room is one constant of 49 bits in `board.blood`, the same from both sides (a test checks it). An opponent is one
entry in `court.blood`, one face in `face.blood`, one waltz in `WALTZES` and, if its habit is new, one branch in
`begin` or `looks_ahead` and one in `tells`. The court holds eight; more needs room in `menu` and in `Record`.
