// Loads the wasm core for the Node scripts and names its numbers.
import fs from 'node:fs';
import zlib from 'node:zlib';

export const W = 1536;
export const H = 288;
export const VIEW_W = 512;
export const GET = {
  PHASE: 0, CLOCK: 1, POINTS: 2, FOREST: 3, HOUSES: 4, PEOPLE: 5, X: 6, Y: 7, WATER: 8, FIRES: 9, WIND: 10, SCARRED: 11,
  CARRIED: 12, PULL_UP: 13, VALLEY: 14, MUTED: 15, ROW: 16, LESSON: 17, CALM: 18, SCORE: 19, CAM: 20,
};
export const PHASE = { TITLE: 0, FLYING: 1, RAIN: 2, RESULT: 3, PAUSED: 4 };
export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, DROP: 16, START: 32, PAUSE: 64, MUTE: 128 };

const WASM = new URL('../web/hell-and-high-water.wasm', import.meta.url);

export function load() {
  const exports = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  exports.__wasm_call_ctors?.();
  const handle = exports.hw_create();
  const cells = exports.blood_alloc(W * H, 16) >>> 0;
  const pixels = exports.blood_alloc(VIEW_W * H * 4, 16) >>> 0;
  const sound = exports.blood_alloc(2 * 547 * 2, 16) >>> 0;
  return {
    exports,
    handle,
    memory: exports.memory,
    start: (valley) => exports.hw_start(handle, valley),
    tick: (buttons) => exports.hw_tick(handle, buttons),
    /** One tick of the game with menus and sound. Returns the samples, which the next call overwrites. */
    step(buttons) {
      const pairs = exports.hw_step(handle, buttons, sound, 547 * 2);
      return new Int16Array(exports.memory.buffer, sound, pairs * 2);
    },
    /** Presses buttons for a moment and lets go. */
    press(buttons) {
      this.step(buttons);
      this.step(0);
    },
    hash: () => BigInt.asUintN(64, exports.hw_state_hash(handle)),
    pilot: (kind) => exports.hw_pilot(handle, kind),
    get: (what) => exports.hw_get(handle, what),
    /** Draws and returns the picture, which the next call overwrites. */
    draw() {
      exports.hw_draw(handle, pixels, VIEW_W * H);
      return new Uint32Array(exports.memory.buffer, pixels, VIEW_W * H);
    },
    layer(what) {
      exports.hw_layer(handle, what, cells, W * H);
      return new Uint8Array(exports.memory.buffer, cells, W * H).slice();
    },
  };
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** Writes rows of 0xffbbggrr pixels as a PNG file. */
export function savePng(file, width, height, pixels) {
  const bytes = Buffer.from(pixels.buffer, pixels.byteOffset, width * height * 4);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) bytes.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (type, data) => {
    const all = Buffer.alloc(12 + data.length);
    all.writeUInt32BE(data.length, 0);
    all.write(type, 4);
    data.copy(all, 8);
    let c = 0xffffffff;
    for (const b of all.subarray(4, 8 + data.length)) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    all.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
    return all;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6], 8);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
