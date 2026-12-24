#!/usr/bin/env node
// What made-up gamepads press, and when they must not. Tests web/gamepad.js in plain Node.
// Usage: node scripts/gamepad-test.mjs
import { Gamepads } from '../web/gamepad.js';

const [UP, DOWN, LEFT, RIGHT, DROP, START, PAUSE] = [1, 2, 4, 8, 16, 32, 64];
const [AIR, MENU] = [false, true];

let failures = 0;
function check(name, got, want) {
  const isOk = got === want;
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${isOk ? '' : `  (${got} instead of ${want})`}`);
  if (!isOk) failures++;
}

const pad = (down = [], x = 0, y = 0, mapping = 'standard') => ({
  connected: true, mapping, axes: [x, y, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })),
});
/** Pads that have been looked at once, with nothing pressed. */
const ready = (isMenu = AIR) => {
  const pads = new Gamepads();
  pads.read([pad()], isMenu);
  pads.mask();
  return pads;
};
const look = (pads, isMenu, ...list) => { pads.read(list, isMenu); return pads.mask(); };

let pads = ready();
check('any of the four buttons drops water', [0, 1, 2, 3].every((b) => look(ready(), AIR, pad([b])) === DROP), true);
check('so do the shoulder buttons and triggers', [4, 5, 6, 7].every((b) => look(ready(), AIR, pad([b])) === DROP), true);
check('Start pauses in the air', look(ready(), AIR, pad([9])), PAUSE);
check('Start starts in a menu', look(ready(MENU), MENU, pad([9])), START);
check('the bottom button chooses in a menu', look(ready(MENU), MENU, pad([0])), DROP);
check('the right one goes back', look(ready(MENU), MENU, pad([1])), PAUSE);
check('the d-pad flies', look(ready(), AIR, pad([12, 14])), UP | LEFT);
check('the stick flies in eight directions', look(ready(), AIR, pad([], 0.7, 0.7)), RIGHT | DOWN);
check('in a menu it has four', look(ready(MENU), MENU, pad([], 0.6, 0.7)), DOWN);
check('a worn stick at rest does nothing', look(ready(), AIR, pad([], 0.2, -0.2)), 0);
check('a pad the browser does not know does nothing', look(ready(), AIR, pad([0], 1, 0, '')), 0);
check('an empty slot does no harm', look(ready(), AIR, null, pad([0])), DROP);

pads = ready();
pads.read([pad([0])], AIR);
pads.read([pad()], AIR);
check('a press shorter than a tick counts for one', pads.mask(), DROP);
check('and only for one', pads.mask(), 0);

pads = ready(MENU);
look(pads, MENU, pad([0]));
check('what closed a menu does nothing in the air', look(pads, AIR, pad([0])), 0);
look(pads, AIR, pad());
check('until it has been let go', look(pads, AIR, pad([0])), DROP);

pads = ready();
pads.release();
check('what is down when the player comes back does nothing', look(pads, AIR, pad([0], 1, 0)), 0);
look(pads, AIR, pad());
check('until it has been let go too', look(pads, AIR, pad([0], 1, 0)), DROP | RIGHT);

process.exit(failures ? 1 : 0);
