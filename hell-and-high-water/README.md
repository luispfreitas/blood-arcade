# Hell & High Water

> **The valley burns. Bring the lake to it until the rain comes.**

![The title screen, with the computer pilot at work behind it](docs/screenshots/title.png)

Fly a water-bomber helicopter over a burning night valley. Every pixel of fire and water is simulated: the flames you
see are what sets the next tree alight, and the water you drop runs downhill, soaks what it passes and turns to steam.

![Filling the bucket, dropping it on a fire, saving people from a roof, and the rain at dawn](docs/screenshots/night.png)

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Fly, choose | Arrows or WASD | Left stick or d-pad | Arrows |
| Drop water, start | Space, J, Z or X | Any of the four buttons, shoulders or triggers | DROP |
| Pause | P or Esc | Start | II |
| Sound | M | In the menus | In the menus |

`LEARN TO FLY` on the title teaches all of it in about a minute, by doing it.

- **A night lasts three minutes.** Then it rains, and what still stands counts: the forest, nine houses, eighteen people.
- **Hang the bucket in the lake** and it fills with the lake's own water. A full bucket makes you slower.
- **The water keeps moving the way you fly**, so let it go before you are over the fire. Dropped along the fire, a
  bucket goes further than on one spot.
- **Soaked trees shine blue** and do not burn until they are dry. That is how you make a firebreak.
- **Embers fly with the wind** and start new fires behind your back. The wind turns, and grows towards the end.
- **Lightning strikes** the forest, and sooner when hardly anything burns.
- **When a house burns, its people climb onto the roof.** Put it out, or hang the bucket next to them and they are safe.
  A house is lost when the bar over it runs out.
- **Stay out of the flames.** If the engine gets too hot, the pilot pulls up and lets the water go.
- **99 valleys**, each always the same: its hills, its houses, its winds and its first lightning. The best points are
  kept for each on your device.

## How it is made

Everything is [Blood](https://blood-lang.org) 0.0.19: the simulation, the rules, the picture, the menus, the sound and
the computer pilot on the title. It compiles to one WebAssembly file that imports nothing. The JavaScript in `web/`
loads it, copies its picture to a canvas, plays its samples and passes on the buttons.

```sh
scripts/build.sh                  # web/hell-and-high-water.wasm, checked for zero imports
blood check && blood lint && blood test
node scripts/smoke.mjs            # same presses same night, memory, speed, loudness
node scripts/browser-test.mjs     # the page in headless Chromium: keys, touch, gamepad, a whole night, the arcade
node scripts/gamepad-test.mjs     # what made-up gamepads press
node scripts/pacing-test.mjs      # even speed on displays from 30 to 240 Hz
node scripts/audio-test.mjs       # no gaps in the sound under realistic timing
node scripts/capture.mjs          # draws docs/screenshots
```

Node 22.2 or newer, no npm dependencies. The browser test needs Playwright and Chromium.

The wasm file is 167 kB, 66 kB as a gzip. Measured in Node on one desktop computer, over a night: one tick with its
sound takes 0.5 ms (95% under 0.6 ms) and one picture 1.1 ms (95% under 1.3 ms), of the 16.7 ms of a 60 Hz display.
Memory stays at 11.2 MiB.

## How hard it is

Made-up players, 24 valleys each, with `node scripts/bots.mjs`. Medians, with the worst and the best tenth:

| Player | Houses lost, of 9 | Nights without a loss | Houses that burned | People saved, of 18 | Forest left | Points |
|---|---|---|---|---|---|---|
| Nobody | 6 (3-9) | 0% | 9 | 6 | 10% (4-26) | 7,736 (790-13,056) |
| Random | 5 (3-7) | 0% | 9 | 8 | 19% (9-31) | 9,969 (5,164-15,940) |
| Careless | 3 (0-7) | 13% | 7 | 12 | 33% (17-58) | 16,460 (5,697-21,275) |
| Fair | 1 (0-3) | 50% | 7 | 18 | 30% (11-55) | 20,043 (13,179-23,513) |
| Good | 0 (0-4) | 63% | 7 | 18 | 36% (19-58) | 21,227 (14,288-23,835) |

So a careless pilot loses houses on almost every night, and even a good one sees most houses catch fire. *Fair* and
*good* are close to each other: with 24 valleys, the gap between them is within what chance can do. Valleys differ a
lot, so points only compare within one valley.

They are written in Blood too (`game/pilot.blood`). *Random* throws full buckets anywhere. *Careless* flies to the
nearest flames, looks up every three quarters of a second, misses by up to 26 cells and forgets that water flies on.
*Fair* thinks of the houses first and aims ahead. *Good* also makes a plan, spreads the water along the fire and takes
people off roofs. All of them press buttons without ever getting tired or surprised, so they show the shape of a night,
not whether it is fun.

All the tuning is in `game/types.blood`. `scripts/try.sh` compares settings without changing the file:

```sh
scripts/try.sh 12 2,4 "BUCKET=420" "BUCKET=560 WIND_STORM=0.5"
```

## What is still open

- **No person has tested it.** Whether it is fun, whether the lesson is clear and whether three minutes are right is
  for people to say.
- **Real phones have not been tried**, only phone sizes and touches in headless Chromium.
- **One helicopter.** A second one, for two players, is the next idea.
