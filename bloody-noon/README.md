# Bloody Noon

> **You are a vampire. It is morning. Last until sunset.**

**This is a prototype.** It exists to answer one question before the game is built properly: is noon tense, and is the
morning never dull?

![Morning, before noon, noon and late afternoon in the same town](docs/screenshots/day.png)

A day takes two minutes. Shadows are long in the morning, almost gone at noon and long again before sunset. The
shadows on the screen are the rule itself: the same pass over the picture decides what is dark and what burns.

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | Keyboard | Gamepad |
|---|---|---|
| Move | Arrows or WASD | Left stick or d-pad |
| Leap and bite | Space, J or Z | Bottom, right or left button |
| Pause | P or Esc | Start |
| Start, go on, new town | Enter | Start or the bottom button |
| Same town again | R | |
| Sound | M | |

- **Blood is everything.** Hunger drains it slowly and the sun drains it fast. At zero you are ash.
- **The sun starts gently.** The longer you are in it, the hotter you get and the more it costs.
- **A bite feeds you and cools you down**, so you can cross the sun from one person to the next.
- **People cast shadows too**, and biting one takes that shade away. A parasol is the only shade that walks at noon.
- **Whoever sees a bite runs.**
- **Points:** 100 a bite, up to five times that in a chain, and 200 more for a bite in the sun. Seeing the sunset
  doubles everything.
- **Hide between bites.** Your cloak turns white after a bite and red again after three quarters of a second in the
  shade. A bite in a white cloak still feeds you, but it is worth 50 and does nothing for the chain.

## Build and test

Blood 0.0.19 and Node 22.2 or newer. No npm dependencies; the browser test needs Playwright and Chromium.

```sh
scripts/build.sh                  # web/bloody-noon.wasm, checked for zero imports
blood check && blood lint && blood test
node scripts/smoke.mjs            # same input same day, every day starts in the shade, memory, speed
node scripts/browser-test.mjs     # the page in headless Chromium; draws docs/screenshots/title.png
node scripts/capture-day.mjs      # draws docs/screenshots/day.png
```

The wasm is 49 KB (20 KB gzipped). In Node, a tick and its picture take about 0.4 ms together; a tick has 16.7.

## How hard it is

Five made-up players, 48 towns each, with `node scripts/bots.mjs` (under a minute):

| Player | Sees the sunset | Median points |
|---|---|---|
| Hides in the shade | 0% | 600 |
| Ignores the sun | 29% | 3,450 |
| Ignores the sun, but hides between bites | 15% | 11,200 |
| Careful | 42% | 7,250 |
| Takes risks for a chain | 33% | 7,850 |

They have perfect reflexes and no feelings, so they show the shape of a day, not whether it is fun.

All the tuning is in `game/types.blood`. `scripts/try.sh` compares settings without changing the file:

```sh
scripts/try.sh 24 careful,hunter "HUNGER=0.85" "HUNGER=0.95 SUN_HOT=5.5"
```

## What is still open

- **People have not played it enough.** Whether noon is tense or only frustrating is for them to say.
- **Is boldness paid right?** Running into the sun without fear and hiding only between bites makes about half as many
  points again as careful play, and sees the sunset about a third as often.
- **The careful player stands still** for more than half of the morning.
- **No touch controls**, and it is not in an arcade page yet: there is no `web/site-adapter.js`.
- **The sounds are made by the page.** In the finished game they belong in the Blood core.
