#!/usr/bin/env node
// The wasm core on its own: no imports, same input same day with and without sound, steady memory, fair starts, speed.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import { load, PIXELS, DAY_TICKS, GET, SCREEN, AUDIO_RATE } from './core.mjs';
import { playDay } from './player.mjs';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

/** Lets a made-up player play a day and sums up every 50th picture. `each` runs once per tick, as the page may do. */
function pictures(seed, player, each = () => {}) {
  const core = load();
  const sum = crypto.createHash('sha256');
  const day = playDay(core, seed, player, (tick) => {
    each(core, tick);
    if (tick % 50) return;
    core.draw();
    sum.update(core.frame);
  });
  return { sum: sum.digest('hex'), day };
}

const [first, again, otherTown, otherPlay] = [pictures(1, 'careful'), pictures(1, 'careful'), pictures(2, 'careful'), pictures(1, 'hunter')];
check('same town and same buttons give the same pictures', first.sum === again.sum, `${Math.round(first.day.end * DAY_TICKS)} ticks`);
check('another town gives other pictures', first.sum !== otherTown.sum);
check('other buttons give other pictures', first.sum !== otherPlay.sum);

// The page asks for sound only after a first key or touch, so the day must not depend on it.
let samples = 0;
let peak = 0;
const heard = pictures(1, 'careful', (core, tick) => {
  const sound = core.sound(tick % 500 < 490 ? SCREEN.PLAY : SCREEN.PAUSE);
  samples += sound.length;
  for (const sample of sound) peak = Math.max(peak, Math.abs(sample));
});
check('sound changes nothing in the day', heard.sum === first.sum && heard.day.score === first.day.score, `${heard.day.score} points`);
const seconds = Math.round(heard.day.end * DAY_TICKS) / 60;
check('a tick of play gives a tick of sound', Math.abs(samples / 2 / seconds / AUDIO_RATE - 1) < 0.001, `${(samples / 2 / seconds).toFixed(0)} pairs a second`);
check('the day can be heard and does not clip', peak > 8000 && peak < 32767, `peak ${peak} of 32767`);

const still = load();
still.reduceMotion(true);
const calm = playDay(still, 1, 'careful');
check('reduced motion changes nothing in the day', calm.score === first.day.score && calm.end === first.day.end);

const titled = load();
titled.reset(9);
for (let i = 0; i < 300; i++) {
  titled.idle(i * 24);
  titled.sound(SCREEN.TITLE);
}
const afterTitle = playDay(titled, 1, 'careful');
check('the title leaves nothing behind for the day', afterTitle.score === first.day.score && afterTitle.end === first.day.end);

const core = load();
core.reset(1);
core.step(0);
const tick = core.get(GET.TICK);
core.step(0, PIXELS - 1);
check('a buffer of the wrong size advances nothing', core.get(GET.TICK) === tick);

const towns = 300;
const sunnyStarts = [];
for (let seed = 1; seed <= towns; seed++) {
  core.reset(seed);
  core.step(0);
  if (core.get(GET.EXPOSURE) > 0) sunnyStarts.push(seed);
}
check('every day starts in the shade', sunnyStarts.length === 0, `${towns} towns, in the sun: ${sunnyStarts.length} ${sunnyStarts.slice(0, 8)}`);

core.reset(5);
const bytes = core.memory.buffer.byteLength;
const times = { step: [], draw: [], sound: [] };
for (let i = 0; i < 800; i++) {
  for (const [name, run] of [['step', () => core.step(i % 2 ? 16 : 9)], ['draw', () => core.draw()], ['sound', () => core.sound(SCREEN.PLAY)]]) {
    const start = performance.now();
    run();
    times[name].push(performance.now() - start);
  }
}
for (let i = 0; i < 400; i++) {
  core.idle(i * 18);
  core.icon(i % 4);
}
check('the core imports nothing', core.imports === 0);
check('memory does not grow while playing', core.memory.buffer.byteLength === bytes);
for (const [name, all] of Object.entries(times)) {
  const sorted = all.slice(200).sort((a, b) => a - b);
  const at = (share) => sorted[Math.floor(sorted.length * share)].toFixed(2);
  console.log(`INFO  ${name}: median ${at(0.5)} ms, 95% under ${at(0.95)} ms (a tick has 16.67)`);
}
process.exit(failures ? 1 : 0);
