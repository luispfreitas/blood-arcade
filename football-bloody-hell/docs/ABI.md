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
| pixel layout | little-endian `u32`: `R \| G<<8 \| B<<16 \| 0xFF<<24` (all alpha bytes 255) |
| `AUDIO_RATE` | 32768 Hz |
| `AUDIO_MAX_FRAMES` | 1024 stereo frames (4096 bytes; JS allocates 2048 `i16` samples) |
| normal `fbh_step` audio return | 546 or 547 frames every tick; within a reset epoch (from `fbh_reset` onward, across matches/rematches/pause/mute) any 60 consecutive ticks sum to exactly 32768 frames. `fbh_reset` restarts the cadence at 0, so a window straddling `fbh_reset` is not guaranteed to sum to 32768 |
| `HALF_TICKS` | 2700 (45 s at 60 ticks/s) |
| `KICKOFF_TICKS` | 75 (1.25 s) |
| `GOAL_TICKS` | 120 (2 s celebration) |
| `HALF_TIME_TICKS` | 180 (3 s breather), skippable by confirm after `HALF_TIME_SKIP_AFTER = 30` ticks |
| `RESULT_SKIP_AFTER` | 45 (0.75 s): the result screen ignores presses for this long, because they were meant for the match |
| `RAGE_TICKS` | 360 (6 s), ticks down only during `PLAY` / `GOLDEN_GOAL` |
| `FIRST_TO` | 5 goals ends the match early |
| `BLOOD_MAX` | 1000 |

## Runtime exports (provided by the Blood freestanding runtime)

| export | signature | meaning |
|---|---|---|
| `memory` | WebAssembly.Memory | linear memory; may grow during `fbh_create` / `blood_alloc`, never during `fbh_step` |
| `__wasm_call_ctors` | `() -> void` | call once after instantiation (if present) |
| `blood_alloc` | `(bytes: u32, align: u32) -> u32` | allocate host-owned scratch memory (`0` on failure) |
| `blood_free` | `(ptr: u32, bytes: u32) -> void` | free it |

`blood_alloc` sizes are **bytes**; wasm slice lengths (`frameWords`, `audioSamples`) are **element
counts**, not bytes. Allocate frame + audio buffers and call `fbh_create` first, then create
typed-array views from the final `memory.buffer`; refresh views whenever `memory.buffer` changes.

## Game exports

All game functions are `@export("fbh_...")`. JS sees `u64` values (handles, hashes) as **signed**
BigInts: pass a handle back unchanged; normalize hashes with `BigInt.asUintN(64, x)`. Passing an
invalid, stale or double-destroyed handle traps (`unreachable`); callers must not do that.

