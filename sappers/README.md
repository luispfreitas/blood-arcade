# Sappers

> **Two miners. One cavern. It keeps its scars.**

A duel on one screen: blast tunnels, swing on a hook and bring the ceiling down on each other, best of five, in a
cavern that keeps every hole from round to round. After nine seconds the magma rises and ends the hiding.

![The busiest moments of rounds 1, 2, 4 and 5 of one match: a narrow cavern becomes bridges over magma](docs/screenshots/match.png)

One player against the computer (easy, normal or hard), or two players on one keyboard or on gamepads. **Learn to
play** on the title teaches the rules one at a time. No person has tested the game yet: see
[what is still open](#what-is-still-open).

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | One player | Player 1 of two | Player 2 of two | Gamepad | Touch |
|---|---|---|---|---|---|
| Move and aim | Arrows or WASD | WASD | Arrows | Left stick or d-pad | The round pad |
| Jump and hook | Space, Z or J | F | K or , | Bottom button or left shoulder | Jump |
| Fire and dig | X or K | G | L or . | Left or right button, right shoulder | Fire |

Enter starts, P or Esc pauses and M turns the sound off. On a gamepad Start does the first two. No number pad is
needed. With one gamepad and two players, the gamepad is player 2. Touch is for one player.

- **Aim** in eight directions with the buttons that move.
- **Jump**, and hold the jump button in the air for the **hook**. It catches earth, stone and planks and pulls you up;
  let go to swing off. It also gives the rival a tug.
- **Fire** next to earth is the **pickaxe**: hold it to dig on.
- **Tap fire** with room in front of you for a **bomb**. It flies in an arc, and shakes loose the earth above it.
- **Hold fire**, then let go for a **drill**. It bores through earth, bounces off stone and never hurts whoever shot it.
- **Earth falls when nothing holds it.** A little rubble does nothing, a lot of it on your head does. A
  blast shakes earth loose but not stone.
- **Two blows and you are out.** The first one takes the helmet and leaves you a moment of safety.
- **The magma** throws up whoever touches it and counts as a blow. It starts higher in every round.
- If both miners go within half a second, nobody gets the round.

The game keeps the level, the sound setting and the most wins in a row against each level in the browser.

## Build and test

Blood 0.0.19 and Node 22.2 or newer. No npm dependencies; the browser test needs Playwright and Chromium.

```sh
scripts/build.sh                  # web/sappers.wasm, checked for zero imports
blood check && blood lint && blood test
node scripts/smoke.mjs            # same input same match, mirrored caverns, menus, lessons, sound, memory, speed
node scripts/browser-test.mjs     # the page in headless Chromium: keys, gamepads, touch, phone sizes, the arcade
node scripts/bots.mjs             # matches between computer players
node scripts/capture.mjs          # draws docs/screenshots/
```

All rules, the picture, the sound and the computer player are Blood. The page only passes on buttons, copies the
picture to a canvas and plays the samples.

The wasm is 153 KB (60 KB gzipped). In Node, a tick with its sound takes 0.04 ms and its picture 0.5 ms; the slowest of
each took under 3 ms, with up to 15,600 cells of rubble in the air. A tick has 16.7.

## What the computer players show

Matches won out of 100, half of them from each side:

| | | |
|---|---|---|
| Easy 58 | against 42 | a made-up beginner, who walks and digs towards the rival and throws roughly that way, half a second late |
| Normal 88 | against 12 | the same beginner |
| Normal 86 | against 14 | easy |
| Hard 77 | against 23 | normal |
| Normal 92 | against 8 | one who digs in and hides until the magma comes |

- **Neither side has an edge.** Over 2,100 matches of equals (`node scripts/bots.mjs 1000 hard:hard`, 600 of
  `normal:normal`, 500 of `easy:easy`) the left side took 4,389 rounds and the right one 4,326: 50.4% to 49.6%, which
  is within chance. About one round in ten goes to nobody.
- **No round stalls.** All 9,710 rounds were over within 25.1 seconds, thanks to the magma. Half of them last up to 7.5
  seconds between hard players, 9.7 between normal and 14.6 between easy ones.
- **The cavern opens up**: 32% of it is air in round one, 56 to 60% in round five.

All the tuning is in `game/types.blood`. `scripts/try.sh` compares settings without changing the file:

```sh
scripts/try.sh 40 normal:normal "RELOAD=40" "RELOAD=40 MAGMA_WAIT=600"
```

## What is still open

- **No person has played it.** Computer players show how long a round is and who wins, not whether it is fun, whether
  the hook feels good, or whether a beginner finds the easy level easy.
- **Rounds between computer players are short**: half of them end within ten seconds, often before the magma
  counts. People aim worse and may need longer. `RELOAD`, `BLAST_HURT` and `MAGMA_WAIT` are the ones to turn.
- **The roof decides little so far.** About 8 of 100 blows between computer players are rubble. They hardly plan for it;
  people may, and `PELT_MOST` and `ARCH_DEEP` make it count for more.
- **Real phones and gamepads have not been tried**, only made-up ones in headless Chromium. On a small phone held
  sideways the picture is about 420 pixels wide, so the miners are small.
- **Nobody has listened to the sound.** The tests check that it is there, how loud it is and that it does not clip.
- **The computer player sometimes walks into the magma** or its own bomb: whoever stands still still gets about one
  round in nine against the hard one.
