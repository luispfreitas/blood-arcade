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
  X: 8, Y: 9, REST: 10, DRINK: 11, BURNED: 12, DARING: 13, HIDE: 14, CHAIN_LEFT: 15, FULL: 16,
};
export const PERSON = { MOOD: 0, X: 1, Y: 2, PARASOL: 3 };
export const EVENT = {
  LUNGE: 1, BITE: 2, SCREAM: 4, NOON: 8, ASH: 16, NIGHT: 32, DARING: 64, FULL: 128, READY: 256,
};
export const SCREEN = { TITLE: 0, PLAY: 1, PAUSE: 2, RESULT: 3 };
export const AUDIO_RATE = 32768;
export const AUDIO_SAMPLES = 1100; // room for one tick: 547 pairs of left and right, and a few more
export const PHASE = { DAY: 0, ASH: 1, NIGHT: 2 };
export const MOOD = { AWAY: 0, WALK: 1, PAUSE: 2, FLEE: 3, BITTEN: 4 };

const WASM = new URL('../web/bloody-noon.wasm', import.meta.url);

export function load() {
  const module = new WebAssembly.Module(fs.readFileSync(WASM));
  const exports = new WebAssembly.Instance(module, {}).exports;
  exports.__wasm_call_ctors?.();
  const alloc = (bytes) => exports.blood_alloc(bytes, 16) >>> 0;
  const at = { base: alloc(PIXELS), mat: alloc(PIXELS), tall: alloc(PIXELS), shade: alloc(PIXELS * 4), frame: alloc(PIXELS * 4), audio: alloc(AUDIO_SAMPLES * 2) };
  const handle = exports.bn_create();
  const memory = exports.memory;
  return {
    exports,
    memory,
    imports: WebAssembly.Module.imports(module).length,
    /** Heights of the town, heights with people, shadow heights and the picture. */
    base: new Uint8Array(memory.buffer, at.base, PIXELS),
    tall: new Uint8Array(memory.buffer, at.tall, PIXELS),
    shade: new Int32Array(memory.buffer, at.shade, PIXELS),
    frame: new Uint8Array(memory.buffer, at.frame, PIXELS * 4),
    get: (what) => exports.bn_get(handle, what),
    person: (index, what) => exports.bn_person(handle, index, what),
    reset: (seed) => exports.bn_reset(handle, seed, at.base, PIXELS, at.mat, PIXELS),
    step: (buttons, pixels = PIXELS) => exports.bn_step(handle, buttons, at.base, PIXELS, at.tall, PIXELS, at.shade, pixels),
    /** The town at a tick of the day with nobody hunting in it, as on the title. */
    idle: (tick) => exports.bn_idle(handle, tick, at.base, PIXELS, at.tall, PIXELS, at.shade, PIXELS),
    /** The sound of one tick, as left and right in turns. The next call writes over it. */
    sound(screen, samples = AUDIO_SAMPLES) {
      const pairs = exports.bn_sound(handle, screen, at.audio, samples);
      return new Int16Array(memory.buffer, at.audio, pairs * 2);
    },
    reduceMotion: (on) => exports.bn_set_reduced_motion(handle, on ? 1 : 0),
    /** Draws one of the title's four small pictures at the top left of `frame`. */
    icon: (which) => exports.bn_icon(which, at.frame, PIXELS),
    draw: () => exports.bn_draw(handle, at.tall, PIXELS, at.mat, PIXELS, at.shade, PIXELS, at.frame, PIXELS),
  };
}