| export | signature (JS call) | meaning |
|---|---|---|
| `fbh_abi_version` | `() -> u32` | returns `1` |
| `fbh_create` | `() -> u64` | allocates one game initialized like `fbh_reset(handle, 0)`, returns non-zero handle |
| `fbh_destroy` | `(handle: u64) -> u32` | frees handle, returns `1` |
| `fbh_reset` | `(handle: u64, seed: u32) -> u32` | full reset to title (1P, Normal, mute off, reduced motion off, all controls keyboard, seed stored, match serial 0, frame count 0, audio carry 0), returns `1` |
| `fbh_set_buttons` | `(handle: u64, mask: u32) -> u32` | latches the held-button mask for the next step (`mask & 0xFFFFF`), returns the masked value. Does **not** consume edges |
| `fbh_step` | `(handle: u64, framePtr: u32, frameWords: u32, audioPtr: u32, audioSamples: u32) -> u32` | advances exactly one 1/60 s tick; fills all frame words and writes stereo `i16` audio; returns audio frames written (0..1024) |
| `fbh_state_hash` | `(handle: u64) -> u64` | canonical FNV-1a-style 64-bit word-mixing hash (see below) |
| `fbh_start_match` | `(handle: u64, mode: u32, difficulty: u32) -> u32` | starts a fresh match from any phase (`mode`: 0 = 1P, 1 = 2P; `difficulty`: 0 Practice, 1 Normal, 2 Brutal); invalid args return `0` and change nothing; valid returns `1` |
| `fbh_set_muted` | `(handle: u64, muted: u32) -> u32` | sets mute (`0`/`1`) in any phase, returns effective value (0/1); no effect on state hash |
| `fbh_set_reduced_motion` | `(handle: u64, reduced: u32) -> u32` | sets reduced motion (`0`/`1`) in any phase, returns effective value (0/1); changes only the picture (below), no effect on state hash or audio |
| `fbh_set_controls` | `(handle: u64, alone: u32, first: u32, second: u32) -> u32` | what the players have in hand, in any phase: 0 keyboard, 1 gamepad, 2 touch; returns `1`, or `0` for any other value without changing anything; changes only the texts on the menu screens (below), no effect on state hash or audio |
| `fbh_set_difficulty` | `(handle: u64, difficulty: u32) -> u32` | sets difficulty in `TITLE` (`0..2`), updates the menu row; returns `1` on success, `0` if rejected (wrong phase or value > 2) without changing state |
| `fbh_get_phase` | `(handle: u64) -> u32` | current screen/phase, see below |
| `fbh_get_score` | `(handle: u64, team: u32) -> u32` | team 0 = Vampire FC, team 1 = Plasma FC; invalid team returns 0 |
| `fbh_get_mode` | `(handle: u64) -> u32` | 0 = 1P, 1 = 2P |
| `fbh_get_difficulty` | `(handle: u64) -> u32` | 0 Practice, 1 Normal, 2 Brutal |
| `fbh_get_flags` | `(handle: u64) -> u32` | bit 0 muted, bit 1 rage active (either team), bit 2 golden goal / Blood Moon, bit 3 paused, bit 4 in a match (phases KICKOFF, PLAY, GOAL, HALF_TIME, PAUSED, GOLDEN_GOAL), bit 5 reduced motion |
| `fbh_get_clock` | `(handle: u64) -> u32` | current-half elapsed ticks (0..2700), frozen in KICKOFF/GOAL/PAUSED/HALF_TIME and during a hit stop; golden-goal elapsed ticks during golden play (no cap) |
| `fbh_get_team_blood` | `(handle: u64, team: u32) -> u32` | team blood meter 0..1000 (0 outside a match / invalid team) |
| `fbh_get_frame_count` | `(handle: u64) -> u32` | total ticks stepped since `fbh_reset` (not reset by `fbh_start_match`; wraps only after 2^32 ticks) |

Clarification for `fbh_set_difficulty`: returns `1` when applied (TITLE, difficulty 0..2), `0`
otherwise without changing state. The shell reads `fbh_get_difficulty` after calling it.

Reduced motion: nothing on screen moves, blinks or pulses unless the match itself does. There is no
screen shake, white hit flash, crowd flicker, heartbeat pulse or flying bats, a goal glows slowly
instead of flashing, the scorers hold their arms up instead of hopping, a full meter's ring does not
flare and the countdown in the last ten seconds of a half does not flash. Players, the Heart, its trail,
particles, timers and the rage tint are drawn as usual, and the game plays exactly the same. The shell sets
it from `prefers-reduced-motion` on load and whenever that setting changes; there is no button bit for it.

Controls: TITLE, HALF_TIME, PAUSED and RESULT name the buttons of what is in hand. `alone` is what player 1 uses in a
match for one, and for the prompt on TITLE; `first` and `second` are what each player has in a match for two, or would
have if the title's highlighted row starts one. Gamepad buttons are drawn as four dots with one lit, because their
letters differ from pad to pad. Everything keyboard is the default. The input bits mean the same whatever is set. The
shell keeps it up to date: the last thing that player 1 used counts, touch only while the touch controls are on
screen, and a gamepad only while it is connected.

`fbh_step` slice rules:
- The handle is claimed first, so an invalid/stale handle traps even if the frame slice is also
  wrong-sized.
- `frame.len()` must be exactly `FRAME_WORDS`. Once the handle is valid, if it is not, `fbh_step`
  returns `0` and advances **nothing** (no state, clock, audio carry, frame or audio writes).
- Audio capacity is `min(AUDIO_MAX_FRAMES, audio.len() / 2)`. The core writes that many frames at
  most and returns the count written. With the standard 2048-sample buffer it always writes
  546/547 frames (every phase, including muted/paused — muted writes exact zero samples; paused
  still occupies frames with its ongoing heartbeat, silent between beats) and never grows memory.
- Frame pixels are a `[u32]` slice; audio samples are `[i16]` interleaved stereo (L, R, L, R, ...).
  Mix in `i32`, clamp to `[-32768, 32767]`, then narrow to `i16`.

