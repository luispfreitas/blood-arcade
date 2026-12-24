/* Football: Bloody Hell! — what the connected gamepads press, and who holds which.
 *
 * Pure logic for app.js, which passes in what navigator.getGamepads() returns: read() once per display
 * frame, then mask() once per tick for the bits to add to the keyboard's and the touch controls'.
 *
 *  - Only pads with the browser's "standard" mapping play. On any other the numbers of the buttons and axes
 *    mean something else on every model, and a trigger or stick at rest can look pressed. Such a pad presses
 *    nothing; describe() says so once one of its buttons goes down.
 *  - Browsers have no event for a button, so read() compares with the last look. A press that is over before
 *    the next tick still counts for one, and a held one stays set, so the core sees a single press.
 *  - A button means one thing in play and another in a menu. If that changes while it is down, it is blocked
 *    until it has been let go. The same goes for whatever is down when the player comes back to the window.
 *  - One player: every pad is player 1. Two players: decided when the match starts (seats()) and kept until it
 *    ends. A pad that drops out keeps its player; a new one only gets a player who has no pad in hand.
 */

/* Player 1's bits (docs/ABI.md). Player 2's are the same ones, TO_P2 higher. PAUSE is for both. */
const [UP, DOWN, LEFT, RIGHT, SHOOT, PASS, TACKLE, RAGE, START, PAUSE] = Array.from({ length: 10 }, (_, bit) => 1 << bit);
const TO_P2 = 11;
const PLAYER_BITS = START * 2 - 1;

const [TITLE, HALF_TIME, RESULT, PAUSED] = [0, 4, 5, 6]; // the phases that are menus

/* Buttons of the standard mapping: the four on the right by position, because their labels differ. */
const [BOTTOM, RIGHTMOST, LEFTMOST, TOP, OPTIONS] = [0, 1, 2, 3, 9];
const DPAD = [[12, UP], [13, DOWN], [14, LEFT], [15, RIGHT]];
const BUTTONS = [BOTTOM, RIGHTMOST, LEFTMOST, TOP, OPTIONS, ...DPAD.map(([button]) => button)];

/* What the buttons do. The core's PAUSE goes back to the title on the result screen. */
const IN_PLAY = { [BOTTOM]: PASS, [RIGHTMOST]: SHOOT, [LEFTMOST]: TACKLE, [TOP]: RAGE, [OPTIONS]: PAUSE };
const IN_MENU = { [BOTTOM]: START, [OPTIONS]: START };
const ON_RESULT = { ...IN_MENU, [RIGHTMOST]: PAUSE };
const MEANING = { [TITLE]: IN_MENU, [HALF_TIME]: IN_MENU, [PAUSED]: IN_MENU, [RESULT]: ON_RESULT };

/* The stick's directions, clockwise from the right. */
const DIRECTIONS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];
const VERTICAL = UP | DOWN;
const HORIZONTAL = LEFT | RIGHT;
/* The stick must go this far from the centre (1 is all the way) to count, and back to STICK_OFF to stop. Worn sticks
 * rest up to about 0.2 off. */
const STICK_ON = 0.35;
const STICK_OFF = 0.25;
const HOLD_ON = 0.1; // how far past the border of its slice, in slices, the stick keeps its direction

const ALL = -1; // every button
const TEAMS = ['P1 VAMPIRE FC', 'P2 PLASMA FC'];

/** Which of `ways` equal slices the stick points at, or null in the middle. `was`: the answer before this one. */
function slice(x, y, was, ways) {
  if (!(Math.hypot(x, y) >= (was === null ? STICK_ON : STICK_OFF))) return null;
  const at = (Math.atan2(y, x) * ways) / (2 * Math.PI);
  if (was !== null) {
    const off = at - was;
    if (Math.abs(off - ways * Math.round(off / ways)) <= 0.5 + HOLD_ON) return was;
  }
  return (Math.round(at) + ways) % ways;
}

export class Gamepads {
  constructor() {
    this.pads = []; // every pad seen so far, also those that are gone
    this.hands = [null, null]; // the pad each player used last; null once they use the keyboard or touch
    this.uses = 0;
    this.phase = TITLE;
    this.inMatch = false;
    this.two = false; // in a match for two players
    this.away = true; // what is down at the next look was pressed for something else
    this.pressed = 0; // after read(): 1 if player 1 pressed something new, 2 if player 2 did, 3 for both
  }

  /** Whether there is a pad to look at. */
  get connected() {
    return this.pads.some((pad) => pad.connected);
  }

  /** Whether a pad that a player was using is gone. */
  get missing() {
    return this.hands.some((pad) => pad !== null && !pad.connected);
  }

