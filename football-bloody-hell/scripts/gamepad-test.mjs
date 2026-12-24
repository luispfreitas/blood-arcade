// Gamepad test for web/gamepad.js: made-up pads, looked at and asked for a mask the way app.js does it. Plain Node,
// no dependencies. scripts/browser-test.mjs checks the same pads in the page, with the real game behind them.
//
// Usage: node scripts/gamepad-test.mjs

import { Gamepads } from '../web/gamepad.js';

const [UP, DOWN, LEFT, RIGHT, SHOOT, PASS, TACKLE, RAGE, START, PAUSE] = Array.from({ length: 10 }, (_, bit) => 1 << bit);
const NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'SHOOT', 'PASS', 'TACKLE', 'RAGE', 'START', 'PAUSE', 'MUTE',
  ...['UP', 'DOWN', 'LEFT', 'RIGHT', 'SHOOT', 'PASS', 'TACKLE', 'RAGE', 'START'].map((name) => `P2 ${name}`)];
const maskName = (mask) => NAMES.filter((_, bit) => mask & (1 << bit)).join('+') || 'nothing';
const p2 = (mask) => mask << 11;

const [TITLE, KICKOFF, PLAY, GOAL, HALF_TIME, RESULT, PAUSED, GOLDEN_GOAL] = Array.from({ length: 8 }, (_, id) => id);
const LIVE = [KICKOFF, PLAY, GOAL, GOLDEN_GOAL];
const MENUS = [TITLE, HALF_TIME, RESULT, PAUSED];
const [BOTTOM, RIGHTMOST, LEFTMOST, TOP, OPTIONS, D_UP, D_DOWN, D_LEFT, D_RIGHT] = [0, 1, 2, 3, 9, 12, 13, 14, 15];

/** The page around the pads. A step is a display frame: a look at the pads and then `ticks` ticks. */
class Table {
  constructor({ phase = PLAY, mode = 0 } = {}) {
    this.pads = new Gamepads();
    this.slots = [null, null, null, null];
    this.game = {};
    this.lost = false;
    this.step(1); // the page had a look before anybody plugged in a pad
    this.go(phase, mode);
  }

  /** The core moved on to another phase. */
  go(phase, mode = this.game.mode) {
    this.game = { phase, mode, inMatch: phase !== TITLE && phase !== RESULT };
    return this;
  }

  plug(index, { id = `pad ${index}`, mapping = 'standard', buttons = 17, axes = [0, 0, 0, 0] } = {}) {
    this.slots[index] = { id, index, mapping, connected: true, buttons: Array.from({ length: buttons }, () => ({ pressed: false, value: 0 })), axes };
    return this;
  }

  /** Exactly these buttons are down on the pad, and its stick is here. */
  set(index, down = [], x = 0, y = 0) {
    this.slots[index].buttons.forEach((button, i) => Object.assign(button, { pressed: down.includes(i), value: down.includes(i) ? 1 : 0 }));
    this.slots[index].axes = [x, y, 0, 0];
    return this;
  }

  unplug(index) {
    this.slots[index] = null;
    return this;
  }

  /** The masks of the ticks. */
  frame(ticks, others = 0) {
    this.lost = this.pads.read(this.slots, this.game);
    return Array.from({ length: ticks }, () => this.pads.mask(this.game, others));
  }

  step(ticks = 1, others = 0) {
    return this.frame(ticks, others).at(-1);
  }

  line(touch = false) {
    return this.pads.describe(touch).map(({ text }) => text).join(' | ');
  }
}

let failed = 0;
function test(name, body) {
  const problems = [];
  const expect = (label, actual, expected) => {
    const show = (value) => (typeof value === 'number' ? maskName(value) : JSON.stringify(value));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) problems.push(`${label}: ${show(actual)}, expected ${show(expected)}`);
  };
  body(expect);
  if (problems.length) failed++;
  console.log(`${problems.length ? 'FAIL' : 'PASS'} ${name}${problems.length ? `\n     ${problems.slice(0, 6).join('\n     ')}` : ''}`);
}

