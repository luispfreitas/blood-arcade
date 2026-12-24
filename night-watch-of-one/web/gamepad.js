/* Night Watch of One: what the connected gamepads press.
 *
 * Pure logic for app.js, which passes in what navigator.getGamepads() returns: read() once per display frame, then
 * mask() once per tick. There is one player, so all pads count as one.
 *
 *  - Only pads with the browser's "standard" mapping play. On any other the numbers of the buttons mean something else
 *    on every model, and a stick at rest can look pressed.
 *  - Browsers have no event for a button, so read() compares with the last look. A press that is over before the next
 *    tick still counts for one.
 *  - Whatever is down when the player comes back to the window counts only once it has been let go.
 */

const [UP, DOWN, LEFT, RIGHT, STRIKE, DASH, START, BACK] = Array.from({ length: 8 }, (_, bit) => 1 << bit);

/* The four buttons on the right go by position, because their labels differ. */
const MEANING = {
  0: STRIKE, 2: STRIKE, 1: DASH, 3: DASH, // bottom, left; right, top
  5: STRIKE, 7: STRIKE, 4: DASH, 6: DASH, // shoulders and triggers
  8: BACK, 9: START,
  12: UP, 13: DOWN, 14: LEFT, 15: RIGHT,
};
const WAYS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT]; // clockwise from the right
/* The stick must go this far from the centre (1 is all the way) to count, and back to STICK_OFF to stop. */
const STICK_ON = 0.35;
const STICK_OFF = 0.25;
const HOLD_ON = 0.1; // how far past the border of its slice, in slices, the stick keeps its direction

/** Which of eight slices the stick points at, or null in the middle. `was`: the answer before this one. */
function slice(x, y, was) {
  if (!(Math.hypot(x, y) >= (was === null ? STICK_ON : STICK_OFF))) return null;
  const at = (Math.atan2(y, x) * 4) / Math.PI;
  if (was !== null) {
    const off = at - was;
    if (Math.abs(off - 8 * Math.round(off / 8)) <= 0.5 + HOLD_ON) return was;
  }
  return (Math.round(at) + 8) % 8;
}

export class Gamepads {
  constructor() {
    this.pads = new Map(); // slot -> { id, down, blocked, stick, stickBlocked }
    this.taps = 0; // pressed since the last tick
    this.away = true;
  }

  get connected() {
    return this.pads.size > 0;
  }

  /** The player left: lets go of everything. */
  release() {
    this.away = true;
    this.taps = 0;
    for (const pad of this.pads.values()) pad.down = 0;
  }

  /** Looks at the pads. Returns { pressed: a new press, lost: a pad that had been used is gone }. */
  read(list) {
    const found = list.filter((device) => device && device.connected && device.mapping === 'standard');
    let lost = false;
    for (const [slot, pad] of this.pads) {
      if (found.some((device) => device.index === slot && device.id === pad.id)) continue;
      lost ||= pad.used;
      this.pads.delete(slot);
    }
    let pressed = false;
    for (const device of found) pressed = this.look(device) || pressed;
    this.away = false;
    return { pressed, lost };
  }

  look(device) {
    let pad = this.pads.get(device.index);
    if (!pad) {
      // Browsers show a pad from its first press on, so that press counts. A stick has to be seen at rest first.
      pad = { id: device.id, down: 0, blocked: 0, stick: null, stickBlocked: true, used: false };
      this.pads.set(device.index, pad);
    }
    let down = 0;
    for (const [button, bit] of Object.entries(MEANING)) if (device.buttons[button]?.pressed) down |= bit;
    if (this.away) {
      pad.blocked = down;
      pad.stickBlocked = true;
    }
    pad.blocked &= down;
    down &= ~pad.blocked;
    pad.stick = slice(device.axes[0], device.axes[1], pad.stick);
    if (pad.stick === null) pad.stickBlocked = false;
    // The d-pad goes first: a worn stick must not bend it.
    if (!(down & 15) && pad.stick !== null && !pad.stickBlocked) down |= WAYS[pad.stick];
    const fresh = down & ~pad.down;
    pad.down = down;
    this.taps |= fresh;
    if (fresh) pad.used = true;
    return fresh !== 0;
  }

  /** The buttons for this tick. */
  mask() {
    let mask = this.taps;
    this.taps = 0;
    for (const pad of this.pads.values()) mask |= pad.down;
    return mask;
  }
}
