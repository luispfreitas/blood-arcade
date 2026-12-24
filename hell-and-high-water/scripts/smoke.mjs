#!/usr/bin/env node
// The wasm core on its own: no imports, same presses same night, steady memory, speed, and sane sound.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { load, BTN, GET, PHASE } from './core.mjs';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

const imports = WebAssembly.Module.imports(new WebAssembly.Module(fs.readFileSync(new URL('../web/hell-and-high-water.wasm', import.meta.url))));
check('the wasm imports nothing', imports.length === 0);

/** Presses that change every now and then, from a number of their own. */
function* presses(seed) {
  let r = seed;
  for (;;) {
    r = (Math.imul(r, 1103515245) + 12345) >>> 0;
    const keys = (r >>> 8) & (BTN.UP | BTN.DOWN | BTN.LEFT | BTN.RIGHT | BTN.DROP);
    for (let i = 0; i < 20 + ((r >>> 16) % 40); i++) yield keys;
  }
}

/** Plays part of a night and sums up its picture and sound. */
function night(valley, seed, { muted = false, ticks = 2400 } = {}) {
  const core = load();
  core.exports.hw_set_muted(core.handle, muted ? 1 : 0);
  core.start(valley);
  const keys = presses(seed);
  const picture = crypto.createHash('sha256');
  const sound = crypto.createHash('sha256');
  for (let i = 0; i < ticks; i++) {
    sound.update(core.step(keys.next().value));
    if (i % 60 === 0) picture.update(core.draw());
  }
  return { hash: core.hash(), picture: picture.digest('hex'), sound: sound.digest('hex') };
}

const [first, again, otherValley, otherKeys, silent] = [night(1, 1), night(1, 1), night(2, 1), night(1, 2), night(1, 1, { muted: true })];
check('same valley and same presses: same night, picture and sound', JSON.stringify(first, String) === JSON.stringify(again, String), first.hash.toString(16));
check('another valley is another night', first.hash !== otherValley.hash);
check('other presses make another night', first.hash !== otherKeys.hash);
check('turning the sound off changes nothing but the sound', first.hash === silent.hash && first.picture === silent.picture && first.sound !== silent.sound);

const core = load();
core.start(3);
const before = core.hash();
check('a picture of the wrong size is refused', core.exports.hw_draw(core.handle, core.exports.blood_alloc(64, 16), 16) === 0 && core.hash() === before);

// Sound: how loud it is where, in dB below the loudest possible.
const loudness = (ticks, keys = () => 0) => {
  let sum = 0;
  let n = 0;
  let peak = 0;
  for (let i = 0; i < ticks; i++) for (const v of core.step(keys())) { sum += v * v; n++; peak = Math.max(peak, Math.abs(v)); }
  return { db: 10 * Math.log10(sum / n / 32768 ** 2 + 1e-12), peak };
};
core.exports.hw_reset(core.handle, 3);
const levels = { title: loudness(600) };
core.start(3);
levels.start = loudness(400);
levels['big fire'] = (loudness(4200), loudness(600));
core.press(BTN.PAUSE);
levels.pause = (loudness(180), loudness(180));
core.exports.hw_set_muted(core.handle, 1);
levels.off = loudness(60);
const say = Object.entries(levels).map(([name, { db, peak }]) => `${name} ${db.toFixed(0)} dB peak ${peak}`).join(', ');
check('the sound is there, leaves room, and rests in the pause', levels.start.db > -45 && levels['big fire'].db > levels.start.db && levels['big fire'].db < -12
  && Object.values(levels).every((l) => l.peak < 32700) && levels.pause.db < -50 && levels.off.peak === 0, say);

// Memory and speed, over a night that burns as much as it can, and over new starts.
core.exports.hw_set_muted(core.handle, 0);
const bytes = core.memory.buffer.byteLength;
const times = { tick: [], picture: [] };
core.start(1);
for (let i = 0; core.get(GET.PHASE) !== PHASE.RESULT; i++) {
  let start = performance.now();
  core.step(i % 3 === 0 ? BTN.DROP : 0);
  times.tick.push(performance.now() - start);
  if (i % 4) continue;
  start = performance.now();
  core.draw();
  times.picture.push(performance.now() - start);
}
for (let valley = 1; valley <= 30; valley++) { core.exports.hw_reset(core.handle, valley); core.step(0); }
check('memory does not grow over a night and thirty new starts', core.memory.buffer.byteLength === bytes, `${(bytes / 1048576).toFixed(1)} MiB, then ${(core.memory.buffer.byteLength / 1048576).toFixed(1)}`);
for (const [name, all] of Object.entries(times)) {
  const sorted = all.slice(100).sort((a, b) => a - b);
  const at = (share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))].toFixed(2);
  console.log(`INFO  one ${name}: half under ${at(0.5)} ms, 95% under ${at(0.95)} ms, longest ${at(1)} ms (a 60th of a second is 16.67)`);
}
process.exit(failures ? 1 : 0);