const polar = (degrees, far = 1) => [far * Math.cos((degrees * Math.PI) / 180), far * Math.sin((degrees * Math.PI) / 180)];
const EIGHT = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];

test('buttons in play, for both players', (expect) => {
  for (const phase of LIVE) {
    for (const player of [0, 1]) {
      const table = new Table({ phase: TITLE }).plug(0).plug(1);
      table.step();
      table.go(phase, 1);
      for (const [button, bit] of [[BOTTOM, PASS], [RIGHTMOST, SHOOT], [LEFTMOST, TACKLE], [TOP, RAGE], [OPTIONS, PAUSE]]) {
        const expected = player && bit !== PAUSE ? p2(bit) : bit;
        expect(`player ${player + 1}, phase ${phase}, button ${button}`, table.set(player, [button]).step(), expected);
        expect('let go', table.set(player).step(), 0);
      }
      for (const button of [4, 5, 6, 7, 8, 10, 11, 16]) expect(`button ${button}`, table.set(player, [button]).step(), 0);
      table.set(player);
    }
  }
});

test('buttons in the menus', (expect) => {
  for (const phase of MENUS) {
    const table = new Table({ phase }).plug(0);
    table.step();
    expect(`phase ${phase}: bottom button`, table.set(0, [BOTTOM]).step(), START);
    expect(`phase ${phase}: Start`, table.set(0, [OPTIONS]).step(), START);
    expect(`phase ${phase}: right button`, table.set(0, [RIGHTMOST]).step(), phase === RESULT ? PAUSE : 0);
    expect(`phase ${phase}: left and top button`, table.set(0, [LEFTMOST, TOP]).step(), 0);
  }
});

test('eight directions: d-pad and stick', (expect) => {
  for (const player of [0, 1]) {
    const table = new Table({ phase: TITLE }).plug(0).plug(1);
    table.step();
    table.go(PLAY, 1);
    const own = (mask) => (player ? p2(mask) : mask);
    EIGHT.forEach((mask, i) => {
      const down = [[D_UP, UP], [D_DOWN, DOWN], [D_LEFT, LEFT], [D_RIGHT, RIGHT]].filter(([, bit]) => mask & bit).map(([button]) => button);
      expect(`d-pad ${maskName(mask)}`, table.set(player, down).step(), own(mask));
      expect('d-pad let go', table.set(player).step(), 0);
      expect(`stick at ${i * 45} degrees`, table.set(player, [], ...polar(i * 45)).step(), own(mask));
      expect('stick let go', table.set(player).step(), 0);
    });
  }
});

test('the stick and the d-pad together', (expect) => {
  const table = new Table().plug(0);
  table.step();
  expect('stick right, d-pad up', table.set(0, [D_UP], 1, 0).step(), RIGHT | UP);
  expect('stick right, d-pad left', table.set(0, [D_LEFT], 1, 0).step(), LEFT);
  expect('stick up right, d-pad left', table.set(0, [D_LEFT], ...polar(-45)).step(), LEFT | UP);
  expect('d-pad left and right at once', table.set(0, [D_LEFT, D_RIGHT]).step(), 0);
  expect('with the stick down', table.set(0, [D_LEFT, D_RIGHT], 0, 1).step(), DOWN);
});

test('equal slices and a round dead zone', (expect) => {
  let wrong = 0;
  const slices = new Map(EIGHT.map((mask) => [mask, 0]));
  for (let degrees = 0.05; degrees < 360; degrees += 0.1) {
    for (const [far, moves] of [[0.36, true], [0.34, false], [0.99, true]]) {
      const table = new Table().plug(0);
      table.step();
      const mask = table.set(0, [], ...polar(degrees, far)).step();
      if (mask !== (moves ? EIGHT[Math.floor((degrees + 22.5) / 45) % 8] : 0)) wrong++;
      if (far === 0.99) slices.set(mask, slices.get(mask) + 1);
    }
  }
  expect('wrong directions', wrong, 0);
  expect('tenths of a degree per direction', [...slices.values()], Array(8).fill(450));
  const worn = new Table().plug(0);
  worn.step();
  for (const [x, y] of [[0.2, 0], [-0.2, 0.1], [0, -0.22]]) expect(`resting at ${x}, ${y}`, worn.set(0, [], x, y).step(), 0);
});

