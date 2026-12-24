#!/usr/bin/env node
// web/gamepad.js and web/touch-layout.js on their own, in plain Node.
// Usage: node scripts/page-test.mjs
import { Gamepads } from '../web/gamepad.js';
import { layOutTouch } from '../web/touch-layout.js';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

/* ── Gamepads ── */

const [UP, DOWN, LEFT, RIGHT, STRIKE, DASH, START, BACK] = Array.from({ length: 8 }, (_, bit) => 1 << bit);
const pad = (pressed = [], axes = [0, 0, 0, 0], more = {}) => ({
  id: 'pad', index: 0, connected: true, mapping: 'standard', axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), ...more,
});
/** Reads one look after the other, with one tick after each, and returns what the ticks got. */
function play(...looks) {
  const pads = new Gamepads();
  pads.read([pad()]);
  return looks.map((look) => {
    if (look === 'leave') pads.release();
    else pads.read(look === null ? [] : [look]);
    return pads.mask();
  });
}

check('buttons go by their place', JSON.stringify([0, 1, 2, 3, 8, 9].map((b) => play(pad([b]))[0])) === JSON.stringify([STRIKE, DASH, STRIKE, DASH, BACK, START]));
check('the d-pad and the stick have eight ways', play(pad([12, 15]))[0] === (UP | RIGHT) && play(pad([], [-0.7, 0.7, 0, 0]))[0] === (LEFT | DOWN));
check('a worn stick at rest does nothing', play(pad([], [0.2, -0.15, 0, 0]))[0] === 0);
check('the d-pad goes before the stick', play(pad([14], [0.9, 0, 0, 0]))[0] === LEFT);
{
  const pads = new Gamepads();
  pads.read([pad()]);
  pads.read([pad([0])]);
  pads.read([pad()]);
  check('a press between two ticks counts for one', pads.mask() === STRIKE && pads.mask() === 0);
}
check('what is held while coming back waits until it is let go', JSON.stringify(play(pad([0]), 'leave', pad([0]), pad([0]), pad(), pad([0]))) === JSON.stringify([STRIKE, 0, 0, 0, 0, STRIKE]));
{
  const pads = new Gamepads();
  pads.read([pad()]);
  pads.read([pad([0])]);
  check('losing a pad in use is told, and it lets go', pads.read([]).lost && (pads.mask(), pads.mask()) === 0 && !pads.connected);
}
{
  const pads = new Gamepads();
  pads.read([]);
  check('the press that shows a new pad counts', pads.read([pad([9])]).pressed && pads.mask() === START);
  check('a pad with an unknown layout presses nothing', !new Gamepads().read([pad([0], undefined, { mapping: '' })]).pressed);
}

/* ── Touch layout ── */

const SCREENS = [
  ['phone upright', 390, 844, 'below'], ['small phone upright', 360, 640, 'below'], ['smallest phone upright', 320, 568, 'below'],
  ['phone sideways', 844, 390, 'beside'], ['older phone sideways', 667, 375, 'beside'], ['smallest phone sideways', 568, 320, 'over'],
  ['tablet upright', 820, 1180, 'below'], ['tablet sideways', 1180, 820, 'below'], ['frame in an arcade page', 390, 600, 'below'],
];
for (const [name, w, h, place] of SCREENS) {
  const fit = layOutTouch(w, h);
  const high = (fit.width * 9) / 16;
  const isInside = fit.left >= 0 && fit.top >= 0 && fit.left + fit.width <= w + 0.5 && fit.top + high <= h + 0.5;
  const padTop = h - 10 - fit.pad;
  // The controls: d-pad left, buttons right, and the small buttons above them or in the upper corners.
  const isFree = fit.place === 'over' || (fit.place === 'beside'
    ? fit.left >= fit.pad - 16 - 0.5 && w - fit.left - fit.width >= fit.pad - 16 - 0.5
    : fit.top + high <= padTop - 10 - 44 + 0.5);
  check(`${name}: picture and controls fit`, isInside && isFree && fit.pad >= 110 && 2 * fit.pad + 20 <= w && (!place || fit.place === place),
    `${w}x${h}: ${fit.place}, picture ${Math.round(fit.width)} wide, d-pad ${Math.round(fit.pad)}`);
}
process.exit(failures ? 1 : 0);
