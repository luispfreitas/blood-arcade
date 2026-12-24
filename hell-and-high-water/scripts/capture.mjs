#!/usr/bin/env node
// Draws docs/screenshots/title.png and docs/screenshots/night.png from the core itself, without a browser: a computer
// pilot flies a night, and the four moments of it that show the most are kept.
// Usage: node scripts/capture.mjs [valley=8]
import { fileURLToPath } from 'node:url';
import { load, savePng, BTN, GET, PHASE, VIEW_W, H } from './core.mjs';

const valley = Number(process.argv[2] ?? 8);
const file = (name) => fileURLToPath(new URL(`../docs/screenshots/${name}.png`, import.meta.url));

const core = load();
core.exports.hw_reset(core.handle, valley);
core.press(BTN.DOWN); // from the lesson to the sound, and on to FLY
core.press(BTN.DOWN);
for (let i = 0; i < 110; i++) { core.step(0); core.draw(); }
savePng(file('title'), VIEW_W, H, core.draw());

/** How much of a picture is bright flame. */
function flames(picture) {
  let n = 0;
  for (let i = 0; i < picture.length; i += 5) {
    const c = picture[i];
    if ((c & 255) > 235 && (c >> 8 & 255) > 90 && (c >> 16 & 255) < 140) n++;
  }
  return n;
}

const best = { filling: null, dropping: null, saving: null, morning: null };
const keep = (moment, worth) => {
  if (best[moment] && best[moment].worth >= worth) return;
  best[moment] = { worth, picture: core.draw().slice() };
};
core.start(valley);
for (let i = 0; core.get(GET.PHASE) !== PHASE.RESULT; i++) {
  const [water, carried] = [core.get(GET.WATER), core.get(GET.CARRIED)];
  core.step(core.pilot(4));
  const now = core.get(GET.WATER);
  if (i % 2 === 0) core.draw(); // the firelight follows the pictures
  if (now > water && now > 250 && now < 260) keep('filling', core.get(GET.FIRES));
  if (now < water && now > 330 && now < 400) keep('dropping', flames(core.draw()));
  if (core.get(GET.CARRIED) > carried) keep('saving', flames(core.draw()));
  if (core.get(GET.PHASE) === PHASE.RAIN && core.get(GET.CLOCK) === 60) keep('morning', 1);
}
const moments = Object.values(best).filter(Boolean);
const sheet = new Uint32Array(VIEW_W * 2 * H * 2).fill(0xff000000);
moments.forEach(({ picture }, k) => {
  for (let y = 0; y < H; y++) sheet.set(picture.subarray(y * VIEW_W, (y + 1) * VIEW_W), ((k >> 1) * H + y) * VIEW_W * 2 + (k & 1) * VIEW_W);
});
savePng(file('night'), VIEW_W * 2, H * 2, sheet);
console.log(`valley ${valley}: ${Object.entries(best).map(([name, it]) => `${name} ${it ? it.worth : 'missing'}`).join(', ')}`);