## Phases (`fbh_get_phase`)

| id | name | meaning |
|---:|---|---|
| 0 | `TITLE` | title screen + menu; simulation idle, ambient animation/audio runs |
| 1 | `KICKOFF` | `KICKOFF_TICKS` set-piece countdown after a goal / start of half / golden goal |
| 2 | `PLAY` | normal play |
| 3 | `GOAL` | goal celebration (`GOAL_TICKS`): after the hit stop the scoring outfielders run to the corner below that goal by themselves and everyone else stops, whatever is held; score already incremented; then kickoff, or RESULT if a team reached 5 |
| 4 | `HALF_TIME` | half-time breather overlay, then second-half kickoff with sides swapped |
| 5 | `RESULT` | full-time / golden-goal result screen; confirm = rematch, PAUSE = title |
| 6 | `PAUSED` | paused during KICKOFF/PLAY/GOLDEN_GOAL; simulation, clock, rage, charge, timers frozen; overlay drawn; audio still returns 546/547 frames (the heartbeat continues, silent between beats, and the crowd dies away; all-zero audio is guaranteed only when muted) |
| 7 | `GOLDEN_GOAL` | Blood Moon sudden death play; next goal wins |

## Match flow and timers

- `fbh_reset` sets seed, match serial = 0, 1P, Normal, mute off, TITLE. First match seed is
  derived from `(reset_seed, serial=1)`. Every match start / rematch / `fbh_start_match` increments
  the match serial and seeds the PRNG deterministically from `(reset_seed, serial)`; same reset seed
  + same inputs + same start calls = identical state hash.
- `fbh_start_match` and rematch clear scores, clock, meters, rage, pickups, particles, stains,
  trails, commentary, half = first, and start at KICKOFF with fresh formations. `fbh_start_match`
  leaves `frame_count` as-is and latches `prev_mask = next_mask` at the first step so a held
  confirm button cannot immediately trigger rage.
- **Hit stop:** a bite (5 ticks), a save (4) or a Blood Rocket save (8) freezes `PLAY`/`GOLDEN_GOAL`
  for a moment: clock, physics, rage and every gameplay timer stand still while the phase stays the
  same, the screen shake and commentary run on, and audio keeps its cadence. RAGE and PAUSE act at
  once; other presses are queued (below).
- Clock advances only in `PLAY` and `GOLDEN_GOAL`, outside a hit stop. Physics + goal check happen on the tick the
  clock reaches `HALF_TICKS`; a goal scored on that tick counts, then the half ends. First half end
  → `HALF_TIME` (auto after 180 ticks; confirm edge after 30 ticks skips) → `KICKOFF` second half
  with sides swapped. Second half end: if tied → golden flag + bit2 on, clock = 0, phase `KICKOFF`
  (golden kickoff; second-half sides kept) → `GOLDEN_GOAL`; else `RESULT`.
- In `GOLDEN_GOAL`, the next goal enters `GOAL`, then `RESULT` (bit2 remains set through golden
  KICKOFF/GOAL/RESULT; cleared on title/rematch/new match).
- First team to 5 goals: the goal enters `GOAL`; when its timer ends, go straight to `RESULT` (no
  kickoff), even if it happened in the first half.
- `PAUSED`: PAUSE edge during KICKOFF/PLAY/GOLDEN_GOAL enters PAUSED (stored resume phase) and
  clears any shot charge and queued presses; PAUSE or P1 confirm edge while PAUSED resumes. PAUSE in RESULT = back to
  TITLE. In TITLE/GOAL/HALF_TIME pause is ignored.
- `HALF_TIME`: auto-resume to KICKOFF after 180 ticks; confirm edge (P1 START or P1 SHOOT; P2
  START also accepted) after tick 30 skips to KICKOFF. `RESULT`, after tick 45: P1 START, P1 SHOOT or
  P2 START = instant rematch (same mode/difficulty, serial incremented); PAUSE = TITLE.
- Edges: `fbh_step` compares the latched `next_mask` against its own `prev_mask` once per step,
  consumes edges, then stores `prev_mask = next_mask` in **every** phase. Holding START/confirm
  across a transition never creates a fresh edge. P2 confirm bits are accepted on TITLE, PAUSED,
  HALF_TIME and RESULT; P2 START is ignored during PLAY/GOLDEN_GOAL (P2 rage is bit 18).

