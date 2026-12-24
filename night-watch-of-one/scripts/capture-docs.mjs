#!/usr/bin/env node
// Draws the pictures in docs/screenshots/ from the core: a night that a made-up player holds in the sixth watch.
// Usage: node scripts/capture-docs.mjs [night to begin with=9855] [player=novice] [tick=1430]
import fs from 'node:fs';
import { load, playOn, press, png, W, H, WATCHES, BTN, GET, PHASE } from './core.mjs';

const [from = '9855', player = 'novice', tick = '1430'] = process.argv.slice(2);
const SHOWN = [0, 1, 3, 5]; // the watches in night.png
const save = (name, rgba, w = W, h = H, scale = 2) =>
  fs.writeFileSync(new URL(`../docs/screenshots/${name}.png`, import.meta.url), png(rgba, w, h, scale));

for (let night = Number(from); ; night++) {
  const core = load();
  const date = new Date(Date.UTC(2000, 0, 1 + night));
  core.x.nwo_set_date(core.handle, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  core.x.nwo_set_learned(core.handle, 1);
  playOn(core, player, (c) => c.get(GET.SINCE) >= 700);
  const title = Buffer.from(core.draw());
  press(core, BTN.STRIKE);

  const sheet = Buffer.alloc(W * 2 * H * 2 * 4);
  let last;
  for (let watch = 0; watch < WATCHES; watch++) {
    const isThere = (c) => c.get(GET.PHASE) === PHASE.RESULT || (c.get(GET.WATCH) === watch && c.get(GET.TICK) >= Number(tick));
    // Drawing is what moves the sparks and trails, so the last second before the picture is drawn too.
    playOn(core, player, (c) => c.get(GET.PHASE) === PHASE.RESULT || (c.get(GET.WATCH) === watch && c.get(GET.TICK) >= Number(tick) - 60));
    playOn(core, player, (c) => { c.draw(); return isThere(c); });
    const n = SHOWN.indexOf(watch);
    last = Buffer.from(core.draw());
    if (n < 0) continue;
    for (let y = 0; y < H; y++) {
      sheet.set(last.subarray(y * W * 4, (y + 1) * W * 4), (((n >> 1) * H + y) * W * 2 + (n & 1) * W) * 4);
    }
  }
  playOn(core, player, (c) => c.get(GET.PHASE) === PHASE.RESULT && c.get(GET.SINCE) > 200);
  if (core.get(GET.COUNT) !== WATCHES || core.get(GET.SCORE) < 100) continue;
  save('title', title);
  save('night', sheet, W * 2, H * 2, 1);
  save('sixth-watch', last);
  save('result', core.draw());
  console.log(`night ${night} (${date.toISOString().slice(0, 10)}): score ${core.get(GET.SCORE)}`);
  break;
}
