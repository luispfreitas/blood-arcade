// Loads the wasm core for the Node scripts and names its numbers. The scripts only call it: rules and players are Blood.
import fs from 'node:fs';
import zlib from 'node:zlib';

export const PIXELS = 512 * 288;
export const SAMPLES = 2048;
export const COURT = ['Grubb', 'Lady Morsel', 'Dame Sabre', 'Sir Vane', 'The Huntsman', 'The Old Count', 'The Countess', 'The Count'];
export const HALL = (1n << 49n) - 1n;

/** A mind without a habit, as the core packs one: see `mind_from` in game/main.blood. */
export const mind = (depth, noise = 0) => (BigInt(depth) << 8n) | (BigInt(noise) << 40n);

/** Made-up players. Noise is how far off they may judge a move, in tenths of a thrall. */
export const PLAYERS = {
  careless: mind(1, 60), beginner: mind(1, 20), casual: mind(2, 40), careful: mind(2, 20), sharp: mind(3, 20),
};

const WASM = process.env.BLOOD_COUNT_WASM ?? new URL('../web/blood-count.wasm', import.meta.url);

export function load() {
  const exports = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  exports.__wasm_call_ctors?.();
  const told = exports.blood_alloc(7 * 4, 16) >>> 0;
  return {
    exports,
    memory: exports.memory,
    mindOf: (who) => exports.bc_mind(who),
    roomOf: (who) => exports.bc_room(who),
    /** How far the first mind is ahead at the end, and what the second one did: see `tell_habits`. */
    duel(first, second, room, seed) {
      const out = new Uint32Array(exports.memory.buffer, told, 7).fill(0);
      return { margin: exports.bc_duel(first, second, room, seed, told, 7), told: [...out] };
    },
    duelRead: (reader, foe, room, seed) => exports.bc_duel_read(reader, foe, room, seed),
  };
}

export function png(width, height, rgba) {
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
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