test('no flicker at the borders', (expect) => {
  const wobble = (table, spot) => {
    let changes = 0;
    let last = table.set(0, [], ...spot(0)).step();
    for (let i = 1; i < 200; i++) {
      const now = table.set(0, [], ...spot(Math.sin(i * 2.4))).step();
      if (now !== last) changes++;
      last = now;
    }
    return changes;
  };
  for (let border = 22.5; border < 360; border += 45) {
    for (const from of [-10, 10]) {
      const table = new Table().plug(0);
      table.step();
      table.set(0, [], ...polar(border + from)).step();
      expect(`resting on ${border} degrees`, wobble(table, (off) => polar(border + off * 3, 0.9)), 0);
    }
  }
  for (const from of [0, 1]) {
    for (const far of [0.27, 0.3, 0.33, 0.35, 0.37]) {
      const table = new Table().plug(0);
      table.step();
      table.set(0, [], from, 0).step();
      expect(`resting at the dead zone, ${far.toFixed(2)} out`, wobble(table, (off) => [far + off * 0.02, 0]), 0);
    }
  }
  const turning = new Table().plug(0);
  turning.step();
  turning.set(0, [], ...polar(0)).step();
  expect('well past the border it turns', turning.set(0, [], ...polar(28)).step(), RIGHT | DOWN);
});

test('one push of the stick is one move in the title menu', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0);
  table.step();
  expect('down and somewhat right', table.set(0, [], ...polar(55)).step(), DOWN);
  table.set(0).step();
  expect('right and somewhat down', table.set(0, [], ...polar(35)).step(), RIGHT);
  expect('the kick-off has eight ways again', table.go(KICKOFF).step(), RIGHT | DOWN);
});

test('a held button waits when its meaning changes', (expect) => {
  const cases = [
    [TITLE, KICKOFF, 0], [TITLE, KICKOFF, 1], [HALF_TIME, KICKOFF, 0], [RESULT, KICKOFF, 0], [PAUSED, PLAY, 0], [PAUSED, GOLDEN_GOAL, 0],
    [PLAY, PAUSED, 0], [PLAY, HALF_TIME, 0], [PLAY, RESULT, 0], [GOAL, RESULT, 0], [RESULT, TITLE, 0],
  ];
  const all = [BOTTOM, RIGHTMOST, LEFTMOST, TOP, OPTIONS];
  const meaning = { [PAUSED]: [START, 0], [HALF_TIME]: [START, 0], [TITLE]: [START, 0], [RESULT]: [START, PAUSE] };
  for (const [from, to, mode] of cases) {
    for (const button of all) {
      const same = MENUS.includes(from) && MENUS.includes(to) && [BOTTOM, OPTIONS].includes(button); // it stays set, so it is no new press
      const table = new Table({ phase: from, mode }).plug(0);
      table.step();
      const before = table.set(0, [button]).step();
      expect(`${from} -> ${to}, button ${button} in the same frame`, table.go(to, mode).pads.mask(table.game, 0), same ? before : 0);
      expect(`${from} -> ${to}, button ${button} in the next frame`, table.step(), same ? before : 0);
      table.set(0).step();
      const again = table.set(0, [button]).step();
      const [confirm, back] = meaning[to] || [];
      if (confirm) expect(`${from} -> ${to}, button ${button} pressed again`, again, [BOTTOM, OPTIONS].includes(button) ? confirm : button === RIGHTMOST ? back : 0);
      else if (!again) expect(`${from} -> ${to}, button ${button} pressed again`, again, PASS);
    }
  }
  for (const [from, to] of [[TITLE, KICKOFF], [HALF_TIME, KICKOFF], [KICKOFF, PLAY], [PAUSED, PLAY]]) {
    const table = new Table({ phase: from }).plug(0).plug(1);
    table.step();
    table.set(0, [D_RIGHT]).set(1, [], 0, 1).step();
    expect(`directions held from ${from} to ${to}`, table.go(to).step(), RIGHT | DOWN);
  }
  const kickOff = new Table({ phase: KICKOFF }).plug(0);
  kickOff.step();
  kickOff.set(0, [RIGHTMOST]).step();
  expect('SHOOT held from the kick-off stays set, like a key', kickOff.go(PLAY).step(), SHOOT);
});

