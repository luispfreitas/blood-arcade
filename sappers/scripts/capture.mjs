#!/usr/bin/env node
// Draws docs/screenshots/title.png, and match.png: the busiest moments of four rounds of one match, so that one can
// see what is left of the cavern. Usage: node scripts/capture.mjs [seed=7]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { load, W, H, GET, PHASE } from './core.mjs';
import { playMatch } from './player.mjs';

const ROUNDS = [1, 2, 4, 5];
const PLAYERS = ['hard', 'hard'];
const AFTER = 5; // ticks from most rubble in the air to the picture
const seed = Number(process.argv[2] ?? 7);
const folder = new URL('../docs/screenshots/', import.meta.url);
const core = load();

core.open(seed);
for (let i = 0; i < 90; i++) core.step(0);
core.draw();
fs.writeFileSync(new URL('title.png', folder), png(W * 2, H * 2, doubled(core.frame)));

const busiest = new Map(); // round: { falling, tick }
let tick = 0;
playMatch(core, seed, PLAYERS, () => {
  tick++;
  const falling = core.get(GET.FALLING);
  const round = core.get(GET.ROUND);
  const isPlay = core.get(GET.PHASE) === PHASE.PLAY && core.get(GET.TICKS) > 60;
  if (isPlay && falling > (busiest.get(round)?.falling ?? 0)) busiest.set(round, { falling, tick });
});
const picture = Buffer.alloc(W * 2 * H * 2 * 4);
tick = 0;
playMatch(core, seed, PLAYERS, () => {
  tick++;
  const n = ROUNDS.findIndex((round) => busiest.get(round)?.tick === tick - AFTER);
  if (n < 0) return;
  core.draw();
  for (let y = 0; y < H; y++) {
    picture.set(core.frame.subarray(y * W * 4, (y + 1) * W * 4), (((n >> 1) * H + y) * W * 2 + (n & 1) * W) * 4);
  }
});
fs.writeFileSync(new URL('match.png', folder), png(W * 2, H * 2, picture));
console.log(`seed ${seed}: ${[...busiest].map(([round, { falling }]) => `round ${round} ${falling} cells falling`).join(', ')}`);

function doubled(frame) {
  const out = Buffer.alloc(W * 2 * H * 2 * 4);
  for (let y = 0; y < H * 2; y++) {
    for (let x = 0; x < W * 2; x++) {
      const from = ((y >> 1) * W + (x >> 1)) * 4;
      out.set(frame.subarray(from, from + 4), (y * W * 2 + x) * 4);
    }
  }
  return out;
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
