// Loads the wasm core for the Node scripts and names its numbers.
import fs from 'node:fs';

export const W = 512;
export const H = 288;
export const TOP = 18; // rows the score strip covers
export const PIXELS = W * H;
export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, HOP: 16, FIRE: 32, START: 64 };
export const GET = { PHASE: 0, ROUND: 1, WINS: 2, TICKS: 4, MAGMA: 5, FALLING: 6, BLOWS: 16, OWN: 24 };
export const MINER = { X: 0, Y: 1, ALIVE: 2, HELMET: 3, CAUSE: 4, GROUND: 5 };
export const PHASE = { TITLE: 0, READY: 1, PLAY: 2, OVER: 3, RESULT: 4 };
export const LEVELS = ['easy', 'normal', 'hard', 'best']; // the last one is for tests only
export const CAUSES = ['bomb', 'drill', 'rubble', 'magma'];
export const KIND = { AIR: 0, DIRT: 1, STONE: 2, ROCK: 3, WOOD: 4, RUBBLE: 5 };

const WASM = new URL('../web/sappers.wasm', import.meta.url);

export function load() {
  const exports = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  exports.__wasm_call_ctors?.();
  const alloc = (bytes) => exports.blood_alloc(bytes, 16) >>> 0;
  const at = { cells: alloc(PIXELS), back: alloc(PIXELS), frame: alloc(PIXELS * 4) };
  const handle = exports.sp_create();
  const memory = exports.memory;
  return {
    exports,
    memory,
    handle,
    /** What the cavern is made of, and the picture. */
    cells: new Uint8Array(memory.buffer, at.cells, PIXELS),
    frame: new Uint8Array(memory.buffer, at.frame, PIXELS * 4),
    get: (what) => exports.sp_get(handle, what),
    miner: (who, what) => exports.sp_miner(handle, who, what),
    /** Starts a match in a new cavern. A side without a level is played with the buttons. */
    start: (seed, levels = []) => {
      for (const who of [0, 1]) exports.sp_cpu(handle, who, levels[who] ?? 255);
      return exports.sp_start(handle, seed, at.cells, PIXELS, at.back, PIXELS);
    },
    step: (buttons, pixels = PIXELS) => exports.sp_step(handle, buttons, at.cells, PIXELS, at.back, pixels),
    draw: () => exports.sp_draw(handle, at.cells, PIXELS, at.back, PIXELS, at.frame, PIXELS),
  };
}