test('short presses and frames without or with several ticks', (expect) => {
  for (const phase of [PLAY, PAUSED]) {
    const bit = phase === PLAY ? PASS : START;
    const table = new Table({ phase }).plug(0);
    table.step();
    expect('no tick in the frame', table.set(0, [BOTTOM]).frame(0), []);
    expect('let go before the tick', table.set(0).frame(2), [bit, 0]);
    expect('held for a frame of three', table.set(0, [BOTTOM]).frame(3), [bit, bit, bit]);
    expect('and let go', table.set(0).frame(2), [0, 0]);
    table.set(0, [], 0, -1).frame(0);
    expect('a flick of the stick', table.set(0).frame(2), [UP, 0]);
    table.set(0, [], -1, 0).frame(0);
    expect('a flick left, then right', table.set(0, [], 1, 0).frame(2), [RIGHT, RIGHT]);
  }
});

test('one player: every pad is player 1', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0).plug(2);
  table.step();
  table.set(2, [BOTTOM]).step();
  table.go(PLAY);
  table.set(2).step();
  expect('both', table.set(0, [RIGHTMOST]).set(2, [D_LEFT]).step(), SHOOT | LEFT);
  expect('one that joins', table.plug(1).set(1, [TOP]).step(), SHOOT | LEFT | RAGE);
  expect('line', table.line(), 'PAD 1: P1 VAMPIRE FC | PAD 2: P1 VAMPIRE FC | PAD 3: P1 VAMPIRE FC');
});

test('two players and two pads: the one used first is player 1', (expect) => {
  for (const first of [0, 1]) {
    const second = 1 - first;
    const table = new Table({ phase: TITLE }).plug(0).plug(1);
    table.step();
    table.set(first, [TOP]).step();
    table.set(first).set(second, [TOP]).step();
    expect('line on the title', table.set(second).line(), 'PAD 1: P1 | PAD 2: P1, OR P2 IN 2P');
    expect('both work the menu', table.set(second, [BOTTOM]).step(), START);
    table.set(second).go(KICKOFF, 1).step();
    expect(`pad ${first} was first`, table.set(first, [LEFTMOST]).step(), TACKLE);
    expect(`pad ${second} was second`, table.set(first).set(second, [LEFTMOST]).step(), p2(TACKLE));
    expect('line', table.line(), 'PAD 1: P1 VAMPIRE FC | PAD 2: P2 PLASMA FC');
  }
  const waiting = new Table({ phase: TITLE }).plug(0).plug(1);
  waiting.set(1, [BOTTOM]).step(); // the pad at slot 0 has not been used, but somebody holds it
  waiting.set(1).go(KICKOFF, 1).step();
  expect('the unused pad is player 2', waiting.set(0, [LEFTMOST]).step(), p2(TACKLE));
});

test('two players and one pad: it is player 2', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0);
  table.step();
  expect('line on the title', table.line(), 'PAD 1: P1, OR P2 IN 2P');
  table.go(PLAY, 1);
  expect('it moves player 2', table.set(0, [LEFTMOST, D_UP]).step(), p2(TACKLE | UP));
  expect('Start pauses', table.set(0, [OPTIONS]).step(), PAUSE);
  table.go(PAUSED);
  table.set(0).step();
  expect('and resumes', table.set(0, [OPTIONS]).step(), p2(START));
  expect('line', table.line(), 'PAD 1: P2 PLASMA FC | KEYBOARD: P1 VAMPIRE FC');
  expect('line next to touch', table.line(true), 'PAD 1: P2 PLASMA FC | TOUCH: P1 VAMPIRE FC');
});