  /** The player left, or is not at the game: lets go of everything. */
  release() {
    this.away = true;
    for (const pad of this.pads) this.quieten(pad);
  }

  quieten(pad) {
    Object.assign(pad, { down: 0, taps: 0, way: 0, wayTap: 0, stick: null, blocked: ALL, stickBlocked: true });
  }

  /**
   * Looks at the pads: once per display frame, before its ticks. `list` is what navigator.getGamepads() returned,
   * `game` the core's { phase, mode, inMatch }. Returns whether a pad in use is gone since the last look.
   */
  read(list, game) {
    this.turn(game);
    this.pressed = 0;
    let lost = false;
    const found = list.filter((device) => device && device.connected);
    for (const pad of this.pads) {
      if (!pad.connected || found.some((device) => device.index === pad.index && device.id === pad.id)) continue;
      pad.connected = false;
      this.quieten(pad);
      lost = lost || this.hands.includes(pad);
    }
    for (const device of found) this.look(this.padFor(device), device);
    this.away = false;
    return lost;
  }

  /** The pad we know this device as. One that comes back is known by its name, and by its slot if there are twins. */
  padFor(device) {
    const same = this.pads.filter((pad) => pad.id === device.id);
    const known = same.find((pad) => pad.connected && pad.index === device.index);
    if (known) return known;
    const gone = same.filter((pad) => !pad.connected);
    let pad = gone.find((twin) => twin.index === device.index) || gone[0];
    if (!pad) {
      pad = { id: device.id, standard: device.mapping === 'standard', used: 0, player: null, unknown: false };
      this.quieten(pad);
      // Browsers show a pad from its first press on, so that press counts. A stick has to be seen at rest first.
      if (pad.standard && !this.away) pad.blocked = 0;
      this.pads.push(pad);
    }
    pad.index = device.index;
    pad.connected = true;
    return pad;
  }

  /** Takes in the state of one pad. */
  look(pad, device) {
    if (!pad.standard) {
      const down = device.buttons.some((button) => button.pressed);
      if (!down) pad.blocked = 0;
      else if (!pad.blocked) pad.unknown = true;
      return;
    }
    let down = 0;
    for (const button of BUTTONS) if (device.buttons[button]?.pressed) down |= 1 << button;
    pad.blocked &= down;
    down &= ~pad.blocked;

    // On the title one push must not move down and change the difficulty as well, so there the stick has four ways.
    const ways = this.phase === TITLE ? 4 : 8;
    if (pad.ways !== ways) pad.stick = null;
    pad.ways = ways;
    pad.stick = slice(device.axes[0], device.axes[1], pad.stick, ways);
    if (pad.stick === null) pad.stickBlocked = false;
    const stick = pad.stick === null || pad.stickBlocked ? 0 : DIRECTIONS[(pad.stick * 8) / ways];

    // The d-pad and the stick add up, but on each axis the d-pad goes first.
    let way = DPAD.reduce((sum, [button, bit]) => (down & (1 << button) ? sum | bit : sum), 0);
    for (const axis of [VERTICAL, HORIZONTAL]) {
      if ((way & axis) === axis) way &= ~axis;
      if (!(way & axis)) way |= stick & axis;
    }

    const fresh = down & ~pad.down;
    const turned = way & ~pad.way;
    pad.down = down;
    pad.taps |= fresh;
    pad.way = way;
    if (turned) pad.wayTap = way;
    if (fresh || turned) this.use(pad);
  }

  /** A player pressed something on this pad, even if it means nothing in this phase. */
  use(pad) {
    if (!pad.used) pad.used = ++this.uses;
    if (this.two && pad.player === null) pad.player = this.playerWithoutPad();
    this.pressed |= 1 << this.playerOf(pad);
    this.takeUp(pad);
  }

  /** The pad is what its player plays on now. */
  takeUp(pad) {
    if (!this.two || pad.player !== null) this.hands[this.playerOf(pad)] = pad;
  }

  /** For a pad that joins a match: first the player whose pad is gone, then player 2, who has no key of their own. */
  playerWithoutPad() {
    const free = [1, 0].filter((player) => !this.pads.some((pad) => pad.connected && pad.used && pad.player === player));
    return free.find((player) => this.hands[player] && !this.hands[player].connected) ?? free[0] ?? null;
  }

  /** The player a pad's bits go to. Outside a match and in one for a single player that is always player 1. */
  playerOf(pad) {
    return (this.two && pad.player) || 0;
  }

