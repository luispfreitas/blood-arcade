/* Hell & High Water: what the connected gamepads press.
 *
 * Pure logic for app.js, which passes in what navigator.getGamepads() returns once per display frame.
 *
 *  - Only pads with the browser's "standard" mapping play: on any other, the numbers of the buttons mean something
 *    else on every model.
 *  - Browsers have no event for a button, so read() compares with the last look. A press that is over before the next
 *    tick still counts for one.
 *  - Whatever is down when the player comes back to the window counts only after it has been let go.
 */

const [UP, DOWN, LEFT, RIGHT, DROP, START, PAUSE] = [1, 2, 4, 8, 16, 32, 64];

/* Buttons of the standard mapping, by position: the four on the right, the shoulders and triggers, and Start. */
const FACE = { BOTTOM: 0, RIGHT: 1, LEFT: 2, TOP: 3 };
const OPTIONS = 9;
const IN_AIR = { [FACE.BOTTOM]: DROP, [FACE.RIGHT]: DROP, [FACE.LEFT]: DROP, [FACE.TOP]: DROP, 4: DROP, 5: DROP, 6: DROP, 7: DROP, [OPTIONS]: PAUSE };
const IN_MENU = { [FACE.BOTTOM]: DROP, [FACE.RIGHT]: PAUSE, [OPTIONS]: START };
const DPAD = { 12: UP, 13: DOWN, 14: LEFT, 15: RIGHT };

/* The stick's directions, clockwise from the right. */
const DIRECTIONS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];
/* It has to go this far from the centre to count, and back this far to stop. Worn sticks rest up to about 0.2 off. */
const STICK_ON = 0.35;
const STICK_OFF = 0.25;

export class Gamepads {
  constructor() {
    this.connected = 0; // pads that play
    this.unknown = false; // a pad is there that this browser does not know
    this.release();
  }

  /** Lets go of everything: the player left. What is down at the next look was pressed for something else. */
  release() {
    this.held = 0;
    this.taps = 0;
    this.blocked = -1;
    this.stick = 0;
    this.stickBlocked = true;
  }

  /** Looks at the pads. Returns whether something new was pressed. `isMenu`: the game is showing one. */
  read(list, isMenu) {
    const pads = [...list].filter((pad) => pad && pad.connected);
    const known = pads.filter((pad) => pad.mapping === 'standard');
    this.unknown = pads.length > known.length;
    this.connected = known.length;
    const meaning = { ...(isMenu ? IN_MENU : IN_AIR), ...DPAD };
    let down = 0;
    let stick = 0;
    for (const pad of known) {
      for (const [button, bit] of Object.entries(meaning)) if (pad.buttons[button]?.pressed) down |= bit;
      stick |= this.lean(pad.axes[0] || 0, pad.axes[1] || 0, isMenu);
    }
    this.stick = stick;
    if (!stick) this.stickBlocked = false;
    if (isMenu !== this.wasMenu) this.blocked |= down; // a button means one thing in the air and another in a menu
    this.wasMenu = isMenu;
    this.blocked &= down;
    const now = (down & ~this.blocked) | (this.stickBlocked ? 0 : stick);
    const fresh = now & ~this.held;
    this.held = now;
    this.taps |= fresh;
    return fresh !== 0;
  }

  /** In a menu one push must not move down and change a number as well, so there the stick has four ways. */
  lean(x, y, isMenu) {
    if (Math.hypot(x, y) < (this.stick ? STICK_OFF : STICK_ON)) return 0;
    const ways = isMenu ? 4 : 8;
    const slice = (Math.round((Math.atan2(y, x) * ways) / (2 * Math.PI)) + ways) % ways;
    return DIRECTIONS[(slice * 8) / ways];
  }

  /** The buttons for this tick. */
  mask() {
    const mask = this.held | this.taps;
    this.taps = 0;
    return mask;
  }
}