## Input bit layout (`fbh_set_buttons` mask)

The shell sends the full held mask every tick (OR of all held physical keys per bit). The core
masks reserved bits and detects press/release edges itself.

| bits | meaning |
|---|---|
| 0..3 | P1 direction: UP=1, DOWN=2, LEFT=4, RIGHT=8 |
| 4 | P1 SHOOT (hold to charge, release to shoot; Space / J) |
| 5 | P1 PASS / SWITCH (Z / K) |
| 6 | P1 TACKLE / BITE (X / L) |
| 7 | P1 RAGE / BLOODY HELL! (C) |
| 8 | P1 START / CONFIRM (Enter; in play also triggers RAGE if meter is full) |
| 9 | PAUSE (P / Esc; toggles pause in a match, back to title on result) |
| 10 | MUTE (M; edge toggles mute; works in every phase) |
| 11..14 | P2 direction: UP=1, DOWN=2, LEFT=4, RIGHT=8 (shifted by 11) |
| 15 | P2 SHOOT |
| 16 | P2 PASS / SWITCH |
| 17 | P2 TACKLE |
| 18 | P2 RAGE |
| 19 | P2 START / CONFIRM (Numpad 7; accepted outside active play, ignored in PLAY/GOLDEN_GOAL) |
| 20..31 | reserved, must be 0 (masked off) |

Queued presses: in play, a SHOOT, PASS or TACKLE edge that cannot act yet waits up to 8 ticks
(133 ms), not counting a hit stop.
- SHOOT released before the Heart arrives is shot first time by whichever of that human's outfielders
  receives it. A charge still held goes with control to the receiver.
- PASS without the Heart switches player at once, even while the active player is stunned or sliding, unless
  the loose Heart is about to reach that player and they can take it; then it waits and plays a one-touch
  pass, or switches as soon as the Heart will not arrive.
- TACKLE during the cooldown or a stun slides as soon as it can, unless the player has won the Heart.

Aimed shots: releasing SHOOT aims for the player when they face the goal they attack, within 170 px of its
line. Directions held set the facing as always: forward plus UP or DOWN picks that corner, forward alone the
nearest spot between the posts. The aim point is 20 px inside the post for a tap and 13 px for a full charge, give
or take 3.5 px. It is left alone, and the shot goes exactly where the player faces, when that spot is more
than about 30 degrees off a straight facing or 50 off a diagonal one (70 level with the goal mouth). CPU shots,
and those of a human's CPU-run teammate, are not touched by this.

CPU slides: a CPU player that decides to slide first crouches for 24, 22 or 14 ticks (Practice, Normal, Brutal),
heading for where the carrier will be by then, and drops the idea if the carrier gets 34 px away or loses the
Heart, or if it is stunned or wins the Heart itself. Its slide bites within 12.5 px of the carrier, a human's
within 17. A human's CPU-run teammate does the same, with the human reach, after 15 ticks in 2P and 6 in 1P, where
no `!` is drawn over it. The crouch ends at once when a human takes that player over.

Order within a tick: controlled players first, then CPU-run outfielders, then keepers, each P1's side first.

Menus (`TITLE`): direction edges from **either** P1 or P2 are accepted. Confirm edges for
TITLE/HALF_TIME/RESULT are P1 START, P1 SHOOT, or P2 START (P1 SHOOT lets touch SHOOT start,
rematch and skip). PAUSED resume edges are P1 START, P2 START, or PAUSE (touch uses its pause
button). In TITLE, Enter on item 0 starts 1P, Enter on item 1 starts 2P, Enter on item 2 cycles
difficulty; Left/Right on item 2 cycles difficulty. Up + Down both held = no vertical change;
Left + Right both held = no horizontal change.

Shell key mapping:
- Always: WASD = P1 direction; Space/J shoot; Z/K pass; X/L tackle; C rage; Enter start/confirm;
  P/Esc pause; M mute. In an arcade page, Esc on TITLE and PAUSED goes to that page and not to the core.
- Arrow keys: mapped to P1 direction **unless** `fbh_get_mode(handle) == 1` and `fbh_get_flags &
  16` (in match) — in that case arrows are P2 direction. Outside a 2P match arrows are P1, so the
  title menu stays navigable with arrows.
