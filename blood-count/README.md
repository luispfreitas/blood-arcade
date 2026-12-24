# Blood Count

> **Eight vampires. One floor. Outnumber them.**

A board duel for one player, against a court of vampires that ends with the Count. Split your thralls, jump over
theirs, and turn everyone you touch. Every opponent has a face, a voice, a waltz, and one habit that you can learn to
use.

![The title screen](docs/screenshots/title.png)

The rules, the opponents and their search, the picture and the sound are pure, safe **Blood 0.0.19**, compiled to one
WebAssembly file that imports nothing. The page round it is a little plain JavaScript.

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | Mouse | Keyboard | Gamepad | Touch |
|---|---|---|---|---|
| Pick a thrall, choose a square | Click both, or drag | Arrows or WASD, Enter or Space | Stick or d-pad, bottom button | Tap both, or drag |
| Put it down again | Click it | Esc, or Enter on it | Right button | Tap it |
| Take a move back | The button | U, Z or Backspace | Left button | The button |
| Pause | The button | P or Esc | Start | The button |
| Sound | In the menus | M | In the menus | In the menus |

- **Split** to a square next door, marked with a gold ring: the thrall stays, and a new one appears.
- **Jump** to a square two away, marked with a diamond: the thrall moves and leaves a hole.
- **Every enemy beside the landing square turns red.** The number on a mark says how many.
- Whoever cannot move loses the turn. When nobody can, the larger count wins. Whoever loses everyone loses the whole
  floor. Forty jumps in a row also end a match.

The first **Play** is a lesson of three moves with Grubb, the footman. It can be skipped, and it is under
**How to play** afterwards.

## The court

| | Opponent | Habit | How it shows |
|---|---|---|---|
| 1 | Grubb, the footman | Never jumps while he can split | He complains about his knees |
| 2 | Lady Morsel | Takes the most she can get now, and looks no further | Her one open eye |
| 3 | Dame Sabre | Always jumps when a jump can turn someone | She hardly thinks, and leaves holes |
| 4 | Sir Vane | Makes your last move in the mirror | "Snap." |
| 5 | The Huntsman | Does not see the two columns on the left | The patch, and where he looks |
| 6 | The Old Count | Looks less far with every move, until you turn five at once | His eyelids |
| 7 | The Countess | Must answer whoever has just turned hers, and anger makes her short-sighted | Two of her four eyes shut |
| 8 | The Count | Stops thinking when he trails by three, and grabs | His brows |

- **You see them think.** Squares light up as they are looked at, a dotted line shows the best idea so far, and beside
  the face are an eye for every move it looks ahead, the floors it has seen and the lead it expects.
- **Each defeat earns a whisper** about the habit. The third one says it outright.
- **My mistakes**, after a match, shows up to three moves that cost you two thralls or more, with a better one and the
  reason. You can play on from any of them for practice.
- Each opponent has a room of its own shape. Your largest win against each is kept, and added up they are your blood
  count.

![The Huntsman points at his move](docs/screenshots/match.png)
![My mistakes: what you did in red, a better move in gold](docs/screenshots/review.png)

The picture turns itself to fit: lying down on a desktop, standing up on an upright phone. Leaving the window pauses a
match. With reduced motion set in the system, nothing hops, sways or drips.

## Build and test

Blood 0.0.19 and Node 22.2 or newer. No npm dependencies; the browser test needs Playwright and Chromium.

```sh
scripts/build.sh                             # web/blood-count.wasm, checked for zero imports
blood check && blood lint && blood test      # rules, search, habits, the order of the ladder, lesson, review, words
node scripts/smoke.mjs                       # same input same game, memory, time per tick, sound, the record
node scripts/browser-test.mjs                # the page in headless Chromium: desktop, phone sizes, gamepad, arcade
node scripts/capture.mjs                     # draws docs/screenshots/
```

The wasm is 263 KB (92 KB gzipped). In Node on a desktop computer, a tick with its picture and sound takes about
0.3 ms while an opponent thinks, and 99% of them take less than 1. A tick has 16.7. The search is spread over the
ticks by counting positions, never by the clock, so the same moves get the same answers on any computer.

## How the opponents differ

Measured with `node scripts/bots.mjs`: matches between the opponents themselves and five made-up players. The players
are the same search without a habit. They look one to three moves ahead and misjudge every move by up to 2, 4 or 6
thralls.

**How often a made-up player wins**, 200 matches each, in the opponent's room, moving first:

| | Careless | Beginner | Casual | Careful | Sharp |
|---|---|---|---|---|---|
| Grubb | 27% | 58% | 76% | 93% | 99% |
| Lady Morsel | 3% | 13% | 66% | 91% | 98% |
| Dame Sabre | 2% | 14% | 32% | 68% | 91% |
| Sir Vane | 2% | 2% | 24% | 38% | 83% |
| The Huntsman | 0% | 2% | 16% | 33% | 71% |
| The Old Count | 0% | 1% | 8% | 31% | 59% |
| The Countess | 0% | 1% | 3% | 18% | 49% |
| The Count | 0% | 0% | 2% | 5% | 19% |

**How they play**, against the careful player, 60 matches each. "Answers" are moves beside the square where the player
has just landed:

| | Jumps | Moves that turn someone | On the two left columns | Answers | Positions per move |
|---|---|---|---|---|---|
| Grubb | **13%** | 52% | 30% | 7% | 6 |
| Lady Morsel | 43% | 82% | 27% | 29% | 28 |
| Dame Sabre | **93%** | 92% | 26% | 38% | 1,226 |
| Sir Vane | 40% | 74% | 30% | 24% | 123 |
| The Huntsman | 35% | 82% | **11%** | 34% | 1,222 |
| The Old Count | 44% | 84% | 27% | 35% | 423 |
| The Countess | 45% | 81% | 27% | **45%** | 2,217 |
| The Count | 40% | 80% | 27% | 39% | 18,022 |

**What it is worth to know an opponent**, 60 matches each. Both players of a pair look equally far, but one knows the
answer that will come instead of fearing the best one:

| | Casual | Casual, knows | Strong | Strong, knows |
|---|---|---|---|---|
| Grubb | 73% | 95% | 98% | 100% |
| Lady Morsel | 68% | 57% | 98% | 100% |
| Dame Sabre | 33% | 35% | 100% | 100% |
| Sir Vane | 23% | 38% | 77% | 95% |
| The Huntsman | 15% | 22% | 87% | 95% |
| The Old Count | 8% | 10% | 82% | 92% |
| The Countess | 3% | 7% | 67% | 92% |
| The Count | 3% | 0% | 43% | 73% |

Knowing pays for a strong player. For the casual one it hardly shows above Sir Vane: misjudging by up to four thralls
drowns it out. With 60 matches, differences under about fifteen points may be chance.

In matches between themselves, whoever stands three steps higher wins more often, and a test checks it. Closer
neighbours are less clear: the Old Count and the Huntsman are even, and Dame Sabre only just beats Lady Morsel.

## What is still open

- **People have not played it yet.** Whether the opponents are fun to read, and whether the ladder climbs at the right
  speed for a person, is for them to say. The upper half may be steep.
- **Nobody has listened to it.** The levels and the spectrum were measured; whether the voices are charming or
  tiresome was not.
- **No real phone has run it**, only headless Chromium at phone sizes with touch events.
- **Dame Sabre's matches are long**, about 70 moves each against 40 for the others, because jumps do not fill the
  floor. She moves faster to make up for it.
