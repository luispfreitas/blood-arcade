#!/usr/bin/env node
// The wasm core on its own: same input same match, steady memory, mirrored caverns, rounds that end, the menus, the
// lessons, the sound and the speed.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import { load, W, H, TOP, PIXELS, BTN, GET, MODE, PHASE, KIND, DEVICE, SOUND_FRAMES } from './core.mjs';
import { playMatch } from './player.mjs';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

/** Plays a match and sums up every 100th picture and all that decides it. */
function matchSum(seed, names, core = load()) {
  const sum = crypto.createHash('sha256');
  let ticks = 0;
  const match = playMatch(core, seed, names, () => {
    if (ticks++ % 100) return;
    core.draw();
    sum.update(core.frame);
  });
  return { sum: sum.digest('hex'), match };
}

const PAIR = ['normal', 'masher'];
const used = load();
const [first, again, other] = [matchSum(1, PAIR), matchSum(1, PAIR), matchSum(2, PAIR, used)];
const afterOther = matchSum(1, PAIR, used);
check('same cavern and same buttons give the same match', first.sum === again.sum, `${first.match.ticks} ticks, ${first.match.wins.join('-')}`);
check('also after another match', first.sum === afterOther.sum);
check('another seed gives another match', first.sum !== other.sum);

const core = load();
let crooked = 0;
let blocked = 0;
for (let seed = 1; seed <= 60; seed++) {
  core.start(seed);
  for (let y = TOP; y < H - 4; y++) {
    for (let x = 0; x < W / 2; x++) if ((core.cells[y * W + x] & 7) !== (core.cells[y * W + W - 1 - x] & 7)) crooked++;
  }
  const kindAt = (x, y) => core.cells[y * W + x] & 7;
  for (const x of [64, 447]) if (kindAt(x, 113) !== KIND.WOOD || kindAt(x, 105) !== KIND.AIR) blocked++;
}
check('both halves of a new cavern are the same', crooked === 0, `60 caverns, ${crooked} cells differ`);
check('both miners start on a plank with room round them', blocked === 0);

core.start(1);
core.step(0);
const ticks = core.exports.sp_get(core.handle, 13);
core.step(0, PIXELS - 1);
check('a buffer of the wrong size advances nothing', core.exports.sp_get(core.handle, 13) === ticks);

let longest = 0;
let unfinished = 0;
for (let seed = 1; seed <= 6; seed++) {
  for (const names of [['hider', 'hider'], ['statue', 'statue'], ['masher', 'hider']]) {
    const match = playMatch(core, seed, names);
    longest = Math.max(longest, ...match.rounds.map((r) => r.seconds));
    if (!match.isOver) unfinished++;
  }
}
check('the magma ends every round, also when nobody fights', longest < 27 && unfinished === 0, `longest ${longest.toFixed(1)} s`);

menus();
lessons();
sound();
speed();
process.exit(failures ? 1 : 0);

function run(count, buttons = 0) { for (let i = 0; i < count; i++) core.step(buttons); }
function press(buttons) { core.step(buttons); core.step(0); }

function menus() {
  const mode = () => core.get(GET.MODE);
  core.open(3);
  run(20);
  check('it opens on the title', mode() === MODE.TITLE);
  press(BTN.RIGHT);
  press(BTN.RIGHT);
  check('right makes the computer better', core.get(GET.LEVEL) === 2);
  core.exports.sp_set(core.handle, 5, 4);
  press(BTN.START);
  check('start begins a match against the computer', mode() === MODE.ALONE && core.get(GET.PHASE) === PHASE.READY);
  run(150);
  press(BTN.PAUSE);
  const at = core.get(GET.TICKS);
  run(30);
  check('pause stops the match', core.get(GET.PAUSED) === 1 && core.get(GET.TICKS) === at);
  press(BTN.PAUSE);
  run(5);
  check('pause again goes on', core.get(GET.PAUSED) === 0 && core.get(GET.TICKS) > at);
  // Three matches of doing nothing. The computer may lose one by its own fault, and the wins in a row have to agree.
  let lost = 0;
  let streak = 4;
  let isCounted = true;
  for (let n = 0; n < 3; n++) {
    if (n > 0) {
      run(60);
      press(BTN.START);
      isCounted &&= mode() === MODE.ALONE && core.get(GET.ROUND) === 1;
    }
    for (let left = 60 * 60 * 6; core.get(GET.PHASE) !== PHASE.RESULT && left > 0; left--) core.step(0);
    const [mine, theirs] = [core.get(GET.WINS), core.get(GET.WINS + 1)];
    if (theirs > mine) lost++;
    if (mine !== theirs) streak = mine > theirs ? streak + 1 : 0;
    isCounted &&= core.get(GET.PHASE) === PHASE.RESULT && core.get(GET.STREAK + 2) === streak && core.get(GET.BEST + 2) >= 4;
  }
  check('doing nothing loses to the hard computer', lost >= 2, `${lost} of 3 matches`);
  check('one match leads to the next, and wins in a row are counted', isCounted);
  run(60);
  press(BTN.DOWN);
  press(BTN.START);
  check('the result leads back to the title', mode() === MODE.TITLE);
  run(20);
  press(BTN.DOWN);
  press(BTN.START);
  check('the second line starts a match for two', mode() === MODE.TWO);
  core.exports.sp_pause(core.handle);
  check('the page can pause it', core.get(GET.PAUSED) === 1);
}

