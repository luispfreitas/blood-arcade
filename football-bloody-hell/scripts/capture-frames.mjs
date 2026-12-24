#!/usr/bin/env node
// Football: Bloody Hell! — deterministic direct-framebuffer captures.
// Usage: node scripts/capture-frames.mjs
// Writes 512x288 PNGs to docs/screenshots/frame-*.png using only the public wasm ABI
// (no browser needed). Full-page browser screenshots are produced separately by
// scripts/browser-test.mjs.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM = process.env.FBH_WASM ? path.resolve(process.env.FBH_WASM) : path.join(ROOT, 'web', 'football-bloody-hell.wasm');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const W = 512, H = 288, FRAME_WORDS = W * H, AUDIO_SAMPLES = 2048;

const PHASE = { TITLE: 0, KICKOFF: 1, PLAY: 2, GOAL: 3, HALF_TIME: 4, RESULT: 5, PAUSED: 6, GOLDEN_GOAL: 7 };
const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, SHOOT: 16, PASS: 32, TACKLE: 64, RAGE: 128, START: 256, PAUSE: 512, MUTE: 1024 };

if (!fs.existsSync(WASM)) {
  console.error(`capture-frames: missing wasm at ${WASM}`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

const mod = new WebAssembly.Module(fs.readFileSync(WASM));
const ex = new WebAssembly.Instance(mod, {}).exports;
const framePtr = ex.blood_alloc(FRAME_WORDS * 4, 16) >>> 0;
const audioPtr = ex.blood_alloc(AUDIO_SAMPLES * 2, 16) >>> 0;
const handle = ex.fbh_create();
let mem = ex.memory.buffer;
let frame = new Uint32Array(mem, framePtr, FRAME_WORDS);
let audio = new Int16Array(mem, audioPtr, AUDIO_SAMPLES);

function refresh() {
  if (mem !== ex.memory.buffer) mem = ex.memory.buffer;
  frame = new Uint32Array(mem, framePtr, FRAME_WORDS);
  audio = new Int16Array(mem, audioPtr, AUDIO_SAMPLES);
}
function step(mask) {
  ex.fbh_set_buttons(handle, mask >>> 0);
  refresh();
  const before = mem;
  const n = ex.fbh_step(handle, framePtr, FRAME_WORDS, audioPtr, AUDIO_SAMPLES) >>> 0;
  refresh();
  if (before !== mem) throw new Error('memory grew during fbh_step');
  return n;
}

// Minimal PNG encoder (RGBA8, filter 0) with built-in zlib.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function savePng(name) {
  refresh();
  const stride = W * 4 + 1;
  const raw = Buffer.alloc(stride * H);
  const px = Buffer.from(mem, framePtr, W * 4 * H);
  for (let y = 0; y < H; y++) {
    raw[y * stride] = 0;
    px.copy(raw, y * stride + 1, y * W * 4, (y + 1) * W * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const out = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(path.join(OUT, name), out);
  console.log(`saved docs/screenshots/${name} (${out.length} B) phase=${ex.fbh_get_phase(handle)} score=${ex.fbh_get_score(handle, 0)}-${ex.fbh_get_score(handle, 1)} flags=${ex.fbh_get_flags(handle)}`);
}

const info = (team) => ex.fbh_get_score(handle, team) >>> 0;
const blood = (team) => ex.fbh_get_team_blood(handle, team) >>> 0;
const flags = () => ex.fbh_get_flags(handle) >>> 0;
const phase = () => ex.fbh_get_phase(handle) >>> 0;

// Attacking input pattern: dribble toward goal, charge ~30 ticks, pick a corner, release, repeat.
function attackMask(t, dir, period = 140, hold = 30) {
  let m = dir;
  const c = t % period;
  if (c >= period - hold) m |= BTN.SHOOT;
  if (c >= period - 6) m |= t % (period * 2) < period ? BTN.UP : BTN.DOWN;
  return m;
}

// ---- Run 1: 1P Practice — play, goal, BLOODY HELL!, full time/result -------------------------
ex.fbh_reset(handle, 2222);
step(0); step(0);
savePng('frame-title.png');

// 1P Practice match from the title state. The core is deterministic, so this seed and attack
// timing always give Vampire FC goals, BLOODY HELL! mode, a win and a result screen. A core
// balance change can break that: retune the seed above and the period below if a
// warning is printed or the result is a loss.
ex.fbh_set_difficulty(handle, 0);
ex.fbh_start_match(handle, 0, 0);

let gotAction = false, gotGoal = false, gotRage = false, gotResult = false;
let prevTotal = 0, secondHalf = false;
for (let t = 0; t < 12000 && !gotResult; t++) {
  const ph = phase();
  let mask = 0;
  if (ph === PHASE.HALF_TIME) { secondHalf = true; if (t % 10 < 3) mask = BTN.SHOOT; }
  else if (ph === PHASE.PLAY || ph === PHASE.GOLDEN_GOAL) {
    mask = attackMask(t, secondHalf ? BTN.LEFT : BTN.RIGHT, 100);
    if (blood(0) >= 1000 && (flags() & 2) === 0) mask |= BTN.RAGE;
  }
  step(mask);
  const total = info(0) + info(1);
  if (!gotAction && t > 170 && phase() === PHASE.PLAY && total === 0) { savePng('frame-play.png'); gotAction = true; }
  if (!gotGoal && total > prevTotal) { for (let k = 0; k < 24; k++) step(0); savePng('frame-goal.png'); gotGoal = true; }
  if (!gotRage && (flags() & 2) !== 0) { savePng('frame-rage.png'); gotRage = true; }
  prevTotal = total;
  if (phase() === PHASE.RESULT) { for (let k = 0; k < 64; k++) step(0); savePng('frame-result.png'); gotResult = true; } // the prompt lights up
}
if (!gotResult) console.warn('capture-frames: run 1 did not reach RESULT within 12000 ticks');

// ---- Run 1b: 1P Practice vs CPU — capture BLOODY HELL! mode (either team can trigger it) ----
if (!gotRage) {
    ex.fbh_reset(handle, 12345);
    ex.fbh_set_difficulty(handle, 0);
    ex.fbh_start_match(handle, 0, 0);
    for (let t = 0; t < 5000 && phase() !== PHASE.RESULT; t++) {
        const ph = phase();
        let mask = 0;
        if (ph === PHASE.PLAY || ph === PHASE.GOLDEN_GOAL) {
            mask = attackMask(t, BTN.RIGHT, 160, 30);
            if (blood(0) >= 1000 && (flags() & 2) === 0) mask |= BTN.RAGE;
        }
        step(mask);
        if ((flags() & 2) !== 0) { savePng('frame-rage.png'); gotRage = true; break; }
    }
}
if (!gotRage) console.warn('capture-frames: no BLOODY HELL! frame was captured');

// ---- Run 2: 2P idle 0-0 — half-time and Blood Moon golden goal -------------------------------
ex.fbh_reset(handle, 777);
ex.fbh_start_match(handle, 1, 1);
let gotHalf = false, gotMoon = false;
for (let t = 0; t < 7000 && !gotMoon; t++) {
  step(0);
  const ph = phase();
  if (!gotHalf && ph === PHASE.HALF_TIME) { savePng('frame-halftime.png'); gotHalf = true; }
  if (!gotMoon && ph === PHASE.GOLDEN_GOAL) { savePng('frame-bloodmoon.png'); gotMoon = true; }
}
if (!gotMoon) console.warn('capture-frames: run 2 did not reach GOLDEN_GOAL within 7000 ticks');

ex.fbh_destroy(handle);
ex.blood_free(framePtr, FRAME_WORDS * 4);
ex.blood_free(audioPtr, AUDIO_SAMPLES * 2);