test('nobody changes sides during a match', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0);
  table.set(0, [TOP]).step();
  table.set(0).go(PLAY, 1).step();
  table.plug(1).step();
  expect('the first pad stays player 2', table.set(0, [LEFTMOST]).step(), p2(TACKLE));
  table.set(0).step();
  expect('one that joins helps player 1', table.set(1, [LEFTMOST]).step(), TACKLE);
  table.set(1).step();
  table.plug(2).set(2, [LEFTMOST, OPTIONS]).step();
  expect('a third one does nothing', table.step(), 0);
  expect('line', table.line(), 'PAD 1: P2 PLASMA FC | PAD 2: P1 VAMPIRE FC | PAD 3: NOT IN THIS MATCH');
  table.set(2).go(PAUSED).step();
  expect('except in the menus', table.set(2, [BOTTOM]).step(), START);
  table.set(2).unplug(2).go(RESULT).step();
  table.go(KICKOFF).step();
  expect('a rematch leaves them as they were', table.set(0, [LEFTMOST]).set(1, [TOP]).step(), p2(TACKLE) | RAGE);
  table.set(0).set(1).go(RESULT).step();
  table.go(TITLE).step();
  table.go(KICKOFF, 1).step();
  expect('from the title it is by first use again', table.set(0, [LEFTMOST]).set(1, [TOP]).step(), TACKLE | p2(RAGE));
});

test('a pad that drops out and comes back', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0, { id: 'twin' }).plug(1, { id: 'twin' });
  table.step();
  table.set(0, [TOP]).step();
  table.set(0).go(PLAY, 1).step();
  table.set(1, [TOP]).step();
  table.set(1).step();
  expect('nothing lost', table.lost, false);
  table.unplug(0).step();
  expect('lost', [table.lost, table.pads.missing], [true, true]);
  expect('line', table.line(), 'PAD 1: DISCONNECTED | PAD 2: P2 PLASMA FC');
  expect('only once', [table.step(), table.lost], [0, false]);
  table.plug(0, { id: 'twin' }).set(0, [LEFTMOST]);
  expect('what is down when it comes back does nothing', table.step(), 0);
  expect('not missing any more', table.pads.missing, false);
  table.set(0).step();
  expect('its old player', table.set(0, [LEFTMOST]).step(), TACKLE);
  table.unplug(0).unplug(1).step();
  table.plug(2, { id: 'twin' }).step();
  expect('also in another slot', table.set(2, [LEFTMOST]).step(), TACKLE);

  const spare = new Table({ phase: TITLE }).plug(0).plug(1);
  spare.step();
  spare.set(0, [TOP]).step();
  spare.set(0).go(PLAY, 1).step();
  spare.set(1, [TOP]).step();
  spare.unplug(0).set(1).step();
  expect('a different pad takes over for the lost one', spare.plug(3).set(3, [LEFTMOST]).step(), TACKLE);
  spare.set(3).plug(0).step();
  expect('and the old one still works', spare.set(0, [LEFTMOST]).step(), TACKLE);
});

test('only a pad in use counts as lost', (expect) => {
  const table = new Table({ phase: TITLE }).plug(0).plug(1);
  table.step();
  table.set(0, [BOTTOM]).step();
  table.set(0).go(PLAY).step();
  table.unplug(1).step();
  expect('one nobody touched', table.lost, false);
  table.step(1, RIGHT);
  table.unplug(0).step();
  expect('one put down for the keyboard', table.lost, false);
  const two = new Table({ phase: TITLE }).plug(0);
  two.step();
  two.go(PLAY, 1).step(1, RIGHT | TACKLE);
  two.unplug(0).step();
  expect("player 1's keys do not count for player 2's pad", two.lost, true);
});