- 2P controls in match: Numpad 0 / Numpad Enter = P2 shoot, Numpad 1 = pass, Numpad 2 = tackle,
  Numpad 3 = rage, Numpad 7 = P2 start/confirm. Do not map Numpad 5 to direction or shoot.
- Touch controls send P1 bits. The d-pad is one control: the angle from its centre gives one or two
  direction bits, never opposite ones, and none in the middle. A tap shorter than a tick is still sent
  for one. SHOOT also confirms outside active play (TITLE, HALF_TIME, RESULT), so touch can
  start/rematch/skip; START (bit 8) is shown there and in PAUSED only.
- Gamepads (`web/gamepad.js`) with the "standard" layout send in play: bottom button PASS, right SHOOT, left TACKLE,
  top RAGE, Start PAUSE. In TITLE, HALF_TIME, RESULT and PAUSED the bottom button and Start send START, and the right
  button sends PAUSE in RESULT (back to the title) and nothing in the others. D-pad and left stick send one or two
  direction bits, never opposite ones; in TITLE the stick sends only one. PAUSE and MUTE exist once, so a pad of P2 sends
  bit 9 for PAUSE and its other bits 11 higher. A press shorter than a tick is still sent for one. A button that is
  down when the phase gives it another meaning sends nothing until it is let go; directions carry on.
- Shell must OR held keys per bit (W + ArrowUp then releasing W leaves UP held), ignore repeat
  events, clear all held keys and buttons on blur/page hide/visibilitychange, and call `fbh_set_buttons` before every
  step even when the mask is 0.

Leaving the game (the window loses the focus, the tab is hidden, the page goes away):
- The shell pauses the match with the PAUSE bit. That bit is a toggle, so the shell decides from the phase at the
  moment it sends a tick, and sends it only in KICKOFF, PLAY and GOLDEN_GOAL: it would resume a PAUSED match and leave
  RESULT. A bit that was already set in the last tick makes no edge, so then it first sends a tick without it.
- In GOAL and HALF_TIME the pause waits for the kick-off that follows, and is dropped if the player is back by then.
  In PLAY it is not dropped: no ticks run in a hidden tab, so the pause goes out with the first tick after it.
- Coming back never resumes. While the player is away the shell plays no sound in any phase; it goes on stepping
  the core if the page is visible and does not touch the core's mute flag.
- Being without the focus is not leaving, only losing it is: a match played by touch in an iframe may never have it.
- Browsers report gamepads to a page without the focus too. The shell ignores them while the player is away, and until
  the page has the focus or has been used. A gamepad never counts as coming back.
- A gamepad in use that disconnects during a match is handled like leaving: PAUSE goes out by the same rules, and is
  dropped if the pad is back before the kick-off.

## State hash

`fbh_state_hash` is a deterministic FNV-1a-style 64-bit mixing hash (`@overflow(wrap)` on every word
fold: `h = (h ^ word) * 0x100000001b3`) over canonical deterministic state: PRNG state, reset seed,
match serial, `frame_count`, phase and timers, scores, half, clock, mode, difficulty, menu
selection, queued presses, all player/ball/pickup/tackle/wind-up/charge/rage/blood fields, full particle
fields (x, y, vx, vy, life, max_life, color, size), full stain fields (x, y, r, life, max_life,
seed), trail ring and counters, commentary buffers/counters, shake/hit-stop, deterministic
audio-synth state (cadence carry, voices, noise, crowd, music timer and step, how far each full
meter's call has got) and the input latches with the MUTE bit masked off. Excluded: the mute and
reduced-motion flags, the controls, handle, host-owned
frame/audio output buffers, and shell localStorage. Toggling mute or using `fbh_set_muted`,
`fbh_set_reduced_motion` or `fbh_set_controls` must never change the hash or advance simulation; muted audio is exactly
zero samples with unchanged frame counts. Unbounded uptime counters (`tick`, `match_serial`,
title/result dwell, golden-goal clock, charge ticks) wrap modulo 2^32 without trapping.

## Build

From the game's folder, with Blood 0.0.19 on `PATH`:

```sh
blood build --release --emit cdylib --target wasm32-unknown-unknown \
  football_bloody_hell.fbh_root -o web/football-bloody-hell.wasm
```

`fbh_root(x: u64) -> u64 { x }` is the keep-alive root anchor for the export set. The committed
artifact `web/football-bloody-hell.wasm` is built with this command.
