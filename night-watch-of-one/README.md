# Night Watch of One

> **Hold the heart until dawn. Your only help is you.**

![The same second of one night in watches 1, 2, 4 and 6: the heart has stopped in the first two, is nearly empty in the fourth and beats on in the sixth](docs/screenshots/night.png)

*The same second of one night in watches 1, 2, 4 and 6.*

A night lasts thirty seconds, and creatures come for the heart from more sides than one person can cover. When it is
over the clock rewinds. The same creatures come again, your first self fights again just as you did, and you take
another side. You get six watches, so in the last one there are six of you.

Rules, picture, sound, links and made-up players are written in [Blood](https://blood-lang.org) 0.0.19 and compiled to
one WebAssembly file that imports nothing. The page round it is plain JavaScript.

**No person has tested it yet.** Everything below was measured by programs.

## Play

```sh
python3 -m http.server 8080 --directory web
# http://localhost:8080/
```

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Move | Arrows or WASD | Left stick or d-pad | D-pad |
| Strike | Space or J | Bottom or left button | STRIKE |
| Dash | X, Z, K or L | Right or top button | DASH |
| Rewind, once the heart has stopped | Enter | Start | START |
| Pause | Esc or P | Start or Back | II |
| Sound | M | | SOUND |
| Copy a replay, a relay | C, R | | Buttons beside the game |

| ![Title screen](docs/screenshots/title.png) | ![Result of a held night: how long the heart beat in each of six watches](docs/screenshots/result.png) |
|---|---|

LEARN TO PLAY on the title teaches the rules in two short watches.

- **Leeches** come in packs, latch on to the heart, drink and drop off. Meet them far out: close to the heart they
  spread and run. **Hounds** hunt whoever is standing. A **ghoul** is too tough for one of you.
- **A blow that hits nothing** takes twice as long to recover from. The ring at your feet is grey until you can strike.
- **Earlier selves** walk where you walked and strike when you struck, with a little help in aiming. They can be
  knocked down, and then they lie there for ten seconds unless you go and lift them.
- **The line at the bottom is the night.** Red marks are packs that got through last time. Stand there next.
- **When the heart stops** you can fight on, because this self will be there in the next watch, or rewind at once.
- **Score:** a held night is worth 100 for each watch you did not need plus 100, and the blood left in percent. A lost
  one is worth the seconds the heart lasted.

Everyone gets the same night on the same day, and left and right on the title lead to earlier ones. The page remembers
your best for each night.

![Six watchers round the heart, each with a number and a colour](docs/screenshots/sixth-watch.png)

## Links

- A **replay** link shows your whole night.
- A **relay** link hands your first three watches to a friend, who fights the other three beside them.

The night is in the part of the address after `#`, so nothing is sent to a server. A link holds the buttons of every
tick and the version of the rules; the game fights the night again from them. It refuses links that are too long,
damaged or made with other rules, and says which. A watch takes 28 to 190 bytes. The longest of 24 replays had 1,521
letters and the longest relay 784; the limit is 6,000.

## Do earlier selves help?

That was the question to answer first. Six made-up players, 300 nights each, with `FROM=5000 node scripts/bots.mjs 300`
(about half a minute). They know only what a person sees: the creatures on the screen, and which packs got through last
time.

| Player | Nights held | Seconds the heart beats, watch 1 to 6 |
|---|---|---|
| Careless: runs about and strikes at random | 0% | 8.3, 8.7, 9.1, 9.5, 10.0, 10.5 |
| Camper: stands at the heart, strikes what comes near | 17% | 9.2, 11.8, 15.5, 16.6, 19.9, 22.9 |
| Masher: stands at the heart, strikes without looking | 17% | 9.1, 11.2, 14.8, 16.1, 19.0, 22.6 |
| Novice: runs to the nearest creature, strikes late | 84% | 11.6, 15.7, 20.6, 24.8, 27.7, 29.1 |
| Steady: goes where the heart needs it | 93% | 13.4, 19.0, 23.2, 26.1, 28.5, 29.6 |
| Expert: the same with quick hands | 99.7% | 15.0, 21.6, 25.6, 29.0, 29.9, 30.0 |

- **It is the earlier selves that hold the night, not a player who learns.** With nobody playing, the selves on the
  tape hold about as long as the watch before: 13.8, 19.2, 23.3, 26.1 and 28.4 seconds for steady.
- **Take their work away and it is lost.** If the strikes that hit are not repeated, novice, steady and expert hold
  none of 60 nights.
- **The help in aiming matters.** If they strike only at the recorded moment and reach no further than their blade,
  the three hold 2, 3 and 7 of 60.
- Nobody holds a night in the first two watches. Novice and steady mostly need five or six, expert four.
- **Standing still used to pay.** Under the first rules camper held 40% of these nights and masher 74%. Three rules
  changed that: leeches run once they have spread, a miss takes longer to recover from, and a fallen self needs you.
  The numbers were chosen on other nights than the ones in the table.

Made-up players have no nerves and no fun. They show that the idea works, not that the game is good.

## Build and test

Blood 0.0.19 and Node 22.2 or newer. No npm dependencies; the browser test needs Playwright and Chromium.

```sh
scripts/build.sh                  # web/night-watch-of-one.wasm, checked for zero imports
blood check && blood lint && blood test
node scripts/smoke.mjs            # same input same result, memory, speed, 1,500 days, links and broken links
node scripts/page-test.mjs        # gamepads, and where the touch controls go
node scripts/pacing-test.mjs      # even speed from 30 to 240 Hz
node scripts/audio-test.mjs       # the sound queue
node scripts/browser-test.mjs     # the page in headless Chromium, on desktop, phone and tablet sizes
```

The wasm is 192 KB, 69 KB gzipped. In Node on the computer it was made on, a tick takes 0.04 ms and a picture 0.16 ms
(medians); there are 16.7 ms for both. Memory stays at 2.7 MiB through a whole night.

```sh
FROM=5000 node scripts/bots.mjs 300                                  # the table above
scripts/try.sh 60 novice,steady "" "RAISED_TICKS=0" "LEECH=200"      # fewer nights, with other rules
node scripts/pictures.mjs /tmp/pictures                              # every screen and many moments, to look at
node scripts/capture-docs.mjs                                        # the pictures on this page
```

[AGENTS.md](AGENTS.md) says what goes where and what to do after changing a rule. [docs/ABI.md](docs/ABI.md) lists what
the page and the core say to each other.

## What is still open

- **People have not played it.** Whether six watches are gripping or tiring, how hard they are and whether the lesson is
  clear is for them to say.
- **Standing at the heart still holds one night in six**, nearly always in the last watch.
- **Real phones, gamepads and loudspeakers.** The browser test uses screen sizes, made-up fingers and a made-up
  gamepad. Nobody has listened to the music.
- **Very small phones held sideways** (568 x 320) have no room beside the picture, so the controls lie over its edges
  and over a little of the result.
- **It is not in an arcade page yet.** `web/site-adapter.js` is ready and tested in a page made for the test.
