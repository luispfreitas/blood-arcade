# Bloody Noon

> **You are a vampire. It is morning. Last until sunset.**

![Morning, before noon, noon and late afternoon in the same town](docs/screenshots/day.png)

A day takes two minutes. Shadows are long in the morning, almost gone at noon and long again before sunset. The
shadows on the screen are the rule itself: the same pass over the picture decides what is dark and what burns.

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Move | Arrows or WASD | Left stick or d-pad | Left thumb, wherever it lands |
| Leap and bite | Space, J or Z | Bottom, right or left button | LEAP |
| Pause | P or Esc | Start | Pause button |
| Start, go on, new town | Enter or Space | Start or the bottom button | Buttons on the screen |
| Same town again | R, in the pause or after the day | Left button | Buttons on the screen |
| Sound | M | | Sound button |

- **Blood is everything.** Hunger drains it slowly and the sun drains it fast. At zero you are ash.
- **The sun starts gently.** The longer you are in it, the hotter you get and the more it costs.
- **A bite feeds you and cools you down**, so you can cross the sun from one person to the next.
- **People cast shadows too**, and biting one takes that shade away. A parasol is the only shade that walks at noon.
- **Whoever sees a bite runs.**
- **Points:** 100 a bite, up to five times that in a chain, and 200 more for a bite in the sun. Seeing the sunset
  doubles everything.
- **Hide between bites.** Your cloak turns white after a bite and red again after three quarters of a second in the
  shade. A bite in a white cloak still feeds you, but it is worth 50 and does nothing for the chain.

New players get short hints when they need them, each until they have done it once. Every screen names the controls you
used last. The day pauses when you leave the window, and the best day is kept in the browser.

![The same game by touch, on a phone on its side](docs/screenshots/touch.png)

By touch the controls sit beside or below the picture and never cover it. The picture is larger with the phone on its
side.

## Sound

The core makes all of it, so there are no sound files. The music follows the day: a sparse guitar in the morning, a
tune before noon, then only a clock, a bell at twelve, and back again until sunset. Your ears help you too: the hiss of
burning gets louder the more it costs, two soft notes say that the cloak is red again, and a heartbeat says that
your blood is low. Nothing hums in between.

## Build and test

Blood 0.0.19 and Node 22.2 or newer. No npm dependencies; the browser test needs Playwright and Chromium.

```sh
scripts/build.sh                  # web/bloody-noon.wasm, checked for zero imports
blood check && blood lint && blood test
node scripts/smoke.mjs            # same input same day, with and without sound; fair starts, memory, speed
node scripts/page-test.mjs        # layout, stick, gamepads, pacing and the sound buffer, without a browser
node scripts/browser-test.mjs     # the page in headless Chromium: keys, thumbs, gamepad and the arcade frame
node scripts/capture-day.mjs      # draws docs/screenshots/day.png
```

The browser test takes about half a minute. It also plays a whole day by touch, upright and on the side, with the pushes
of a day that a made-up player finished in the bare core, and expects the same points.

The wasm is 81 KB (30 KB gzipped). In Node, a tick with its picture and its sound takes about 0.5 ms; a tick has 16.7.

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

## In an arcade page

`web/site-adapter.js` registers the game as `bloody-noon` in `window.Arcade.carts`, as the
[root README](../README.md#in-an-arcade-page) describes. The best score is `lf_arcade_bloody_noon_best` in
`localStorage`. On its own the game keeps its sound setting in `lf_arcade_bloody_noon_muted`.

## What is still open

- **People have not played it enough.** Whether noon is tense or only frustrating is for them to say.
- **Is boldness paid right?** Running into the sun without fear and hiding only between bites makes about half as many
  points again as careful play, and sees the sunset about a third as often.
- **The careful player stands still** for about half of the day. Nine small changes to the tuning were tried. The only
  one that got it moving also cost it half of its sunsets, so the numbers stayed.
- **No real phone or gamepad has been tried**, only Chromium with made-up touches and pads. Safari and Firefox have not
  been tried either.
