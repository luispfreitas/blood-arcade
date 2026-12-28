# AGENTS.md — Night Watch of One

A single-player arcade game: hold a beating heart for thirty seconds, six times over, beside all your earlier selves.
Everything that is the game is pure, safe **Blood 0.0.19**, compiled to one zero-import wasm file: rules, recording,
picture, sound, links and made-up players. The page is plain JavaScript and knows no rules.

## Layout

- `game/types.blood` — **the rules in numbers** and the records. `wave.blood` — which creatures come on which night.
  `sim.blood` — one tick, whole numbers only. `night.blood` — six watches, screens and menus.
- `game/link.blood` — a night as text. `bot.blood` — the made-up players.
- `game/view.blood` — sparks, trails and light. `text.blood`, `draw.blood`, `screens.blood` — the picture.
  `sound.blood` — effects and music. `main.blood` — what the page may call; the numbers are in `docs/ABI.md`.
- `game/*_tests.blood` — the rules, the night and links, and three saved nights.
- `web/` — the page and the committed build. `app.js` joins the parts; `frame-pacer.js`, `audio-fifo.js`,
  `gamepad.js` and `touch-layout.js` are pure and tested in Node. `site-adapter.js` is for an arcade page.
- `scripts/` — `core.mjs` loads the wasm for Node and names its numbers. The commands are in `README.md`.

## Build and test

Run from this folder.

- After a change to `game/`: `scripts/build.sh`, then `blood check && blood lint && blood test` and
  `node scripts/smoke.mjs`. Commit the wasm with it.
- After a change to `web/`: `node scripts/page-test.mjs`, `pacing-test.mjs`, `audio-test.mjs` and `browser-test.mjs`.
- After a change to the picture: `node scripts/pictures.mjs <folder outside the repository>`, and look at the late
  watches. Six fighters have to stay readable.
- After a change to a rule: the next section.

## Changing a rule

Links and saved nights hold buttons only. Any change that leads the same buttons elsewhere makes old links lie.
That is every number in `types.blood` and `wave.blood`, and most lines of `sim.blood`, `wave.blood` and `link.blood`.

1. Try numbers with `scripts/try.sh` first; it leaves the files alone.
2. Raise `RULES` in `game/link.blood`. Old links are then refused with a clear message.
3. Build, then `node scripts/save-nights.mjs`, which writes `game/saved_tests.blood` anew. **Never run it only because
   a saved night fails**: the failure means that step 2 is missing or that the change was not meant.
4. `node scripts/bots.mjs`, and update the table in `README.md`. Careless must hold no night, and camper and masher,
   who stand at the heart, about one in six. Novice, steady and expert must last longer with every watch. Choose
   numbers on some nights and check them on others (`FROM=5000`): with 60 nights, chance alone moves a count by 4.

## Rules

- **Zero wasm imports, no unsafe, no clock or random of the host.** The same night and buttons give the same state,
  picture and sound. The simulation has no floating point.
- **The rules never read what is only shown.** `World.events` tells the picture and the sound what happened. Reduced
  motion, the mute and the hand change nothing in `nwo_hash`.
- **An earlier self is its recording, with a little help.** It walks where it walked and strikes when it struck. A
  strike that once hit may wait for a target up to `RAISED_TICKS` and looks a little further. It decides nothing.
- **Each self keeps its number, colour and trail** everywhere: over its head, in the meter, on the result.
- **A link is somebody else's text.** Limit its length, check all of it before using any, and never put it on the page.
- **Nothing is allocated while a night is played.** Pools are fixed arrays whose lengths match the constants.
- Blood 0.0.19 does not let a slice from outside be written while the state is open for changes. `nwo_step` and
  `nwo_draw` therefore work in the state and copy the result out.
- **The numbers of `nwo_get`** are repeated in `docs/ABI.md`, `web/app.js` and `scripts/core.mjs`. Change all of them.
- The repository is public: no private data. Scratch files go in a temporary folder outside it.
