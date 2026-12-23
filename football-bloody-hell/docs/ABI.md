# Football: Bloody Hell! — wasm ABI (v1)

The core is a freestanding `wasm32-unknown-unknown` Blood cdylib with **zero imports**, **zero
host capabilities** and **zero unsafe / FFI**. JavaScript allocates the frame and audio scratch
buffers once with `blood_alloc` and passes them as slices to `fbh_step`; Blood owns all game
state behind an opaque `u64` handle (`std.hot`). Calling `fbh_step` never allocates.

## Constants

| name | value |
|---|---:|
| `FRAME_W` × `FRAME_H` | 512 × 288 |
| `FRAME_WORDS` | 147456 (`FRAME_W * FRAME_H`) RGBA8888 pixels, 589824 bytes |
| pixel layout | little-endian `u32`: `R | G<<8 | B<<16 | 0xFF<<24` |
| `AUDIO_RATE` | 32768 Hz |
| `AUDIO_MAX_FRAMES` | 1024 stereo frames (4096 bytes; JS allocates 2048 `i16` samples) |
| normal `fbh_step` audio return | 546 or 547 frames (32768 / 60, fractional carried) |

## Exports

All functions are `@export("fbh_...")`. JS sees `u64` as BigInt; normalize hashes with
`BigInt.asUintN(64, x)`.

| export | signature (JS call) | meaning |
|---|---|---|
| `fbh_abi_version` | `() -> u32` | returns `1` |
| `fbh_create` | `() -> u64` | allocates one game, returns non-zero handle |
| `fbh_destroy` | `(handle: u64) -> u32` | frees handle, returns `1` |
| `fbh_reset` | `(handle: u64, seed: u32) -> u32` | full reset to title screen (1P, Normal, mute off), deterministic seed, returns `1` |
| `fbh_set_buttons` | `(handle: u64, mask: u32) -> u32` | stores the current held-button mask, returns it |
| `fbh_step` | `(handle: u64, framePtr: u32, frameWords: u32, audioPtr: u32, audioSamples: u32) -> u32` | advances exactly one 1/60 s tick; fills all frame words and writes stereo `i16` audio; returns audio frames written (0..1024) |
| `fbh_state_hash` | `(handle: u64) -> u64` | FNV-1a 64 of canonical simulation state (RNG, tick, phase, scores, clock, mode, difficulty, players, ball, pickups, meters, rage, particles/trails/commentary counters etc.; not frame/audio/handle/mute) |
| `fbh_start_match` | `(handle: u64, mode: u32, difficulty: u32) -> u32` | starts a fresh match directly from any phase (`mode`: 0 = 1P, 1 = 2P; `difficulty`: 0 Practice, 1 Normal, 2 Brutal), returns `1`; automation/tests convenience |
| `fbh_get_phase` | `(handle: u64) -> u32` | current screen/phase, see below |
| `fbh_get_score` | `(handle: u64, team: u32) -> u32` | team 0 = Vampire FC, team 1 = Plasma FC |
| `fbh_get_mode` | `(handle: u64) -> u32` | 0 = 1P, 1 = 2P |
| `fbh_get_difficulty` | `(handle: u64) -> u32` | 0 Practice, 1 Normal, 2 Brutal |
| `fbh_get_flags` | `(handle: u64) -> u32` | bit 0 muted, bit 1 rage active (either team), bit 2 golden goal / Blood Moon, bit 3 paused, bit 4 in a match (phases KICKOFF..GOLDEN_GOAL) |
| `fbh_get_clock` | `(handle: u64) -> u32` | match clock: elapsed ticks in the current half (0..2700), or golden-goal elapsed ticks |
| `fbh_get_team_blood` | `(handle: u64, team: u32) -> u32` | team's blood meter, 0..1000 (0 when not in a match) |
| `fbh_get_frame_count` | `(handle: u64) -> u32` | total ticks stepped since reset |

`fbh_step` slice parameters compile to `(ptr, len)` pairs in the wasm C ABI. The JS call above is
what the generated export expects (`handle, framePtr, FRAME_WORDS, audioPtr, AUDIO_MAX_SAMPLES;
u32` returns `u32`). Frame pixels are a `[u32]` slice; audio samples are `[i16]` interleaved stereo
(L, R, L, R, ...). `blood_alloc(size, 16)` and `blood_free(ptr, size)` are exported by the Blood
freestanding runtime. Recreate typed-array views after any `memory.grow`.