  /** The pads that play, in the order in which they were first used; unused ones come last. */
  inOrder() {
    const rank = (pad) => pad.used || Infinity;
    return this.pads.filter((pad) => pad.standard).sort((a, b) => (rank(a) === rank(b) ? a.index - b.index : rank(a) - rank(b)));
  }

  /** Who would get which pad if a match for two started now: [player 1's, player 2's]. */
  seats() {
    if (this.phase === RESULT) {
      const kept = [0, 1].map((player) => this.pads.find((pad) => pad.connected && pad.player === player) || null);
      if (kept[0] && kept[1]) return kept; // a rematch changes nothing
    }
    const pads = this.inOrder().filter((pad) => pad.connected);
    return pads.length > 1 ? pads.slice(0, 2) : [null, pads[0] || null]; // a single pad saves player 2 the numeric keypad
  }

  /** Who plays on a pad that is there: player 1 alone and in the menus, and each player of this match for two or the next. */
  inHand() {
    const here = (pad) => pad !== null && pad.connected;
    return [this.hands[0], ...(this.two ? this.hands : this.seats())].map(here);
  }

  /** Follows the game from one tick to the next. */
  turn({ phase, mode, inMatch }) {
    if (inMatch && !this.inMatch && mode === 1) {
      const seats = this.seats();
      for (const pad of this.pads) pad.player = seats.includes(pad) ? seats.indexOf(pad) : null;
      this.hands = seats;
    }
    if (phase === TITLE) for (const pad of this.pads) pad.player = null;
    const before = MEANING[this.phase] || IN_PLAY;
    const after = MEANING[phase] || IN_PLAY;
    if (before !== after) {
      const changed = BUTTONS.reduce((sum, button) => (before[button] !== after[button] ? sum | (1 << button) : sum), 0);
      for (const pad of this.pads) {
        pad.blocked |= pad.down & changed;
        pad.down &= ~changed;
      }
    }
    this.phase = phase;
    this.inMatch = inMatch;
    this.two = inMatch && mode === 1;
  }

  /** The bits for this tick. `others`: the bits that the keyboard and the touch controls have set for it. */
  mask(game, others) {
    this.turn(game);
    const meaning = MEANING[this.phase] || IN_PLAY;
    for (const player of [0, 1]) if ((others >>> (player * TO_P2)) & PLAYER_BITS) this.hands[player] = null;
    let mask = 0;
    for (const pad of this.pads) {
      const down = pad.down | pad.taps;
      let bits = pad.way || pad.wayTap;
      pad.taps = 0;
      pad.wayTap = 0;
      if (this.two && pad.player === null && meaning === IN_PLAY) continue; // a third pad only works the menus
      for (const button of BUTTONS) if (down & (1 << button)) bits |= meaning[button] || 0;
      if (!bits) continue;
      this.takeUp(pad);
      mask |= (bits & PAUSE) | ((bits & PLAYER_BITS) << (this.playerOf(pad) * TO_P2));
    }
    return mask;
  }

  /**
   * Who has which pad, for the page: [{ text, team, lit }]. `team`: 0, 1, or null if it is not settled. `lit`: in a menu,
   * while something is down on the pad, so that people can find out which one it is. `touch`: player 1 plays by
   * touch, not on the keyboard.
   */
  describe(touch) {
    const lines = [];
    const inMenu = this.phase in MEANING;
    this.inOrder().forEach((pad, i) => {
      if (!pad.connected && !(this.inMatch && this.hands.includes(pad))) return;
      let team = this.two ? pad.player : 0;
      let who = team === null ? 'NOT IN THIS MATCH' : TEAMS[team];
      if (!pad.connected) who = 'DISCONNECTED';
      else if (!this.inMatch) [team, who] = this.outlook(pad);
      lines.push({ text: `PAD ${i + 1}: ${who}`, team, lit: inMenu && (pad.down !== 0 || pad.way !== 0) });
    });
    if (this.two && lines.length) {
      for (const player of [0, 1]) {
        const has = this.pads.some((pad) => pad.player === player && (pad.connected || this.hands[player] === pad));
        if (!has) lines.push({ text: `${touch && player === 0 ? 'TOUCH' : 'KEYBOARD'}: ${TEAMS[player]}`, team: player, lit: false });
      }
    }
    if (this.pads.some((pad) => pad.connected && pad.unknown)) lines.push({ text: 'THIS BROWSER DOES NOT KNOW YOUR PAD', team: null, lit: false });
    return lines;
  }

  /** On the title and the result: what a pad will be in the next match. */
  outlook(pad) {
    const [first, second] = this.seats();
    if (pad === first) return [0, 'P1'];
    return [null, pad === second ? 'P1, OR P2 IN 2P' : 'P1, NOT IN 2P'];
  }
}
