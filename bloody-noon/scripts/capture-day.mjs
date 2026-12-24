#!/usr/bin/env node
// Draws docs/screenshots/day.png: four moments of one day that the careful bot survives.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { load, W, H } from './core.mjs';
import { playDay } from './player.mjs';

const MOMENTS = [700, 2600, 3650, 6300]; // morning, before noon, noon, late afternoon
const OUT = new URL('../docs/screenshots/day.png', import.meta.url);

const core = load();
for (let seed = 1; ; seed++) {
  const picture = Buffer.alloc(W * 2 * H * 2 * 4);
  const day = playDay(core, seed, 'careful', (tick) => {
    const n = MOMENTS.indexOf(tick);
    if (n < 0) return;
    core.draw();
    for (let y = 0; y < H; y++) {
      picture.set(core.frame.subarray(y * W * 4, (y + 1) * W * 4), (((n >> 1) * H + y) * W * 2 + (n & 1) * W) * 4);
    }
  });
  if (!day.isAlive) continue;
  fs.writeFileSync(OUT, png(W * 2, H * 2, picture));
  console.log(`town ${seed}: ${day.score} points, ${day.bites} bites`);
  break;
}

function png(width, height, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8); // 8 bits, RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height); // each row starts with filter 0
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