## Phases (`fbh_get_phase`)

| id | name | meaning |
|---:|---|---|
| 0 | `TITLE` | title screen + menu; simulation idle, ambient animation/audio runs |
| 1 | `KICKOFF` | short set-piece countdown after a goal / start of half / golden goal |
| 2 | `PLAY` | normal play |
| 3 | `GOAL` | goal celebration, hit-stop, score already incremented, then kickoff |
| 4 | `HALF_TIME` | half-time breather overlay, then second-half kickoff with sides swapped |
| 5 | `RESULT` | full-time / golden-goal result screen; Enter rematch, P/Esc title |
| 6 | `PAUSED` | paused during match; simulation frozen, pause overlay drawn |
| 7 | `GOLDEN_GOAL` | Blood Moon sudden death; next goal wins |

## Input bit layout (`fbh_set_buttons` mask)

The shell sends the full held mask every tick. The core detects press/release edges itself.

| bits | meaning |
|---|---|
| 0..3 | P1 direction: UP=1, DOWN=2, LEFT=4, RIGHT=8 |
| 4 | P1 SHOOT (hold to charge, release to shoot; Space / J) |
| 5 | P1 PASS / SWITCH (Z / K) |
| 6 | P1 TACKLE / BITE (X / L) |
| 7 | P1 RAGE / BLOODY HELL! (C) |
| 8 | P1 START / CONFIRM (Enter; in play also triggers RAGE if meter full) |
| 9 | PAUSE (P / Esc; toggles pause in a match, back to title on result) |
| 10 | MUTE (M; toggles mute; also a mute touch button may send it) |
| 11..14 | P2 direction: UP=1, DOWN=2, LEFT=4, RIGHT=8 (shifted by 11) |
| 15 | P2 SHOOT |
| 16 | P2 PASS / SWITCH |
| 17 | P2 TACKLE |
| 18 | P2 RAGE |
| 19 | P2 START / CONFIRM |
| 20..31 | reserved, must be 0 |

Shell key mapping:
- Menus / 1P: P1 bits from WASD **or** arrows, Space/J shoot, Z/K pass, X/L tackle, C rage,
  Enter start (confirm/rage), P/Esc pause, M mute.
- In 2P mode the shell treats arrows as P2 direction; WASD stays P1. Numpad 0 / Numpad Enter /
  Numpad5 = P2 shoot, Numpad 1 = P2 pass, Numpad 2 = P2 tackle, Numpad 3 = P2 rage, Numpad 4/6/8/5
  or arrows = P2 direction. Enter remains P1 start/confirm; in 2P PLAY Enter still triggers P1 rage.
- Touch overlay sends P1 bits plus pause (and mute via a small button).

Menu contract (`TITLE`):
- Items (Up/Down wrap): `0: KICK OFF - 1 PLAYER`, `1: KICK OFF - 2 PLAYERS`,
  `2: DIFFICULTY: <PRACTICE|NORMAL|BRUTAL>`.
- Enter on 0 starts 1P, Enter on 1 starts 2P, Enter on 2 cycles difficulty; Left/Right on item 2
  cycles difficulty in either direction.
- Default selection is item 0, so "PRESS ENTER TO KICK OFF" starts 1P Normal immediately.

Other transitions:
- `PAUSED`: P/Esc (PAUSE edge) or Enter (P1 START edge) resumes.
- `HALF_TIME`: auto-resumes after a short breather; Enter after the first ~30 ticks skips it.
- `RESULT`: P1 START (Enter) = instant rematch with same mode/difficulty and a fresh deterministic
  seed; PAUSE = back to title. P2 START also rematches.
- Goal disallowed outside `PLAY`/`GOLDEN_GOAL`; kickoff after every goal; first team to 5 goals
  ends the match early; tied at full time enters `GOLDEN_GOAL` under the Blood Moon.

## Build

From the repo root, with Blood 0.0.19 on `PATH`:

```sh
blood build --release --emit cdylib --target wasm32-unknown-unknown \
  football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm
```

`fbh_root(x: u64) -> u64 { x }` is the keep-alive root anchor for the export set. The committed
artifact `web/football-bloody-hell.wasm` is built with this command.
