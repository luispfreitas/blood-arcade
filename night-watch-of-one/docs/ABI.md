# Night Watch of One — what the page and the core say to each other (v1)

`web/night-watch-of-one.wasm` is pure, safe Blood 0.0.19 for `wasm32-unknown-unknown`, with **zero imports**. The page
allocates three buffers once with `blood_alloc`, creates one game and then calls `nwo_step` sixty times a second and
`nwo_draw` once per picture shown. The core keeps everything else, and allocates nothing while a night is played.

| | |
|---|---|
| Picture | 384 x 216 pixels, one little-endian `u32` each: `R \| G << 8 \| B << 16 \| 255 << 24` |
| Sound | stereo `i16` at 32768 Hz; 546 or 547 frames per step, 32768 in any 60 steps |
| Link text | ASCII, at most 6000 letters |
| Time | one step is 1/60 s; a watch is 1800 steps, a watch of the lesson 960 |

## From the Blood runtime

| Export | |
|---|---|
| `memory` | May grow while a game is created or a link is opened, so look at `memory.buffer` again after a call. |
| `__wasm_call_ctors()` | Call it once after instantiation, if it is there. |
| `blood_alloc(bytes, align) -> pointer` | Memory for the page. The size is in bytes; the lengths below are in **elements**. |

## Exports

Handles and hashes are `u64`, which JavaScript sees as signed BigInts. Pass a handle back as it came. A wrong one traps.

| Export | |
|---|---|
| `nwo_abi() -> 1` | The version of this list. |
| `nwo_create() -> handle` | A new game, on the title. |
| `nwo_set_date(handle, year, month, day) -> night` | The player's day, 1 to 12 and 1 to 31. Days outside 2000 to 2099 become the nearest inside. |
| `nwo_set_best(handle, score) -> score` | The best score of the night on the title (`NIGHT` below). Tell it again whenever that changes. |
| `nwo_set_learned(handle, 0 or 1)` | Whether the player has been through the lesson or a night. If not, the title begins on LEARN TO PLAY. |
| `nwo_set_muted(handle, 0 or 1)` | Muted steps write silence. |
| `nwo_set_still(handle, 0 or 1)` | Reduced motion: no shaking, flashing or pulsing. The rules do not notice. |
| `nwo_set_hand(handle, hand)` | 0 keyboard, 1 gamepad, 2 touch. Changes only the buttons that the texts name. |
| `nwo_step(handle, buttons, audio, samples) -> frames` | Plays one tick with these buttons held and writes its sound. 2048 samples are enough. |
| `nwo_draw(handle, frame, pixels) -> 0 or 1` | Draws. `pixels` must be 82944. |
| `nwo_pause(handle) -> 0 or 1` | Pauses a watch under way, because the player has left. Says whether it is paused now. |
| `nwo_open(handle, text, length) -> answer` | Opens the text of a link, without the `#`. |
| `nwo_link(handle, 0 or 1, text, room) -> length` | Writes a replay (0) or a relay (1). 0 if there is nothing to send now. |
| `nwo_get(handle, what) -> number` | See below. |
| `nwo_hash(handle) -> hash` | Everything the rules know at this tick, in one number. |
| `nwo_sums(handle) -> hash` | Fights every watch on the tape again and sums them up. |
| `nwo_try(handle, night, watch, player, seed)` | A made-up player fights one watch, after those before it. For the scripts. |
| `nwo_think(handle, player) -> buttons` | What a made-up player would press now. For the scripts. |

Players: 0 idler, 1 careless, 2 camper, 3 novice, 4 steady, 5 expert, 6 masher (see `game/bot.blood`).

## Buttons

Up 1, down 2, left 4, right 8, strike 16, dash 32, start 64, back 128. They are the buttons *held*; the core finds the
presses. Start pauses while the heart beats, and leaves the watch once it has stopped. Back pauses, goes on from the
pause, and leads from a result to the title.

## Numbers of `nwo_get`

| What | |
|---|---|
| 0 `PHASE` | 0 title, 1 ready, 2 watch, 3 lost, 4 rewind, 5 dawn, 6 result, 7 paused, 8 welcome (a link is open) |
| 1 `MODE` | 0 own night, 1 relay, 2 replay, 3 lesson |
| 2 `NIGHT` | Days since 1 January 2000. The lesson is 4294967295. |
| 3 `TODAY` | The night of `nwo_set_date` |
| 4 `SCORE` | Held: 100 for each watch not needed plus one, and the share of blood left, 0 to 99. Lost: the seconds the heart lasted. |
| 5, 6 `BEST`, `IS_BEST` | The best score of this night, and whether the last one beat it |
| 7 `HAS_LEARNED` | 1 after the lesson or a night |
| 8 `COUNT` | Watches on the tape |
| 9, 10 `REPLAY`, `RELAY` | Watches that such a link would hold now, or 0 |
| 11, 12 `MENU`, `SINCE` | The line chosen, and the ticks since the phase began |
| 13 to 16 | `TICK`, `WATCH` (from 0), `BLOOD` (0 to 1800) and `STOPPED`, the tick in which the heart stopped, or 0 |
| 17 `LEFT_OUT` | Creatures without room in the pool: always 0 |
| 18 `PACKS` | Packs in this night |
| 30 to 35, 40 to 45 | Kills and falls of each fighter in this watch |
| 50 to 55 | The tick in which the heart stopped in each watch on the tape, or 0 |
| 100 to 139, 200 to 239 | What each pack drank in this watch, and how many creatures it has |

## Links

The text after `#` in the address is `replay=` or `relay=` and then, in base64url:

| Byte | |
|---|---|
| 0 | `RULES`, the version of the rules (`game/link.blood`) |
| 1 | Bit 0: relay. Bit 1: the first three watches were a friend's. Upper four bits: watches. |
| 2 to 4 | The night |
| 5 to 8 | A checksum over all the other bytes |
| 9 and on | The buttons of every tick, arithmetic-coded with odds that both sides learn on the way |

A link holds buttons and nothing else. What came of them is found out by fighting the night again, so a link cannot
claim a score that was not played.

`nwo_open` answers 0 if the text is no link, 1 if it is open, 2 if it was made with other rules, 3 if it is damaged
and 4 if it is too long. It looks at the length first and at everything else before it touches the night on the tape.
After 2, 3 and 4 the game is on its title and says why.
