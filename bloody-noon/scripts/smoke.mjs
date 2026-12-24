#!/usr/bin/env node
// The wasm core on its own: no imports, same input same day, steady memory, fair starts, speed.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import { load, PIXELS, DAY_TICKS, GET } from './core.mjs';
import { playDay } from './player.mjs';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

/** Lets a made-up player play a day and sums up every 50th picture. */
function pictures(seed, player) {
  const core = load();
  const sum = crypto.createHash('sha256');
  const day = playDay(core, seed, player, (tick) => {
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
const times = { step: [], draw: [] };
for (let i = 0; i < 800; i++) {
  for (const [name, run] of [['step', () => core.step(i % 2 ? 16 : 9)], ['draw', () => core.draw()]]) {
    const start = performance.now();
    run();
    times[name].push(performance.now() - start);
  }
}
check('memory does not grow while playing', core.memory.buffer.byteLength === bytes);
for (const [name, all] of Object.entries(times)) {
  const sorted = all.slice(200).sort((a, b) => a - b);
  const at = (share) => sorted[Math.floor(sorted.length * share)].toFixed(2);
  console.log(`INFO  ${name}: median ${at(0.5)} ms, 95% under ${at(0.95)} ms (a tick has 16.67)`);
}
process.exit(failures ? 1 : 0);
