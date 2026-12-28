// Loads the wasm core for the Node scripts and names its numbers (docs/ABI.md).
import fs from 'node:fs';
import zlib from 'node:zlib';

export const W = 384;
export const H = 216;
export const PIXELS = W * H;
export const WATCHES = 6;
export const WATCH_TICKS = 1800;
export const BLOOD_MAX = 1800;
export const LINK_MOST = 6000;
export const PLAYERS = ['idler', 'careless', 'camper', 'novice', 'steady', 'expert', 'masher'];
export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, STRIKE: 16, DASH: 32, START: 64, BACK: 128 };
export const PHASE = { TITLE: 0, READY: 1, WATCH: 2, LOST: 3, REWIND: 4, DAWN: 5, RESULT: 6, PAUSED: 7, WELCOME: 8 };
export const MODE = { OWN: 0, RELAY: 1, REPLAY: 2, LESSON: 3 };
export const LINK = { NONE: 0, OPEN: 1, OTHER_RULES: 2, BROKEN: 3, TOO_LONG: 4 };
export const GET = {
  PHASE: 0, MODE: 1, NIGHT: 2, TODAY: 3, SCORE: 4, BEST: 5, IS_BEST: 6, HAS_LEARNED: 7, COUNT: 8, REPLAY: 9, RELAY: 10,
  MENU: 11, SINCE: 12, TICK: 13, WATCH: 14, BLOOD: 15, STOPPED: 16, LEFT_OUT: 17, PACKS: 18,
  KILLS: 30, FALLS: 40, ENDS: 50, DRUNK: 100, COUNTS: 200,
};

const WASM = process.env.NWO_WASM ?? new URL('../web/night-watch-of-one.wasm', import.meta.url);

export function load() {
  const x = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  x.__wasm_call_ctors?.();
  const at = { frame: x.blood_alloc(PIXELS * 4, 16) >>> 0, audio: x.blood_alloc(4096, 16) >>> 0, text: x.blood_alloc(LINK_MOST + 64, 16) >>> 0 };
  const handle = x.nwo_create();
  const get = (what) => x.nwo_get(handle, what);
  const range = (from, count) => Array.from({ length: count }, (_, i) => get(from + i));
  return {
    x,
    handle,
    memory: x.memory,
    get,
    step: (buttons = 0) => x.nwo_step(handle, buttons, at.audio, 2048),
    samples: () => new Int16Array(x.memory.buffer, at.audio, 1100),
    think: (player) => x.nwo_think(handle, PLAYERS.indexOf(player)),
    hash: () => BigInt.asUintN(64, x.nwo_hash(handle)),
    sums: () => BigInt.asUintN(64, x.nwo_sums(handle)),
    /** The picture as RGBA bytes: a view, good until the next picture. */
    draw() {
      x.nwo_draw(handle, at.frame, PIXELS);
      return new Uint8Array(x.memory.buffer, at.frame, PIXELS * 4);
    },
    link(isRelay) {
      const n = x.nwo_link(handle, isRelay ? 1 : 0, at.text, LINK_MOST);
      return Buffer.from(x.memory.buffer, at.text, n).toString('latin1');
    },
    /** Opens a link's text and says what the core says. */
    open(text) {
      const bytes = Buffer.from(text, 'latin1').subarray(0, LINK_MOST + 64);
      new Uint8Array(x.memory.buffer, at.text, bytes.length).set(bytes);
      return x.nwo_open(handle, at.text, bytes.length);
    },
    /** Lets a made-up player fight one watch, after the watches before it. */
    fight(night, watch, player, seed) {
      x.nwo_try(handle, night, watch, PLAYERS.indexOf(player), seed);
      const packs = get(GET.PACKS);
      return {
        blood: get(GET.BLOOD),
        stopped: get(GET.STOPPED) || WATCH_TICKS,
        leftOut: get(GET.LEFT_OUT),
        kills: range(GET.KILLS, watch + 1),
        falls: range(GET.FALLS, watch + 1),
        drunk: range(GET.DRUNK, packs),
        counts: range(GET.COUNTS, packs),
      };
    },
  };
}

/** Plays through the screens until `until(core)` says stop. In a watch a made-up player has the buttons. */
export function playOn(core, player, until, most = 40000) {
  for (let i = 0; i < most; i++) {
    if (until(core)) return true;
    core.step(core.get(GET.PHASE) === PHASE.WATCH ? core.think(player) : 0);
  }
  return false;
}

/** Presses a button for one tick and lets it go. */
export function press(core, button) {
  core.step(button);
  core.step(0);
}

/** RGBA bytes as a PNG file, each pixel `scale` pixels wide. */
export function png(rgba, width, height, scale = 1) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const w = width * scale;
  const h = height * scale;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header.set([8, 6], 8); // 8 bits, RGBA
  const rows = Buffer.alloc((w * 4 + 1) * h); // each row starts with filter 0
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  for (let y = 0; y < h; y++) {
    for (let px = 0; px < w; px++) {
      rows.writeUInt32LE(pixels[Math.floor(y / scale) * width + Math.floor(px / scale)], y * (w * 4 + 1) + 1 + px * 4);
    }
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
