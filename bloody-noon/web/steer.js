/* Bloody Noon — turns a stick into the eight ways the vampire can go. The thumb on the glass and the stick of a gamepad
 * share it. */

export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, LUNGE: 16 };

/* Clockwise from the right, one per 45 degrees. */
const WAYS = [
  BTN.RIGHT, BTN.RIGHT | BTN.DOWN, BTN.DOWN, BTN.DOWN | BTN.LEFT,
  BTN.LEFT, BTN.LEFT | BTN.UP, BTN.UP, BTN.UP | BTN.RIGHT,
];
/* How far the stick has to go to count, where 1 is all the way, and back to OFF to stop. Worn sticks rest up to 0.2 off. */
const ON = 0.35;
const OFF = 0.25;
const HOLD_ON = 0.1; // how far past the border of its slice, in slices, a stick keeps its way

export class Stick {
  constructor() {
    this.slice = null; // which eighth of the circle, or null in the middle
  }

  /** The buttons for a stick at x, y. It does not flicker between two ways on their border. */
  steer(x, y) {
    if (!(Math.hypot(x, y) >= (this.slice === null ? ON : OFF))) {
      this.slice = null;
      return 0;
    }
    const at = Math.atan2(y, x) / (Math.PI / 4);
    if (this.slice !== null) {
      const off = at - this.slice;
      if (Math.abs(off - 8 * Math.round(off / 8)) <= 0.5 + HOLD_ON) return WAYS[this.slice];
    }
    this.slice = (Math.round(at) + 8) % 8;
    return WAYS[this.slice];
  }
}
