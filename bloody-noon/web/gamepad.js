/* Bloody Noon — what the connected gamepads press.
 *
 * Pure logic for app.js, which passes in what navigator.getGamepads() returns once per display frame. Every pad plays
 * the same vampire.
 *
 *  - Only pads with the browser's "standard" mapping play. On any other, the numbers of the buttons mean something
 *    else on every model, and a trigger at rest can look pressed. Such a pad only sets `isUnknown`.
 *  - Browsers have no event for a button, so read() compares with the last look.
 *  - After release(), whatever is down has to be let go before it counts: it was pressed for something else.
 */

import { BTN, Stick } from './steer.js';

/* Buttons of the standard mapping. The four on the right go by position, because their labels differ. */
export const PAD = { BOTTOM: 0, RIGHT: 1, LEFT: 2, START: 9 };
const DPAD = [[12, BTN.UP], [13, BTN.DOWN], [14, BTN.LEFT], [15, BTN.RIGHT]];
const BUTTONS = [...Object.values(PAD), ...DPAD.map(([button]) => button)];
const LEAPS = [PAD.BOTTOM, PAD.RIGHT, PAD.LEFT];
const VERTICAL = BTN.UP | BTN.DOWN;
const HORIZONTAL = BTN.LEFT | BTN.RIGHT;

export class Gamepads {
  constructor() {
    this.pads = new Map(); // by index: { id, stick, down, isStickBlocked, blocked }
    this.isUnknown = false; // a button went down on a pad without the standard mapping
    this.isAway = true;
  }

  get isConnected() {
    return this.pads.size > 0;
  }

  /** Nobody is at the game: lets go of everything. */
  release() {
    this.isAway = true;
  }

  /**
   * One look at the pads. Returns `held`, the buttons for the core; `fresh`, the set of pad buttons that went down
   * since the last look; `isUsed`, whether anything was pressed or steered since then; and `isLost`, whether a pad
   * is gone.
   */
  read(list) {
    const look = { held: 0, fresh: new Set(), isUsed: false, isLost: false };
    for (const [index, pad] of this.pads) {
      if (list[index]?.connected && list[index].id === pad.id) continue;
      this.pads.delete(index);
      look.isLost = true;
    }
    for (const device of list) if (device?.connected) this.look(device, look);
    this.isAway = false;
    return look;
  }

  look(device, look) {
    const isDown = (button) => device.buttons[button]?.pressed === true;
    let pad = this.pads.get(device.index);
    if (!pad) {
      // Browsers show a pad from its first press on, so that press counts. A stick has to be seen at rest first.
      pad = { id: device.id, stick: new Stick(), way: 0, down: new Set(), blocked: new Set(), isStickBlocked: true };
      this.pads.set(device.index, pad);
    }
    if (device.mapping !== 'standard') {
      if (device.buttons.some((button) => button.pressed) && !this.isAway) this.isUnknown = true;
      return;
    }
    if (this.isAway) {
      pad.blocked = new Set(BUTTONS.filter(isDown));
      pad.isStickBlocked = true;
    }
    for (const button of pad.blocked) if (!isDown(button)) pad.blocked.delete(button);
    const down = new Set(BUTTONS.filter((button) => isDown(button) && !pad.blocked.has(button)));

    let stick = pad.stick.steer(device.axes[0], device.axes[1]);
    if (!stick) pad.isStickBlocked = false;
    if (pad.isStickBlocked) stick = 0;
    // The d-pad and the stick add up, but on each axis the d-pad goes first.
    let way = DPAD.reduce((sum, [button, bit]) => (down.has(button) ? sum | bit : sum), 0);
    for (const axis of [VERTICAL, HORIZONTAL]) if (!(way & axis)) way |= stick & axis;

    const fresh = [...down].filter((button) => !pad.down.has(button));
    if (fresh.length || (way && way !== pad.way)) look.isUsed = true;
    for (const button of fresh) look.fresh.add(button);
    look.held |= way | (LEAPS.some((button) => down.has(button)) ? BTN.LUNGE : 0);
    pad.down = down;
    pad.way = way;
  }
}
