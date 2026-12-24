// Loads the wasm core for the Node scripts and names its numbers. The scripts only call it: rules and players are Blood.
import fs from 'node:fs';
import zlib from 'node:zlib';

export const PIXELS = 512 * 288;
const SAMPLES = 2048; // more than the 547 stereo frames of a tick

export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, OK: 16, BACK: 32, PAUSE: 64, UNDO: 128, MUTE: 256 };
/** What `bc_get` answers, and the numbers it uses. */
export const GET = { SCREEN: 0, BEAT: 1, FOE: 2, LESSON: 3, MARGIN: 4, SLIPS: 5, JUDGING: 6, MADE: 7, MERCY: 8, TICK: 9, SEEN: 10, SAYS: 11 };
export const SCREEN = { TITLE: 0, COURT: 1, MATCH: 2, RESULT: 3, REVIEW: 4 };
export const BEAT = { YOURS: 0, FLIGHT: 1, WAVE: 2, MULLING: 3, POINTING: 4, LAST: 5 };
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

/** A game that is played from a script, tick by tick, as the page plays it. */
export class Game {
  constructor(seed = 1, core = load()) {
    this.x = core.exports;
    this.frameAt = this.x.blood_alloc(PIXELS * 4, 16) >>> 0;
    this.soundAt = this.x.blood_alloc(SAMPLES * 2, 16) >>> 0;
    this.handle = this.x.bc_create(seed);
    this.tall = false;
    this.pointer = [-1, -1];
    this.slowest = 0;
    this.onSound = null;
  }

  get(what) { return this.x.bc_get(this.handle, what); }
  set(what, value) { this.x.bc_set(this.handle, what, value); if (what === 0) this.tall = !!value; }

  /** One tick with these buttons held. Returns how many frames of sound it made. */
  step(buttons = 0, touching = false) {
    const start = performance.now();
    const frames = this.x.bc_step(this.handle, buttons, ...this.pointer, touching ? 1 : 0, this.frameAt, PIXELS, this.soundAt, SAMPLES);
    this.slowest = Math.max(this.slowest, performance.now() - start);
    this.onSound?.(new Int16Array(this.x.memory.buffer, this.soundAt, frames * 2));
    return frames;
  }

  wait(ticks) { for (let i = 0; i < ticks; i++) this.step(); }

  press(button) { this.step(button); this.step(); }

  /** A tap on a point of the picture, given as the core does: x in the low half, y in the high one. */
  tap(at) {
    this.pointer = [at & 0xffff, at >>> 16];
    this.step(0, true);
    this.step();
  }

  tapButton(i) { this.tap(this.x.bc_button(this.handle, i)); }
  tapSquare(i) { this.tap(this.x.bc_square(this.handle, i)); }

  /** Waits until it is the player's turn or the match is over. */
  untilYours(most = 4000) {
    for (let i = 0; i < most; i++) {
      if (this.get(GET.SCREEN) !== SCREEN.MATCH || this.get(GET.BEAT) === BEAT.YOURS) return;
      this.step();
    }
    throw new Error('the match does not go on');
  }

  /** Makes the move that `player` would make. */
  move(player) {
    const step = this.x.bc_advice(this.handle, player);
    const [from, to] = [step & 0xff, step >>> 8];
    this.tapSquare(from);
    this.tapSquare(to);
  }

  /** Plays the match to its end as `player`. */
  playOut(player) {
    for (this.untilYours(); this.get(GET.SCREEN) === SCREEN.MATCH; this.untilYours()) this.move(player);
    return this.get(GET.MARGIN);
  }

  /** The picture as a PNG file, every pixel twice as large. */
  shot() {
    const [w, h] = this.tall ? [288, 512] : [512, 288];
    const small = new Uint32Array(this.x.memory.buffer, this.frameAt, PIXELS);
    const large = new Uint32Array(PIXELS * 4);
    for (let i = 0; i < large.length; i++) large[i] = small[(i / (w * 4) | 0) * w + ((i % (w * 2)) >> 1)];
    return png(w * 2, h * 2, Buffer.from(large.buffer));
  }

  /** Puts a record in, as the page does: see `bc_load` in game/main.blood. */
  restore(words) {
    const at = this.x.blood_alloc(words.length * 4, 16) >>> 0;
    new Uint32Array(this.x.memory.buffer, at, words.length).set(words);
    this.x.bc_load(this.handle, at, words.length);
  }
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
