/* Sappers: what the keyboard and the gamepads press, as bits for the core (game/types.blood). */

export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, HOP: 16, FIRE: 32, START: 64, PAUSE: 65536, MUTE: 131072 };
const P2 = 8; // player 2's bits are the same ones, this much higher
const { UP, DOWN, LEFT, RIGHT, HOP, FIRE, START, PAUSE, MUTE } = BTN;

const SYSTEM = { Enter: START, KeyP: PAUSE, Escape: PAUSE, KeyM: MUTE };
const WASD = { KeyW: UP, KeyS: DOWN, KeyA: LEFT, KeyD: RIGHT };
const ARROWS = { ArrowUp: UP, ArrowDown: DOWN, ArrowLeft: LEFT, ArrowRight: RIGHT };
const ALONE = { ...SYSTEM, ...WASD, ...ARROWS, Space: HOP, KeyZ: HOP, KeyJ: HOP, KeyX: FIRE, KeyK: FIRE };
/* Two people at one keyboard, none of them on the number pad: many keyboards have none. */
const TWO = {
  ...SYSTEM, ...WASD, KeyF: HOP, KeyG: FIRE,
  ...Object.fromEntries(Object.entries({ ...ARROWS, KeyK: HOP, KeyL: FIRE, Comma: HOP, Period: FIRE }).map(([key, bit]) => [key, bit << P2])),
};
const ALL = new Set([...Object.keys(ALONE), ...Object.keys(TWO)]);

export class Keys {
  constructor() {
    this.held = new Set();
    this.taps = new Set(); // pressed since the last tick: a short press still counts for one
  }

  static has(code) { return ALL.has(code); }

  press(code) {
    this.held.add(code);
    this.taps.add(code);
  }

  release(code) { this.held.delete(code); }

  clear() {
    this.held.clear();
    this.taps.clear();
  }

  /** The bits for one tick. */
  take(isTwo) {
    const map = isTwo ? TWO : ALONE;
    let bits = 0;
    for (const code of [...this.held, ...this.taps]) bits |= map[code] ?? 0;
    this.taps.clear();
    return bits;
  }
}

/* Buttons of the browser's "standard" gamepad, by position because the letters differ. The bottom one and the ones at
 * the left shoulder jump; the left and right one and the ones at the right shoulder fire. */
const PAD_BUTTONS = { 0: HOP, 4: HOP, 6: HOP, 1: FIRE, 2: FIRE, 5: FIRE, 7: FIRE, 9: START, 12: UP, 13: DOWN, 14: LEFT, 15: RIGHT };
const STICK_WAYS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];
const STICK_ON = 0.4; // of all the way; worn sticks rest up to about 0.2 off

export class Pads {
  constructor() {
    this.order = []; // indexes of the pads, in the order in which they were first used
    this.taps = new Map();
    this.last = new Map();
    this.isStrange = false; // one of them has buttons that the browser does not know
  }

  /** Looks at the pads, once per display frame. Returns whether something new was pressed. */
  read(list) {
    let isNew = false;
    this.isStrange = false;
    const seen = new Set();
    for (const pad of list) {
      if (!pad?.connected) continue;
      if (pad.mapping !== 'standard') {
        this.isStrange = true;
        continue;
      }
      seen.add(pad.index);
      let bits = 0;
      for (const [button, bit] of Object.entries(PAD_BUTTONS)) if (pad.buttons[button]?.pressed) bits |= bit;
      const [x, y] = pad.axes;
      if (Math.hypot(x, y) > STICK_ON && !(bits & (UP | DOWN | LEFT | RIGHT))) bits |= STICK_WAYS[(Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8];
      const fresh = bits & ~(this.last.get(pad.index) ?? 0);
      if (fresh) {
        isNew = true;
        if (!this.order.includes(pad.index)) this.order.push(pad.index);
        this.taps.set(pad.index, (this.taps.get(pad.index) ?? 0) | fresh);
      }
      this.last.set(pad.index, bits);
    }
    for (const index of [...this.last.keys()]) if (!seen.has(index)) this.last.delete(index);
    return isNew;
  }

  /** Who plays on which pad when there are two players: the first two pads used, or player 2 on the only one. */
  seats() {
    const here = this.order.filter((index) => this.last.has(index));
    return here.length > 1 ? here.slice(0, 2) : [undefined, here[0]];
  }

  /** The bits for one tick. For one player every pad is theirs. */
  take(isTwo) {
    const seats = isTwo ? this.seats() : [];
    let bits = 0;
    for (const [index, held] of this.last) {
      const now = held | (this.taps.get(index) ?? 0);
      if (!isTwo || index === seats[0]) bits |= now;
      else if (index === seats[1]) bits |= now << P2;
    }
    this.taps.clear();
    return bits;
  }

  clear() {
    this.taps.clear();
  }

  /** Whether a pad that has been used is gone, as told by its "gamepaddisconnected" event. */
  lost(index) {
    const wasUsed = this.order.includes(index);
    this.order = this.order.filter((one) => one !== index);
    this.last.delete(index);
    return wasUsed;
  }
}
