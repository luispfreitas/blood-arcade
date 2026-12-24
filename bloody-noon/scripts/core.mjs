// Loads the wasm core for the Node scripts and names its numbers.
import fs from 'node:fs';

export const W = 512;
export const H = 288;
export const TOP = 16; // rows the meters cover
export const PIXELS = W * H;
export const DAY_TICKS = 7200;
export const PEOPLE = 24;
export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, LUNGE: 16 };
export const GET = {
  PHASE: 0, TICK: 1, BLOOD: 2, HEAT: 3, SCORE: 4, CHAIN: 5, BITES: 6, EXPOSURE: 7,
  X: 8, Y: 9, REST: 10, DRINK: 11, BURNED: 12, DARING: 13, HIDE: 14,
};
export const PERSON = { MOOD: 0, X: 1, Y: 2, PARASOL: 3 };
export const PHASE = { DAY: 0, ASH: 1, NIGHT: 2 };
export const MOOD = { AWAY: 0, WALK: 1, PAUSE: 2, FLEE: 3, BITTEN: 4 };

const WASM = new URL('../web/bloody-noon.wasm', import.meta.url);

export function load() {
  const exports = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  exports.__wasm_call_ctors?.();
  const alloc = (bytes) => exports.blood_alloc(bytes, 16) >>> 0;
  const at = { base: alloc(PIXELS), mat: alloc(PIXELS), tall: alloc(PIXELS), shade: alloc(PIXELS * 4), frame: alloc(PIXELS * 4) };
  const handle = exports.bn_create();
  const memory = exports.memory;
  return {
    exports,
    memory,
    /** Heights of the town, heights with people, shadow heights and the picture. */
    base: new Uint8Array(memory.buffer, at.base, PIXELS),
    tall: new Uint8Array(memory.buffer, at.tall, PIXELS),
    shade: new Int32Array(memory.buffer, at.shade, PIXELS),
    frame: new Uint8Array(memory.buffer, at.frame, PIXELS * 4),
    get: (what) => exports.bn_get(handle, what),
    person: (index, what) => exports.bn_person(handle, index, what),
    reset: (seed) => exports.bn_reset(handle, seed, at.base, PIXELS, at.mat, PIXELS),
    step: (buttons, pixels = PIXELS) => exports.bn_step(handle, buttons, at.base, PIXELS, at.tall, PIXELS, at.shade, pixels),
    draw: () => exports.bn_draw(handle, at.tall, PIXELS, at.mat, PIXELS, at.shade, PIXELS, at.frame, PIXELS),
  };
}