test('who has a pad in hand', (expect) => {
  const [none, menus, second, both] = [[false, false, false], [true, false, true], [false, false, true], [true, true, true]];
  const table = new Table({ phase: TITLE }).plug(0);
  table.step();
  expect('not used yet', table.pads.inHand(), second);
  table.set(0, [TOP]).step();
  expect('used', table.pads.inHand(), menus);
  table.set(0).step(1, RIGHT);
  expect('back to the keyboard', table.pads.inHand(), second);
  table.go(PLAY, 1).step();
  expect('a match for two', table.pads.inHand(), second);
  table.set(0, [TOP]).step();
  table.set(0).step(1, p2(RIGHT));
  expect('player 2 went to the numeric keypad', table.pads.inHand(), none);
  table.plug(1).set(1, [TOP]).step();
  table.set(0, [TOP]).step();
  expect('a pad each', table.pads.inHand(), both);
  table.set(0).set(1).unplug(0).step();
  expect("player 2's dropped out", table.pads.inHand(), [true, true, false]);
  table.plug(0).step();
  expect('and is back', table.pads.inHand(), both);
  table.go(RESULT).step();
  expect('on the result, for the rematch', table.pads.inHand(), both);
});

test('coming back to the window', (expect) => {
  for (const phase of [TITLE, PAUSED, PLAY]) {
    const table = new Table({ phase }).plug(0);
    table.step();
    table.set(0, [BOTTOM], 1, 0).step();
    table.pads.release();
    expect('away', table.pads.mask(table.game, 0), 0);
    expect('back with it still down', table.step(), 0);
    expect('the stick alone', table.set(0, [], 1, 0).step(), 0);
    table.set(0).step();
    expect('pressed again', table.set(0, [], 1, 0).step(), RIGHT);
    table.set(0).step();
    table.pads.release();
    table.plug(1).set(1, [BOTTOM]);
    expect('a pad that came meanwhile, with a button down', table.step(), 0);
  }
});

test('the press that makes a pad known counts; a stick must rest first', (expect) => {
  const table = new Table({ phase: TITLE });
  expect('button', table.plug(0).set(0, [BOTTOM]).step(), START);
  expect('stuck stick', table.plug(1).set(1, [], 0.6, 0).step(), START);
  table.go(PLAY).set(0).step();
  expect('still stuck', table.step(), 0);
  table.set(1).step();
  expect('after resting', table.set(1, [], 0.6, 0).step(), RIGHT);
});

test('unknown pads never press anything', (expect) => {
  const table = new Table({ phase: PLAY }).plug(0, { mapping: '', buttons: 12, axes: [-1, 1, -1] });
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let pressed = 0;
  for (let i = 0; i < 2000; i++) {
    table.go(i % 8, i % 2);
    for (const button of table.slots[0].buttons) Object.assign(button, { pressed: random() < 0.3, value: random() });
    table.slots[0].axes = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1];
    pressed |= table.step(2);
  }
  expect('pressed', pressed, 0);
  expect('it says so', table.line(), 'THIS BROWSER DOES NOT KNOW YOUR PAD');
  expect('losing it does not matter', [table.unplug(0).step(), table.lost], [0, false]);
  const resting = new Table().plug(0, { mapping: '', axes: [-1, 1] });
  resting.slots[0].buttons[7].pressed = true;
  resting.step();
  resting.step();
  expect('a trigger that is down all along says nothing', resting.line(), '');
});

test('odd reports do no harm', (expect) => {
  const table = new Table().plug(0, { buttons: 2, axes: [] });
  expect('few buttons, no axes', table.step(), 0);
  table.slots[0].axes = [NaN, 1];
  expect('no number', table.step(), 0);
  expect('nothing connected', table.unplug(0).step(), 0);
  table.slots = [];
  expect('an empty list', table.step(), 0);
  expect('nobody there', table.pads.connected, false);
});

console.log(`GAMEPAD TEST RESULT: ${failed ? 'FAIL' : 'PASS'}`);
process.exitCode = failed ? 1 : 0;