/** Does what each lesson asks for. */
function lessons() {
  core.open(4);
  run(20);
  press(BTN.DOWN);
  press(BTN.DOWN);
  press(BTN.START);
  const seen = [];
  let tick = 0;
  while (core.get(GET.MODE) === MODE.LEARN && tick < 60 * 240) {
    const lesson = core.get(GET.LESSON);
    if (seen.at(-1) !== lesson) {
      seen.push(lesson);
      core.exports.sp_cpu(core.handle, 0, lesson === 5 ? 2 : 255); // crossing the cavern is for a computer player
    }
    core.step(lessonButtons(lesson, tick++));
  }
  check('the lessons can be done one after the other', seen.join() === '0,1,2,3,4,5,6,7' && core.get(GET.MODE) === MODE.TITLE, `${seen}, ${(tick / 60).toFixed(0)} s`);
}

function lessonButtons(lesson, t) {
  const climb = (t % 50 < 8 ? BTN.HOP : t % 50 < 12 ? 0 : BTN.HOP | BTN.UP);
  switch (lesson) {
    case 0: return (t % 80 < 40 ? BTN.RIGHT : BTN.LEFT) | (t % 40 < 10 ? BTN.HOP : 0);
    case 1: return climb;
    case 2: return BTN.LEFT | (t % 90 < 80 ? BTN.FIRE : 0);
    case 3: return (t % 60 < 30 ? BTN.RIGHT : BTN.RIGHT | BTN.UP) | (t % 60 === 5 || t % 60 === 35 ? BTN.FIRE : 0);
    case 4: return [BTN.RIGHT, BTN.LEFT, BTN.UP, BTN.RIGHT | BTN.UP][Math.floor(t / 80) % 4] | (t % 80 > 10 && t % 80 < 60 ? BTN.FIRE : 0);
    case 6: return climb;
    default: return t % 20 < 10 ? BTN.FIRE : 0;
  }
}

function sound() {
  core.open(1);
  core.exports.sp_device(core.handle, 0, DEVICE.KEYS);
  const count = (seconds, buttons = 0) => {
    let frames = 0;
    let peak = 0;
    let power = 0;
    for (let i = 0; i < seconds * 60; i++) {
      const made = core.stepWithSound(i % 40 < 20 ? buttons : 0);
      frames += made;
      for (let k = 0; k < made * 2; k++) {
        peak = Math.max(peak, Math.abs(core.sound[k]));
        power += core.sound[k] ** 2;
      }
    }
    return { frames, peak, level: 10 * Math.log10(power / (frames * 2) / 32768 ** 2) };
  };
  const title = count(10);
  check('a second of sound is 32768 frames', Math.abs(title.frames - 327680) <= 1, `${title.frames} in 10 s, at most ${SOUND_FRAMES} a tick`);
  check('the title has a tune', title.level > -34 && title.level < -14, `${title.level.toFixed(1)} dB, peak ${title.peak}`);
  press(BTN.START);
  const play = count(8, BTN.FIRE | BTN.RIGHT);
  check('a match can be heard and does not clip', play.level > -36 && play.peak < 32767, `${play.level.toFixed(1)} dB, peak ${play.peak}`);
  press(BTN.MUTE);
  check('M silences it', count(1).peak === 0 && core.get(GET.MUTED) === 1);
}

function speed() {
  const bytes = core.memory.buffer.byteLength;
  const times = { 'step with sound': [], draw: [] };
  let falling = 0;
  for (let seed = 1; seed <= 4; seed++) {
    core.start(seed, [1, 1]);
    for (let i = 0; i < 3000; i++) {
      for (const [name, act] of [['step with sound', () => core.stepWithSound(0)], ['draw', () => core.draw()]]) {
        const start = performance.now();
        act();
        times[name].push(performance.now() - start);
      }
      falling = Math.max(falling, core.get(GET.FALLING));
    }
  }
  check('memory does not grow while playing', core.memory.buffer.byteLength === bytes, `${bytes / 1024} KiB`);
  for (const [name, all] of Object.entries(times)) {
    const sorted = all.slice(400).sort((a, b) => a - b);
    const at = (share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))].toFixed(2);
    console.log(`INFO  ${name}: median ${at(0.5)} ms, 99% under ${at(0.99)} ms, worst ${at(1)} ms (a tick has 16.67)`);
  }
  console.log(`INFO  most cells falling in one tick: ${falling}`);
}
