#!/usr/bin/env node
// The wasm core on its own: same input same night, steady memory, speed, sound levels, links. Runs its parts on three
// threads and takes a few seconds.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { load, playOn, press, BTN, GET, PHASE, MODE, LINK, WATCHES, WATCH_TICKS, LINK_MOST } from './core.mjs';

const results = [];
const check = (name, isOk, note = '') => results.push([isOk, name, note]);
const info = (name, note) => results.push([null, name, note]);
const at = (phase) => (core) => core.get(GET.PHASE) === phase;

/** A core on the title of a night, played before. */
function ready(year = 2026, month = 12, day = 24) {
  const core = load();
  core.x.nwo_set_date(core.handle, year, month, day);
  core.x.nwo_set_learned(core.handle, 1);
  for (let i = 0; i < 20; i++) core.step(0);
  return core;
}

/** Plays a night through all its screens and hands every tick to `see`. */
function night(core, player, see = () => {}) {
  press(core, BTN.STRIKE);
  playOn(core, player, (c) => { see(c); return at(PHASE.RESULT)(c); });
  return core;
}

const PARTS = {
  determinism() {
    const sums = [['novice', 24], ['novice', 24], ['novice', 25], ['expert', 24]].map(([player, day]) => {
      const sum = crypto.createHash('sha256');
      let ticks = 0;
      night(ready(2026, 12, day), player, (core) => {
        sum.update(new Uint8Array(core.samples().buffer, core.samples().byteOffset, 2184));
        if (ticks++ % 40 === 0) sum.update(core.draw());
      });
      return sum.digest('hex');
    });
    check('same day and same buttons: same pictures and same sound', sums[0] === sums[1]);
    // What is only shown must not reach the rules: every tick of a night, with and without it.
    const states = [false, true].map((isPlain) => {
      const core = ready(2026, 12, 24);
      if (isPlain) for (const [name, value] of [['muted', 1], ['still', 1], ['hand', 2]]) core.x[`nwo_set_${name}`](core.handle, value);
      const sum = crypto.createHash('sha256');
      night(core, 'novice', () => sum.update(String(core.hash())));
      return sum.digest('hex');
    });
    check('sound, reduced motion and the hand do not change the rules', states[0] === states[1]);
    const core = ready(2026, 12, 24);
    const frames = Array.from({ length: 600 }, () => core.step(0));
    const isEven = frames.every((n, i) => (n === 546 || n === 547) && (i < 60 || frames.slice(i - 60, i).reduce((a, b) => a + b) === 32768));
    check('every second has 32768 frames of sound', isEven);
    check('another day is another night', sums[0] !== sums[2]);
    check('other buttons lead elsewhere', sums[0] !== sums[3]);
  },

  speed() {
    const core = ready();
    const times = { step: [], draw: [] };
    const levels = {};
    let bytes = 0;
    night(core, 'novice', (c) => {
      const buttons = c.get(GET.PHASE) === PHASE.WATCH ? c.think('novice') : 0;
      let start = performance.now();
      const frames = c.step(buttons);
      times.step.push(performance.now() - start);
      const level = (levels[c.get(GET.PHASE)] ??= { peak: 0, clipped: 0 });
      for (const sample of c.samples().subarray(0, frames * 2)) {
        level.peak = Math.max(level.peak, Math.abs(sample));
        if (Math.abs(sample) >= 32760) level.clipped++;
      }
      start = performance.now();
      c.draw();
      times.draw.push(performance.now() - start);
      bytes ||= c.memory.buffer.byteLength;
    });
    check('memory does not grow in a whole night', core.memory.buffer.byteLength === bytes, `${(bytes / 1048576).toFixed(1)} MiB`);
    for (const [name, all] of Object.entries(times)) {
      const sorted = all.slice(300).sort((a, b) => a - b);
      const share = (s) => sorted[Math.floor(sorted.length * s)];
      check(`${name} is quick enough`, share(0.99) < 5, `median ${share(0.5).toFixed(2)} ms, 99% under ${share(0.99).toFixed(2)} ms; a tick has 16.67`);
    }
    const watch = levels[PHASE.WATCH];
    check('a watch can be heard and does not clip', watch.peak > 6000 && watch.clipped < 200, `peak ${watch.peak}, ${watch.clipped} samples at the limit`);
    core.x.nwo_set_muted(core.handle, 1);
    core.step(BTN.STRIKE);
    for (let i = 0; i < 90; i++) core.step(0);
    check('muted is silent', core.samples().every((sample) => sample === 0));
    core.x.nwo_set_muted(core.handle, 0);
  },

  links() {
    const sizes = [];
    const all = [];
    for (let i = 0; i < 24; i++) {
      const core = night(ready(2027, 1 + (i % 12), 3 + i), ['novice', 'steady', 'careless', 'camper'][i % 4]);
      const link = core.link(false);
      all.push(link);
      sizes.push([link.length, core.get(GET.COUNT), core.link(true).length]);
      const reader = load();
      const said = reader.open(link);
      const same = ['NIGHT', 'COUNT', 'SCORE'].every((key) => reader.get(GET[key]) === core.get(GET[key]));
      if (said !== LINK.OPEN || !same || reader.get(GET.MODE) !== MODE.REPLAY) check(`night ${i} comes through its link`, false, `said ${said}`);
    }
    check('24 nights come through their links', true);
    const perWatch = sizes.map(([letters, watches]) => (letters * 0.75) / watches);
    info('size of a watch in a link', `${Math.round(Math.min(...perWatch))} to ${Math.round(Math.max(...perWatch))} bytes; longest replay ${Math.max(...sizes.map((s) => s[0]))} letters, relay ${Math.max(...sizes.map((s) => s[2]))}; the limit is ${LINK_MOST}`);

    // Frantic play is the worst case: every button changes at random.
    const core = ready();
    press(core, BTN.STRIKE);
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647);
    let buttons = 0;
    for (let i = 0; i < 40000 && !at(PHASE.RESULT)(core); i++) {
      if (random() % 6 === 0) buttons ^= 1 << (random() % 6);
      core.step(at(PHASE.WATCH)(core) ? buttons : 0);
    }
    const frantic = core.link(false);
    check('ten changes a second for six watches still fit in a link', frantic.length > 0 && frantic.length <= LINK_MOST && load().open(frantic) === LINK.OPEN, `${frantic.length} letters`);

    const reader = ready();
    const before = reader.hash();
    let refused = 0;
    const link = all[0];
    let tried = 0;
    for (let i = 7; i < link.length - 1; i += 3) {
      tried++;
      const said = reader.open(link.slice(0, i) + (link[i] === 'A' ? 'B' : 'A') + link.slice(i + 1));
      if (said === LINK.BROKEN || said === LINK.OTHER_RULES) refused++;
    }
    check('a link with one wrong letter is refused', refused === tried, `${refused} of ${tried}`);
    const answers = {
      'cut off': reader.open(link.slice(0, 300)), 'odd letters': reader.open('replay=%00<b>'), empty: reader.open('relay='),
      'too long': reader.open(`replay=${'A'.repeat(LINK_MOST)}`), 'not a link': reader.open('about'), 'other rules': reader.open(`replay=Zz${link.slice(9)}`),
    };
    check('other links are refused, each with its reason', JSON.stringify(Object.values(answers)) === JSON.stringify([3, 3, 3, 4, 0, 2]), JSON.stringify(answers));
    check('a refused link leaves the title as it was', at(PHASE.TITLE)(reader) && reader.get(GET.NIGHT) === reader.get(GET.TODAY) && before !== 0n);
  },

  room() {
    // Nobody fights, so as many creatures as possible are there at once.
    const core = load();
    let most = 0;
    for (let n = 0; n < 1500; n++) most = Math.max(most, core.fight(n * 24, 0, 'idler', 0).leftOut);
    check('there is room for every creature on 1500 days', most === 0);
    const calm = [];
    for (let n = 0; n < 300; n++) {
      const r = core.fight(9800 + n, 0, 'idler', 0);
      if (r.stopped === WATCH_TICKS) calm.push(n);
    }
    check('no night holds itself', calm.length === 0, '300 nights without a player');
    let held = 0;
    for (let n = 0; n < 150; n++) {
      for (let watch = 0; watch < WATCHES; watch++) if (core.fight(9800 + n, watch, 'careless', n * 7 + watch).blood > 0) { held++; break; }
    }
    check('a careless player does not win', held <= 1, `${held} of 150 nights`);
  },

  lazy() {
    const core = load();
    // Standing at the heart must not be the way to play, with or without looking.
    for (const player of ['camper', 'masher']) {
      let held = 0;
      for (let n = 0; n < 100; n++) {
        for (let watch = 0; watch < WATCHES; watch++) if (core.fight(9800 + n, watch, player, n * 7 + watch).blood > 0) { held++; break; }
      }
      check(`standing at the heart seldom wins, ${player}`, held <= 28, `${held} of 100 nights`);
    }
  },
};

if (isMainThread) {
  const queue = Object.keys(PARTS);
  let failures = 0;
  const work = async () => {
    while (queue.length) {
      const part = queue.shift();
      const said = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: part });
        worker.once('message', resolve);
        worker.once('error', reject);
      });
      for (const [isOk, name, note] of said) {
        console.log(`${isOk === null ? 'INFO' : isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
        if (isOk === false) failures++;
      }
    }
  };
  await Promise.all(Array.from({ length: 3 }, work));
  process.exit(failures ? 1 : 0);
} else {
  PARTS[workerData]();
  parentPort.postMessage(results);
}
