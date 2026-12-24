#!/usr/bin/env node
// Football: Bloody Hell! — ABI v1 smoke test (Node ESM, zero npm dependencies).
// Usage: node scripts/smoke.mjs  (FBH_WASM=/abs/path.wasm overrides artifact path; FBH_REQUIRE_GOAL=1 makes no-goal fail)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_PATH = process.env.FBH_WASM
  ? path.resolve(process.env.FBH_WASM)
  : path.join(ROOT, 'web', 'football-bloody-hell.wasm');

const FRAME_W = 512;
const FRAME_H = 288;
const FRAME_WORDS = FRAME_W * FRAME_H; // 147456
const FRAME_BYTES = FRAME_WORDS * 4; // 589824
const AUDIO_MAX_FRAMES = 1024;
const AUDIO_MAX_SAMPLES = 2048;
const AUDIO_BYTES = AUDIO_MAX_SAMPLES * 2; // 4096

const REQUIRED_EXPORTS = [
  'memory',
  'blood_alloc',
  'blood_free',
  'fbh_abi_version',
  'fbh_create',
  'fbh_destroy',
  'fbh_reset',
  'fbh_set_buttons',
  'fbh_step',
  'fbh_state_hash',
  'fbh_start_match',
  'fbh_set_muted',
  'fbh_set_difficulty',
  'fbh_set_reduced_motion',
  'fbh_set_controls',
  'fbh_get_phase',
  'fbh_get_score',
  'fbh_get_mode',
  'fbh_get_difficulty',
  'fbh_get_flags',
  'fbh_get_clock',
  'fbh_get_team_blood',
  'fbh_get_frame_count',
  'fbh_root',
];

const PHASE = {
  TITLE: 0,
  KICKOFF: 1,
  PLAY: 2,
  GOAL: 3,
  HALF_TIME: 4,
  RESULT: 5,
  PAUSED: 6,
  GOLDEN_GOAL: 7,
};
const PHASE_NAMES = ['TITLE', 'KICKOFF', 'PLAY', 'GOAL', 'HALF_TIME', 'RESULT', 'PAUSED', 'GOLDEN_GOAL'];

const BTN = {
  UP: 1 << 0,
  DOWN: 1 << 1,
  LEFT: 1 << 2,
  RIGHT: 1 << 3,
  SHOOT: 1 << 4,
  PASS: 1 << 5,
  TACKLE: 1 << 6,
  RAGE: 1 << 7,
  START: 1 << 8,
  PAUSE: 1 << 9,
  MUTE: 1 << 10,
};

const SEED_MAIN = 0xf00d1234;
const SEED_DET = 0xc0ffee01;
const SEED_START = 0x5eed0001;
const SEED_GOAL = 0x600a1abc;
const SEED_MUTE = 0x0badf00d;
const SEED_MOTION = 0x57111000;
const SEED_PERF = 0x9e3779b9;

// ---------------------------------------------------------------------------
// Result tracking
// ---------------------------------------------------------------------------

const results = [];
let passCount = 0;
let failCount = 0;
let warnCount = 0;
let skipCount = 0;

function record(status, name, detail = '') {
  results.push({ status, name, detail });
  if (status === 'PASS') passCount++;
  else if (status === 'FAIL') failCount++;
  else if (status === 'WARN') warnCount++;
  else if (status === 'SKIP') skipCount++;
  const tag = `[${status}]`.padEnd(7);
  console.log(`${tag} ${name}${detail ? ' — ' + detail : ''}`);
}
const pass = (name, detail) => record('PASS', name, detail);
const fail = (name, detail) => record('FAIL', name, detail);
const warn = (name, detail) => record('WARN', name, detail);
const skip = (name, detail) => record('SKIP', name, detail);

function errText(err) {
  if (err instanceof WebAssembly.RuntimeError) return `wasm trap: ${err.message || err}`;
  if (err instanceof Error) return err.message || String(err);
  return String(err);
}

function normHash(x) {
  const b = typeof x === 'bigint' ? x : BigInt(x);
  return BigInt.asUintN(64, b);
}
function hex64(x) {
  return '0x' + normHash(x).toString(16).padStart(16, '0');
}

// ---------------------------------------------------------------------------
// Deterministic input scripts (pure functions of tick index)
// ---------------------------------------------------------------------------

// Menu/title -> match start, then deterministic pulses of directions/shoot/pass/tackle/rage.
// (The 600-tick scripted test injects a state-aware PAUSE toggle window when in a pausable phase.)
function scriptMask(i) {
  if (i === 0) return BTN.START; // Enter on default menu item 0 = 1P Normal
  if (i === 1) return 0;

  const c = i % 90;
  let m = 0;
  if (c < 30) {
    m |= BTN.RIGHT;
  } else if (c < 45) {
    m |= BTN.RIGHT | BTN.SHOOT; // hold shoot to charge
  } else if (c < 55) {
    m |= BTN.RIGHT; // release shoot at c=45
  } else if (c < 65) {
    m |= BTN.LEFT | BTN.PASS;
  } else if (c < 75) {
    m |= BTN.DOWN | BTN.TACKLE;
  } else if (c < 85) {
    m |= BTN.UP | BTN.RAGE;
  } else {
    m |= BTN.START; // confirm / rage when full
  }
  return m;
}

// Attacking heuristic for the 1P Practice goal-reachability check.
// 160-tick cycle: dribble straight toward the opponent goal, charge SHOOT from tick 80..109
// (30 ticks), holding UP or DOWN as well for the last 6 of them to pick a corner, and release at tick 110
// to shoot from near the goal mouth. The corner changes every cycle. `dir` is RIGHT in the first
// half and LEFT after the half-time side swap.
function attackMask(t, dir = BTN.RIGHT) {
  let m = dir;
  const c = t % 160;
  if (c >= 80 && c < 110) m |= BTN.SHOOT;
  if (c >= 104 && c < 110) m |= t % 320 < 160 ? BTN.UP : BTN.DOWN;
  return m;
}

// ---------------------------------------------------------------------------
// Frame / audio inspection helpers
// ---------------------------------------------------------------------------

function analyzeFrame(view) {
  const MAX_COLORS = 8192;
  const colors = new Set();
  let nonzero = 0;
  let badAlpha = 0;
  let firstBadAlpha = -1;
  let hash = 0x811c9dc5;
  for (let i = 0; i < FRAME_WORDS; i++) {
    const p = view[i] >>> 0;
    if (p !== 0) nonzero++;
    if (p >>> 24 !== 0xff) {
      badAlpha++;
      if (firstBadAlpha < 0) firstBadAlpha = i;
    }
    if (colors.size < MAX_COLORS) colors.add(p);
    hash ^= p;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return {
    distinct: colors.size,
    distinctCapped: colors.size >= MAX_COLORS,
    nonzero,
    badAlpha,
    firstBadAlpha,
    hash: hash >>> 0,
  };
}

function quickFrameNonzero(view) {
  for (let i = 0; i < FRAME_WORDS; i += 257) {
    if (view[i] !== 0) return true;
  }
  for (let i = 0; i < FRAME_WORDS; i++) {
    if (view[i] !== 0) return true;
  }
  return false;
}

// Full per-step frame scan: every pixel must have alpha=0xFF and the frame must not be all zero.
function scanFrameOpaque(view) {
  let nonzero = 0;
  let badAlpha = 0;
  let firstBadAlpha = -1;
  for (let i = 0; i < FRAME_WORDS; i++) {
    const p = view[i] >>> 0;
    if (p !== 0) nonzero++;
    if (p >>> 24 !== 0xff) {
      badAlpha++;
      if (firstBadAlpha < 0) firstBadAlpha = i;
    }
  }
  return { nonzero, badAlpha, firstBadAlpha };
}

function audioStats(view, frames) {
  const samples = frames * 2;
  let nonzero = 0;
  let peak = 0;
  for (let i = 0; i < samples; i++) {
    const v = view[i];
    if (v !== 0) nonzero++;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  return { nonzero, peak, allZero: nonzero === 0 };
}

function audioFingerprint(view, frames) {
  let hash = 0x811c9dc5;
  const samples = frames * 2;
  for (let i = 0; i < samples; i++) {
    hash ^= view[i] & 0xffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// ---------------------------------------------------------------------------
// Game wrapper: fresh wasm instance, buffers, handle
// ---------------------------------------------------------------------------

class Game {
  constructor(module, label) {
    this.label = label;
    this.exports = new WebAssembly.Instance(module, {}).exports;
    this.memory = this.exports.memory;
    this._buffer = null;
    this.bufferChanges = 0;
    this.bufferChangesDuringStep = 0;
    this.framePtr = 0;
    this.audioPtr = 0;
    this.frame = null;
    this.audio = null;
    this.handle = null;
  }

  refreshViews() {
    const buf = this.memory.buffer;
    if (buf !== this._buffer) {
      if (this._buffer !== null) this.bufferChanges++;
      this._buffer = buf;
      this.frame = new Uint32Array(buf, this.framePtr, FRAME_WORDS);
      this.audio = new Int16Array(buf, this.audioPtr, AUDIO_MAX_SAMPLES);
    }
  }

  allocBuffers() {
    const ex = this.exports;
    this.framePtr = ex.blood_alloc(FRAME_BYTES, 16);
    this.audioPtr = ex.blood_alloc(AUDIO_BYTES, 16);
    this.refreshViews();
    return { framePtr: this.framePtr, audioPtr: this.audioPtr };
  }

  setButtons(mask) {
    return this.exports.fbh_set_buttons(this.handle, mask >>> 0) >>> 0;
  }

  step(mask) {
    this.exports.fbh_set_buttons(this.handle, mask >>> 0);
    this.refreshViews();
    const before = this._buffer;
    const n = this.exports.fbh_step(
      this.handle,
      this.framePtr,
      FRAME_WORDS,
      this.audioPtr,
      AUDIO_MAX_SAMPLES,
    ) >>> 0;
    this.refreshViews();
    if (this._buffer !== before) this.bufferChangesDuringStep++;
    return n;
  }

  dispose() {
    const out = { destroyRet: null, errors: [] };
    const ex = this.exports;
    try {
      if (this.handle !== null && typeof ex.fbh_destroy === 'function') {
        out.destroyRet = ex.fbh_destroy(this.handle);
      }
    } catch (e) {
      out.errors.push(`destroy: ${errText(e)}`);
    }
    this.handle = null;
    try {
      if (this.framePtr && typeof ex.blood_free === 'function') ex.blood_free(this.framePtr, FRAME_BYTES);
    } catch (e) {
      out.errors.push(`free(frame): ${errText(e)}`);
    }
    try {
      if (this.audioPtr && typeof ex.blood_free === 'function') ex.blood_free(this.audioPtr, AUDIO_BYTES);
    } catch (e) {
      out.errors.push(`free(audio): ${errText(e)}`);
    }
    return out;
  }
}

function createFreshGame(module, seed, label) {
  const g = new Game(module, label);
  const ex = g.exports;
  g.allocBuffers();
  if (!Number.isInteger(g.framePtr) || g.framePtr <= 0) throw new Error(`${label}: bad framePtr ${g.framePtr}`);
  if (!Number.isInteger(g.audioPtr) || g.audioPtr <= 0) throw new Error(`${label}: bad audioPtr ${g.audioPtr}`);
  g.handle = ex.fbh_create();
  if (typeof g.handle !== 'bigint' || g.handle === 0n) {
    throw new Error(`${label}: fbh_create() returned ${typeof g.handle} ${g.handle}`);
  }
  g.refreshViews();
  const rr = ex.fbh_reset(g.handle, seed >>> 0);
  if (rr !== 1) throw new Error(`${label}: fbh_reset() returned ${rr}`);
  g.refreshViews();
  return g;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const summary = {
  bytes: 0,
  gzip9: 0,
  imports: -1,
  abiVersion: null,
  compileMs: null,
  instantiateMs: null,
  initTotalMs: null,
  scripted: null,
  determinism: null,
  goal: 'SKIP',
  coreScoringTests: null,
  perf: null,
  exportsCount: 0,
  abiComplete: false,
};

async function main() {
  console.log('Football: Bloody Hell! — ABI smoke test');
  console.log(`Node ${process.version}`);
  console.log(`Artifact: ${WASM_PATH}`);
  console.log('');

  if (!fs.existsSync(WASM_PATH)) {
    fail('wasm.read', `artifact not found: ${WASM_PATH}`);
    return;
  }

  const bytes = fs.readFileSync(WASM_PATH);
  summary.bytes = bytes.length;
  summary.gzip9 = zlib.gzipSync(bytes, { level: 9 }).length;
  if (bytes.length === 0) {
    fail('wasm.read', 'artifact is empty');
    return;
  }
  pass('wasm.sizes', `raw=${summary.bytes} bytes, gzip-9=${summary.gzip9} bytes`);

  let mod;
  const tCompile0 = performance.now();
  try {
    mod = new WebAssembly.Module(bytes);
  } catch (e) {
    fail('wasm.compile', errText(e));
    return;
  }
  summary.compileMs = performance.now() - tCompile0;

  const imports = WebAssembly.Module.imports(mod);
  summary.imports = imports.length;
  if (imports.length > 0) {
    fail(
      'wasm.imports',
      `${imports.length} import(s) present, expected zero: ` +
        imports.map((i) => `${i.module}.${i.name}(${i.kind})`).join(', '),
    );
    return;
  }
  pass('wasm.imports', '0 imports (zero-import module)');

  const exportDescs = WebAssembly.Module.exports(mod);
  summary.exportsCount = exportDescs.length;

  let inst;
  const tInst0 = performance.now();
  try {
    inst = new WebAssembly.Instance(mod, {});
  } catch (e) {
    fail('wasm.instantiate', errText(e));
    return;
  }
  summary.instantiateMs = performance.now() - tInst0;
  const ex = inst.exports;

  const missing = [];
  const wrongType = [];
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in ex)) missing.push(name);
    else if (name === 'memory') {
      if (!(ex[name] instanceof WebAssembly.Memory)) wrongType.push(`${name}(not memory)`);
    } else if (typeof ex[name] !== 'function') {
      wrongType.push(`${name}(not function)`);
    }
  }
  const abiComplete = missing.length === 0 && wrongType.length === 0;
  summary.abiComplete = abiComplete;
  if (abiComplete) {
    pass('wasm.exports', `all ${REQUIRED_EXPORTS.length} required exports present (${exportDescs.length} total wasm exports)`);
  } else {
    fail(
      'wasm.exports',
      `missing=[${missing.join(', ')}] wrongType=[${wrongType.join(', ')}]` +
        (abiComplete ? '' : ' (incomplete ABI build; dependent checks that need missing exports are skipped)'),
    );
  }

  if (typeof ex.fbh_abi_version === 'function') {
    try {
      const v = ex.fbh_abi_version();
      summary.abiVersion = v;
      if (v === 1) pass('abi.version', 'fbh_abi_version() === 1');
      else fail('abi.version', `expected 1, got ${v}`);
    } catch (e) {
      fail('abi.version', `trap: ${errText(e)}`);
    }
  } else {
    skip('abi.version', 'missing export fbh_abi_version');
  }

  if (typeof ex.fbh_root === 'function') {
    try {
      const x = 0x0123456789abcdefn;
      const r = ex.fbh_root(x);
      if (normHash(r) === x) pass('abi.root', 'fbh_root(x) returns x');
      else fail('abi.root', `expected ${hex64(x)}, got ${typeof r === 'bigint' ? hex64(r) : r}`);
    } catch (e) {
      fail('abi.root', `trap: ${errText(e)}`);
    }
  } else {
    skip('abi.root', 'missing export fbh_root');
  }

  if (
    FRAME_W === 512 &&
    FRAME_H === 288 &&
    FRAME_WORDS === 147456 &&
    FRAME_BYTES === 589824 &&
    AUDIO_MAX_FRAMES === 1024 &&
    AUDIO_MAX_SAMPLES === 2048 &&
    AUDIO_BYTES === 4096
  ) {
    pass(
      'abi.constants',
      'FRAME_W=512, FRAME_H=288, FRAME_WORDS=147456 (589824 B), AUDIO_RATE=32768 Hz assumed, audio slice=2048 i16 samples (1024 stereo frames, 4096 B)',
    );
  } else {
    fail('abi.constants', 'internal frame/audio constants do not match docs/ABI.md');
  }

  // ---- Buffers, create, reset -------------------------------------------------
  const hasFn = (n) => typeof ex[n] === 'function';
  const hasMemory = ex.memory instanceof WebAssembly.Memory;
  let primary = null;
  const needForGame = ['blood_alloc', 'fbh_create', 'fbh_reset', 'fbh_set_buttons', 'fbh_step'];
  if (hasMemory && needForGame.every(hasFn)) {
    try {
      primary = new Game(mod, 'primary');
      const { framePtr, audioPtr } = primary.allocBuffers();
      const problems = [];
      if (!Number.isInteger(framePtr) || framePtr <= 0) problems.push(`framePtr=${framePtr}`);
      if (!Number.isInteger(audioPtr) || audioPtr <= 0) problems.push(`audioPtr=${audioPtr}`);
      if (framePtr === audioPtr) problems.push('framePtr === audioPtr');
      if (framePtr % 16 !== 0) problems.push(`framePtr % 16 = ${framePtr % 16}`);
      if (audioPtr % 16 !== 0) problems.push(`audioPtr % 16 = ${audioPtr % 16}`);
      const memBytes = primary.memory.buffer.byteLength;
      if (framePtr + FRAME_BYTES > memBytes) problems.push(`frame buffer out of bounds (${framePtr}+${FRAME_BYTES} > ${memBytes})`);
      if (audioPtr + AUDIO_BYTES > memBytes) problems.push(`audio buffer out of bounds (${audioPtr}+${AUDIO_BYTES} > ${memBytes})`);
      if (problems.length) {
        fail('memory.alloc', problems.join('; '));
        primary.dispose();
        primary = null;
      } else {
        pass(
          'memory.alloc',
          `framePtr=${framePtr} (${FRAME_BYTES} B), audioPtr=${audioPtr} (${AUDIO_BYTES} B), 16-byte aligned, memory=${memBytes} B`,
        );
      }
    } catch (e) {
      fail('memory.alloc', errText(e));
      primary = null;
    }
  } else {
    skip('memory.alloc', 'required alloc/create exports missing');
  }

  if (primary) {
    const pex = primary.exports;
    try {
      const handle = pex.fbh_create();
      if (typeof handle !== 'bigint') throw new Error(`fbh_create() returned ${typeof handle}, expected bigint (u64)`);
      if (handle === 0n) throw new Error('fbh_create() returned zero handle');
      primary.handle = handle;
      primary.refreshViews();
      const rr = pex.fbh_reset(handle, SEED_MAIN >>> 0);
      if (rr !== 1) throw new Error(`fbh_reset() returned ${rr}, expected 1`);
      primary.refreshViews();
      pass('abi.create_reset', `handle=${hex64(handle)} (non-zero bigint), reset(seed)=1`);
    } catch (e) {
      fail('abi.create_reset', errText(e));
      primary.dispose();
      primary = null;
    }
  }

  if (primary) {
    const pex = primary.exports;
    const h = primary.handle;
    // Reset defaults contract: TITLE, 1P, Normal, mute off, not in match, frame count 0.
    const checkable = ['fbh_get_phase', 'fbh_get_mode', 'fbh_get_difficulty', 'fbh_get_flags', 'fbh_get_frame_count']
      .some((n) => typeof pex[n] === 'function');
    if (checkable) {
      const problems = [];
      try {
        if (typeof pex.fbh_get_phase === 'function' && pex.fbh_get_phase(h) >>> 0 !== PHASE.TITLE) {
          problems.push(`phase=${pex.fbh_get_phase(h)} expected TITLE(0)`);
        }
        if (typeof pex.fbh_get_mode === 'function' && pex.fbh_get_mode(h) >>> 0 !== 0) {
          problems.push(`mode=${pex.fbh_get_mode(h)} expected 1P(0)`);
        }
        if (typeof pex.fbh_get_difficulty === 'function' && pex.fbh_get_difficulty(h) >>> 0 !== 1) {
          problems.push(`difficulty=${pex.fbh_get_difficulty(h)} expected Normal(1)`);
        }
        if (typeof pex.fbh_get_flags === 'function') {
          const fl = pex.fbh_get_flags(h) >>> 0;
          if (fl & 1) problems.push('mute flag set after reset');
          if (fl & 16) problems.push('in-match flag set after reset');
          if (fl & 8) problems.push('paused flag set after reset');
        }
        if (typeof pex.fbh_get_frame_count === 'function' && pex.fbh_get_frame_count(h) >>> 0 !== 0) {
          problems.push(`frame_count=${pex.fbh_get_frame_count(h)} expected 0`);
        }
        if (typeof pex.fbh_get_team_blood === 'function') {
          const b0 = pex.fbh_get_team_blood(h, 0) >>> 0;
          const b1 = pex.fbh_get_team_blood(h, 1) >>> 0;
          if (b0 !== 0 || b1 !== 0) problems.push(`team blood after reset=${b0}/${b1}, expected 0/0 outside match`);
          if ((pex.fbh_get_team_blood(h, 2) >>> 0) !== 0) problems.push('team_blood(invalid team) expected 0');
        }
        if (typeof pex.fbh_get_score === 'function') {
          if ((pex.fbh_get_score(h, 2) >>> 0) !== 0) problems.push('get_score(invalid team) expected 0');
          if ((pex.fbh_get_score(h, 0) >>> 0) !== 0 || (pex.fbh_get_score(h, 1) >>> 0) !== 0) {
            problems.push('score after reset expected 0-0');
          }
        }
      } catch (e) {
        problems.push(`trap: ${errText(e)}`);
      }
      if (problems.length) fail('abi.reset_defaults', problems.join('; '));
      else pass('abi.reset_defaults', 'TITLE, 1P, Normal, mute off, outside match, score 0-0, blood 0/0, invalid team 0, frame_count 0');
    }

    // set_buttons masks reserved bits 20..31 and returns the stored mask.
    try {
      const m = BTN.RIGHT | BTN.SHOOT;
      const ret = pex.fbh_set_buttons(h, m) >>> 0;
      const fullRet = pex.fbh_set_buttons(h, 0xffffffff) >>> 0;
      const zeroRet = pex.fbh_set_buttons(h, 0) >>> 0;
      if (ret === m && fullRet === 0xfffff && zeroRet === 0) {
        pass('abi.set_buttons', `returns stored mask (0x${m.toString(16)}), masks reserved bits (0xffffffff -> 0x${fullRet.toString(16)})`);
      } else {
        fail(
          'abi.set_buttons',
          `expected 0x${m.toString(16)}/0xfffff/0, got 0x${ret.toString(16)}/0x${fullRet.toString(16)}/0x${zeroRet.toString(16)}`,
        );
      }
    } catch (e) {
      fail('abi.set_buttons', `trap: ${errText(e)}`);
    }

    // Reset again before the scripted run.
    let resetOk = true;
    try {
      const rr = pex.fbh_reset(h, SEED_MAIN >>> 0);
      if (rr !== 1) throw new Error(`fbh_reset() returned ${rr}`);
      primary.refreshViews();
    } catch (e) {
      resetOk = false;
      fail('scripted.reset', errText(e));
    }

    if (resetOk) runScripted(primary);
  } else {
    skip('scripted', 'no usable game handle (see failures above)');
  }

  const baseGameExports = ['fbh_create', 'fbh_reset', 'fbh_step', 'fbh_set_buttons', 'blood_alloc', 'blood_free'];

  // ---- Determinism -----------------------------------------------------------
  if (hasMemory && [...baseGameExports, 'fbh_state_hash'].every(hasFn)) {
    runDeterminism(mod);
  } else {
    skip('determinism', 'missing exports required for determinism test');
  }

  // ---- start_match contract --------------------------------------------------
  if (
    hasMemory &&
    [...baseGameExports, 'fbh_start_match', 'fbh_get_phase', 'fbh_get_mode', 'fbh_get_difficulty', 'fbh_state_hash', 'fbh_get_score'].every(hasFn)
  ) {
    runStartMatchContract(mod);
  } else {
    skip('start_match.contract', 'missing export fbh_start_match and/or getters');
  }

  // ---- set_difficulty contract ----------------------------------------------
  if (
    hasMemory &&
    [...baseGameExports, 'fbh_set_difficulty', 'fbh_get_difficulty', 'fbh_get_phase', 'fbh_state_hash', 'fbh_start_match', 'fbh_get_frame_count'].every(hasFn)
  ) {
    runSetDifficultyContract(mod);
  } else {
    skip('set_difficulty.contract', 'missing export fbh_set_difficulty and/or getters/start_match');
  }

  // ---- Goal reachability -----------------------------------------------------
  if (
    hasMemory &&
    [...baseGameExports, 'fbh_start_match', 'fbh_get_phase', 'fbh_get_score'].every(hasFn)
  ) {
    runGoalReachability(mod);
  } else {
    skip('scripted_goal', 'missing exports required for goal test (fbh_start_match/get_phase/get_score)');
    summary.goal = 'SKIP';
  }

  // ---- Mute ------------------------------------------------------------------
  if (
    hasMemory &&
    [...baseGameExports, 'fbh_set_muted', 'fbh_get_flags', 'fbh_state_hash', 'fbh_start_match'].every(hasFn)
  ) {
    runMuteTest(mod);
  } else {
    skip('mute.contract', 'missing export fbh_set_muted/fbh_get_flags/fbh_state_hash and/or step/create exports');
  }

  // ---- Reduced motion --------------------------------------------------------
  if (hasMemory && [...baseGameExports, 'fbh_set_reduced_motion', 'fbh_get_flags', 'fbh_state_hash'].every(hasFn)) {
    runReducedMotionTest(mod);
  } else {
    skip('motion.reduced_twin', 'missing export fbh_set_reduced_motion/fbh_get_flags/fbh_state_hash and/or step/create exports');
  }

  // ---- Controls named on the screens -----------------------------------------
  if (hasMemory && [...baseGameExports, 'fbh_set_controls', 'fbh_state_hash'].every(hasFn)) {
    runControlsTest(mod);
  } else {
    skip('controls.twin', 'missing export fbh_set_controls/fbh_state_hash and/or step/create exports');
  }

  // ---- Performance -----------------------------------------------------------
  if (hasMemory && baseGameExports.every(hasFn)) {
    runPerformance(mod);
  } else {
    skip('perf.step', 'missing exports required for performance run');
  }

  // ---- Cleanup on primary handle --------------------------------------------
  if (primary) {
    const disposition = primary.dispose();
    if (disposition.errors.length) {
      fail('cleanup.destroy', disposition.errors.join('; '));
    } else if (disposition.destroyRet === 1) {
      pass('cleanup.destroy', 'fbh_destroy returned 1; frame/audio buffers freed');
    } else {
      fail('cleanup.destroy', `fbh_destroy returned ${disposition.destroyRet}, expected 1`);
    }
  }
}

// ---------------------------------------------------------------------------
// Scripted 600-tick test
// ---------------------------------------------------------------------------

function runScripted(g) {
  const ex = g.exports;
  const h = g.handle;
  const N = 600;
  const MAX_VIOL = 5;
  const addViol = (arr, msg) => {
    if (arr.length < MAX_VIOL) arr.push(msg);
  };

  // Slice-length validation: frameWords is an element count (147456), not bytes.
  // Wrong frame length must return 0 and write/advance nothing.
  try {
    ex.fbh_set_buttons(h, 0);
    g.refreshViews();
    const beforeHash = normHash(ex.fbh_state_hash(h));
    const beforeFc = typeof ex.fbh_get_frame_count === 'function' ? ex.fbh_get_frame_count(h) >>> 0 : null;
    const beforeMem = g.memory.buffer.byteLength;
    g.frame.fill(0xdeadbeef);
    g.audio.fill(0x5a5a);
    const ret = ex.fbh_step(h, g.framePtr, FRAME_WORDS - 1, g.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
    g.refreshViews();
    const afterHash = normHash(ex.fbh_state_hash(h));
    const afterFc = typeof ex.fbh_get_frame_count === 'function' ? ex.fbh_get_frame_count(h) >>> 0 : null;
    let frameWrites = 0;
    for (let i = 0; i < FRAME_WORDS; i++) {
      if (g.frame[i] !== 0xdeadbeef) frameWrites++;
    }
    let audioWrites = 0;
    for (let i = 0; i < AUDIO_MAX_SAMPLES; i++) {
      if ((g.audio[i] & 0xffff) !== 0x5a5a) audioWrites++;
    }
    const problems = [];
    if (ret !== 0) problems.push(`returned ${ret}, expected 0`);
    if (afterHash !== beforeHash) problems.push(`state hash changed (${hex64(beforeHash)} -> ${hex64(afterHash)})`);
    if (beforeFc !== null && afterFc !== beforeFc) problems.push(`frame_count changed ${beforeFc} -> ${afterFc}`);
    if (frameWrites > 0) problems.push(`${frameWrites} frame word(s) written`);
    if (audioWrites > 0) problems.push(`${audioWrites} audio sample(s) written`);
    if (g.memory.buffer.byteLength !== beforeMem) problems.push('memory grew');
    if (problems.length) {
      fail('abi.step_bad_frame_length', `fbh_step(h, framePtr, 147455, audioPtr, 2048): ${problems.join('; ')}`);
    } else {
      pass(
        'abi.step_bad_frame_length',
        `fbh_step(h, framePtr, 147455, audioPtr, 2048) -> 0; state hash ${hex64(beforeHash)}, frame_count ${beforeFc ?? 'n/a'}, no frame/audio writes, memory unchanged`,
      );
    }
  } catch (e) {
    fail('abi.step_bad_frame_length', `trap: ${errText(e)}`);
  }

  // Clean reset before the scripted run (also restores audio carry/frame count to 0).
  try {
    const rr = ex.fbh_reset(h, SEED_MAIN >>> 0);
    if (rr !== 1) throw new Error(`fbh_reset() returned ${rr}`);
    g.refreshViews();
  } catch (e) {
    fail('scripted.reset', errText(e));
    return;
  }

  const stats = {
    ticks: 0,
    trap: null,
    audioMin: Infinity,
    audioMax: -Infinity,
    audioOutOfRange: [],
    audioBadCount: [],
    audioWindowViolations: [],
    audioNonzeroSteps: 0,
    audioPeak: 0,
    count546: 0,
    count547: 0,
    windowsChecked: 0,
    zeroFrameTicks: [],
    analyzedFrames: 0,
    minDistinct: Infinity,
    maxDistinct: 0,
    lowDistinctFrames: [],
    alphaBadFrames: 0,
    firstAlphaBad: null,
    frameHashFinal: null,
    phaseTransitions: [],
    phasesSeen: new Set(),
    getterProblems: [],
    flagProblems: [],
    frameCountProblems: [],
    scoreProblems: [],
    finalScore: [0, 0],
    memBeforeSteps: g.memory.buffer.byteLength,
    memAfterSteps: g.memory.buffer.byteLength,
    bufferChangesDuringStep: 0,
    pause: null,
  };

  let lastPhase = -1;
  let phase = typeof ex.fbh_get_phase === 'function' ? ex.fbh_get_phase(h) >>> 0 : null;
  let prevScores = [null, null];
  const PAUSE_HOLD = 30;
  let pauseStart = null;
  let phaseBeforePause = null;
  let pausedSeen = false;
  let pausedAtTick = null;
  let pauseClock = null;
  let pauseClockChanged = false;
  let pauseExitTick = null;
  const pauseViolations = [];
  const audioFrames = new Array(N).fill(0);

  try {
    for (let i = 0; i < N; i++) {
      // State-aware pause window: once in a pausable phase (KICKOFF/PLAY/GOLDEN_GOAL), press
      // PAUSE, stay idle 29 ticks, press PAUSE again to resume, release, then continue inputs.
      // (Pause is ignored during GOAL/HALF_TIME/RESULT, so a fixed tick could land in a goal
      // celebration once scripted inputs score.)
      if (
        pauseStart === null &&
        i >= 85 &&
        i <= 480 &&
        phase !== null &&
        (phase === PHASE.KICKOFF || phase === PHASE.PLAY || phase === PHASE.GOLDEN_GOAL)
      ) {
        pauseStart = i;
        phaseBeforePause = phase;
      }
      let mask;
      if (pauseStart !== null && i >= pauseStart && i < pauseStart + PAUSE_HOLD + 2) {
        const rel = i - pauseStart;
        mask = rel === 0 || rel === PAUSE_HOLD ? BTN.PAUSE : 0;
      } else {
        mask = scriptMask(i);
      }
      let n;
      try {
        ex.fbh_set_buttons(h, mask >>> 0);
        g.refreshViews();
        const before = g._buffer;
        n = ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        g.refreshViews();
        if (g._buffer !== before) g.bufferChangesDuringStep++;
      } catch (e) {
        stats.trap = { tick: i, mask, error: errText(e) };
        break;
      }
      stats.ticks = i + 1;
      audioFrames[i] = n;

      // Audio return bounds: 1..1024 (canonical ABI: 546 or 547 every tick).
      if (!(n >= 1 && n <= AUDIO_MAX_FRAMES)) {
        addViol(stats.audioOutOfRange, `tick ${i}: audioFrames=${n}`);
      } else {
        stats.audioMin = Math.min(stats.audioMin, n);
        stats.audioMax = Math.max(stats.audioMax, n);
        if (n === 546) stats.count546++;
        else if (n === 547) stats.count547++;
        if (n !== 546 && n !== 547) addViol(stats.audioBadCount, `tick ${i}: ${n} (expected 546 or 547)`);
        const as = audioStats(g.audio, n);
        if (as.nonzero > 0) stats.audioNonzeroSteps++;
        if (as.peak > stats.audioPeak) stats.audioPeak = as.peak;
      }

      // Frame nonzero + all alpha bytes 0xFF every step; distinct-colour analysis periodically.
      const scan = scanFrameOpaque(g.frame);
      if (scan.nonzero === 0) addViol(stats.zeroFrameTicks, `tick ${i}`);
      if (scan.badAlpha > 0) {
        stats.alphaBadFrames++;
        if (stats.firstAlphaBad === null) {
          stats.firstAlphaBad = `tick ${i}: ${scan.badAlpha} pixel(s) alpha!=0xFF, first index ${scan.firstBadAlpha}`;
        }
      }
      if (i % 30 === 0 || i === N - 1) {
        const fa = analyzeFrame(g.frame);
        stats.analyzedFrames++;
        stats.minDistinct = Math.min(stats.minDistinct, fa.distinct);
        stats.maxDistinct = Math.max(stats.maxDistinct, fa.distinct);
        if (fa.distinct < 4) addViol(stats.lowDistinctFrames, `tick ${i}: ${fa.distinct} distinct colour(s)`);
        if (i === N - 1) stats.frameHashFinal = fa.hash;
      }

      // Getters and invariants.
      try {
        if (typeof ex.fbh_get_phase === 'function') {
          phase = ex.fbh_get_phase(h) >>> 0;
          if (phase > 7) addViol(stats.getterProblems, `tick ${i}: phase=${phase} out of 0..7`);
          stats.phasesSeen.add(phase);
          if (phase !== lastPhase) {
            stats.phaseTransitions.push({ tick: i, phase });
            lastPhase = phase;
          }
        }
        if (typeof ex.fbh_get_score === 'function') {
          const s0 = ex.fbh_get_score(h, 0) >>> 0;
          const s1 = ex.fbh_get_score(h, 1) >>> 0;
          for (let t = 0; t < 2; t++) {
            const s = t === 0 ? s0 : s1;
            if (prevScores[t] !== null && s < prevScores[t]) {
              addViol(stats.scoreProblems, `tick ${i}: team${t} score ${prevScores[t]} -> ${s}`);
            }
            prevScores[t] = s;
          }
          stats.finalScore = [s0, s1];
        }
        if (typeof ex.fbh_get_mode === 'function') {
          const m = ex.fbh_get_mode(h) >>> 0;
          if (m > 1) addViol(stats.getterProblems, `tick ${i}: mode=${m}`);
        }
        if (typeof ex.fbh_get_difficulty === 'function') {
          const d = ex.fbh_get_difficulty(h) >>> 0;
          if (d > 2) addViol(stats.getterProblems, `tick ${i}: difficulty=${d}`);
        }
        if (typeof ex.fbh_get_team_blood === 'function') {
          for (let t = 0; t < 2; t++) {
            const b = ex.fbh_get_team_blood(h, t) >>> 0;
            if (b > 1000) addViol(stats.getterProblems, `tick ${i}: team_blood(${t})=${b} > 1000`);
          }
        }
        if (typeof ex.fbh_get_clock === 'function') {
          const clock = ex.fbh_get_clock(h) >>> 0;
          if (phase !== null && [1, 2, 3, 4, 5].includes(phase) && clock > 2700) {
            addViol(stats.getterProblems, `tick ${i}: clock=${clock} > 2700 in phase ${phase}`);
          }
        }
        if (typeof ex.fbh_get_frame_count === 'function') {
          const fc = ex.fbh_get_frame_count(h) >>> 0;
          if (fc !== i + 1) addViol(stats.frameCountProblems, `tick ${i}: frame_count=${fc}, expected ${i + 1}`);
        }
        if (typeof ex.fbh_get_flags === 'function' && phase !== null) {
          const fl = ex.fbh_get_flags(h) >>> 0;
          const inMatch = phase === PHASE.KICKOFF || phase === PHASE.PLAY || phase === PHASE.GOAL || phase === PHASE.HALF_TIME || phase === PHASE.PAUSED || phase === PHASE.GOLDEN_GOAL;
          if (((fl >>> 3) & 1) !== (phase === PHASE.PAUSED ? 1 : 0)) {
            addViol(stats.flagProblems, `tick ${i}: paused flag=${(fl >>> 3) & 1} but phase=${phase}`);
          }
          if (((fl >>> 4) & 1) !== (inMatch ? 1 : 0)) {
            addViol(stats.flagProblems, `tick ${i}: in-match flag=${(fl >>> 4) & 1} but phase=${phase}`);
          }
          if ((fl & 1) !== 0) addViol(stats.flagProblems, `tick ${i}: mute flag set without MUTE input`);
          if (phase === PHASE.GOLDEN_GOAL && ((fl >>> 2) & 1) !== 1) {
            addViol(stats.flagProblems, `tick ${i}: golden-goal flag clear in GOLDEN_GOAL`);
          }
        }
      } catch (e) {
        addViol(stats.getterProblems, `tick ${i}: getter trap ${errText(e)}`);
      }

      // Pause toggle observations for the dynamic pause window.
      if (pauseStart !== null && i >= pauseStart && i <= pauseStart + PAUSE_HOLD - 1) {
        if (phase === PHASE.PAUSED) {
          if (!pausedSeen) {
            pausedSeen = true;
            pausedAtTick = i;
            pauseClock = typeof ex.fbh_get_clock === 'function' ? ex.fbh_get_clock(h) >>> 0 : null;
          }
        }
        if (pausedSeen) {
          if (phase !== PHASE.PAUSED) addViol(pauseViolations, `left PAUSED at tick ${i} (phase ${phase}) before unpause`);
          if (pauseClock !== null && typeof ex.fbh_get_clock === 'function') {
            const c = ex.fbh_get_clock(h) >>> 0;
            if (c !== pauseClock) {
              pauseClockChanged = true;
              addViol(pauseViolations, `clock ${pauseClock} -> ${c} while paused at tick ${i}`);
            }
          }
        }
      }
      if (pauseStart !== null && i >= pauseStart + PAUSE_HOLD && i <= pauseStart + PAUSE_HOLD + 3 && pausedSeen) {
        if (phase !== PHASE.PAUSED && pauseExitTick === null) pauseExitTick = i;
      }
    }
  } finally {
    // stats are complete even after a trap
  }

  stats.memAfterSteps = g.memory.buffer.byteLength;
  stats.bufferChangesDuringStep = g.bufferChangesDuringStep;

  // 60 consecutive ticks must sum to exactly 32768 frames (32768 Hz at 60 Hz).
  if (stats.audioOutOfRange.length === 0 && audioFrames.length === N) {
    for (let s = 0; s + 60 <= N; s++) {
      let sum = 0;
      for (let k = 0; k < 60; k++) sum += audioFrames[s + k];
      stats.windowsChecked++;
      if (sum !== 32768) {
        addViol(stats.audioWindowViolations, `ticks ${s}..${s + 59}: sum=${sum} (expected 32768)`);
      }
    }
  }

  stats.pause = {
    pauseStart,
    phaseBeforePause,
    pausedSeen,
    pausedAtTick,
    pauseClock,
    pauseClockChanged,
    pauseExitTick,
    violations: pauseViolations,
  };

  if (stats.trap) {
    fail(
      'scripted.no_trap',
      `wasm trap at tick ${stats.trap.tick} (mask=0x${stats.trap.mask.toString(16)}): ${stats.trap.error}`,
    );
    skip('scripted.checks', `aborted after trap at tick ${stats.trap.tick}`);
    summary.scripted = stats;
    return;
  }
  pass('scripted.no_trap', `${stats.ticks} ticks stepped without trap or JS exception`);

  if (stats.audioOutOfRange.length) {
    fail('scripted.audio_bounds', `audio frame count outside 1..1024: ${stats.audioOutOfRange.join('; ')}`);
  } else {
    pass('scripted.audio_bounds', `every step returned 1..1024 audio frames (observed ${stats.audioMin}..${stats.audioMax})`);
  }

  if (stats.audioBadCount.length === 0 && stats.audioWindowViolations.length === 0) {
    pass(
      'scripted.audio_counts',
      `all ${stats.ticks} ticks returned 546 or 547 frames (546×${stats.count546}, 547×${stats.count547}); all ${stats.windowsChecked} 60-tick windows sum to 32768`,
    );
  } else {
    const bits = [];
    if (stats.audioBadCount.length) bits.push(`non-546/547 ticks: ${stats.audioBadCount.join('; ')}`);
    if (stats.audioWindowViolations.length) bits.push(`60-tick sum violations: ${stats.audioWindowViolations.join('; ')}`);
    fail('scripted.audio_counts', bits.join('; '));
  }

  if (stats.audioNonzeroSteps > 0) {
    pass(
      'scripted.audio_nonzero',
      `${stats.audioNonzeroSteps}/${stats.ticks} steps had nonzero samples (peak ${stats.audioPeak})`,
    );
  } else {
    fail('scripted.audio_nonzero', `all ${stats.ticks} steps produced silent audio (all samples zero)`);
  }

  if (stats.zeroFrameTicks.length) {
    fail('scripted.frame_nonzero', `all-zero frame on tick(s): ${stats.zeroFrameTicks.join(', ')}`);
  } else {
    pass('scripted.frame_nonzero', `all ${stats.ticks} frames contained non-zero pixels`);
  }

  if (stats.analyzedFrames > 0 && stats.lowDistinctFrames.length === 0 && stats.alphaBadFrames === 0) {
    pass(
      'scripted.frame_nonblank',
      `${stats.analyzedFrames} distinct-colour analyses: ${stats.minDistinct}..${stats.maxDistinct} colours; all ${stats.ticks}×${FRAME_WORDS} pixels alpha=0xFF`,
    );
  } else {
    const parts = [];
    if (stats.lowDistinctFrames.length) parts.push(`low distinct: ${stats.lowDistinctFrames.join('; ')}`);
    if (stats.alphaBadFrames) parts.push(`${stats.alphaBadFrames} frame(s) with non-opaque alpha; first ${stats.firstAlphaBad}`);
    if (stats.analyzedFrames === 0) parts.push('no frames analysed');
    fail('scripted.frame_nonblank', parts.join('; '));
  }

  if (stats.memAfterSteps === stats.memBeforeSteps && stats.bufferChangesDuringStep === 0) {
    pass(
      'scripted.memory_stable',
      `memory.buffer.byteLength unchanged at ${stats.memBeforeSteps} bytes across ${stats.ticks} steps (no growth/alloc in fbh_step)`,
    );
  } else {
    fail(
      'scripted.memory_stable',
      `memory grew during fbh_step: ${stats.memBeforeSteps} -> ${stats.memAfterSteps} bytes (${stats.bufferChangesDuringStep} buffer change(s))`,
    );
  }

  const maxShown = 16;
  const transitionText = stats.phaseTransitions
    .slice(0, maxShown)
    .map((t) => `${PHASE_NAMES[t.phase] ?? t.phase}@${t.tick}`)
    .join(' -> ');
  const transitions =
    stats.phaseTransitions.length > maxShown
      ? `${transitionText} -> ... (${stats.phaseTransitions.length} transitions total)`
      : transitionText;
  if (stats.getterProblems.length === 0 && stats.flagProblems.length === 0) {
    pass('scripted.getters', `ranges valid, flags consistent; phases: ${transitions || 'none observed'}`);
  } else {
    fail('scripted.getters', [...stats.getterProblems, ...stats.flagProblems].join('; '));
  }

  if (typeof ex.fbh_get_frame_count === 'function') {
    if (stats.frameCountProblems.length === 0) {
      pass('scripted.frame_count', `fbh_get_frame_count advanced 1 per step (final ${stats.ticks})`);
    } else {
      fail('scripted.frame_count', stats.frameCountProblems.join('; '));
    }
  } else {
    skip('scripted.frame_count', 'missing export fbh_get_frame_count');
  }

  if (typeof ex.fbh_get_score === 'function') {
    if (stats.scoreProblems.length === 0) {
      pass('scripted.score_monotonic', `no score decrement over ${stats.ticks} ticks (final ${stats.finalScore[0]}-${stats.finalScore[1]})`);
    } else {
      fail('scripted.score_monotonic', stats.scoreProblems.join('; '));
    }
  } else {
    skip('scripted.score_monotonic', 'missing export fbh_get_score');
  }

  // Pause toggle contract.
  const pauseIsMatchPhase = phaseBeforePause !== null && [1, 2, 7].includes(phaseBeforePause);
  const pauseOk =
    stats.pause.pausedSeen &&
    stats.pause.violations.length === 0 &&
    stats.pause.pauseExitTick !== null;
  if (!abiCompleteCheck(g)) {
    if (stats.pause.pausedSeen && pauseOk) {
      pass('scripted.pause', `entered PAUSED at tick ${stats.pause.pausedAtTick}, clock frozen, resumed at tick ${stats.pause.pauseExitTick}`);
    } else {
      skip('scripted.pause', 'incomplete ABI exports (stub/partial build): pause contract not asserted');
    }
  } else if (phaseBeforePause === null) {
    fail('scripted.pause', 'never observed a pausable phase (KICKOFF/PLAY/GOLDEN_GOAL) between ticks 85..480 to inject the pause test');
  } else if (!pauseIsMatchPhase) {
    fail(
      'scripted.pause',
      `expected KICKOFF/PLAY/GOLDEN_GOAL before pause test, saw phase ${phaseBeforePause} (${PHASE_NAMES[phaseBeforePause] ?? '?'})`,
    );
  } else if (pauseOk) {
    pass(
      'scripted.pause',
      `PAUSE at tick ${stats.pause.pauseStart} (${PHASE_NAMES[phaseBeforePause]}) -> PAUSED(tick ${stats.pause.pausedAtTick}), clock frozen at ${stats.pause.pauseClock}, resumed at tick ${stats.pause.pauseExitTick}`,
    );
  } else {
    const bits = [];
    if (!stats.pause.pausedSeen) bits.push('PAUSED phase never observed after PAUSE edge');
    if (stats.pause.violations.length) bits.push(stats.pause.violations.join('; '));
    if (stats.pause.pausedSeen && stats.pause.pauseExitTick === null) bits.push('did not leave PAUSED after second PAUSE edge');
    fail('scripted.pause', bits.join('; '));
  }

  summary.scripted = stats;
}

function abiCompleteCheck(g) {
  // A module instantiated under a partial/stub ABI is missing required exports.
  // Callers only reach Game with core functions present; check the ABI surface directly.
  const ex = g.exports;
  return REQUIRED_EXPORTS.every((n) => (n === 'memory' ? ex[n] instanceof WebAssembly.Memory : typeof ex[n] === 'function'));
}

// Expose only for internal sanity when loaded as the entry script; no exports needed otherwise.

// ---------------------------------------------------------------------------
// Determinism: two fresh instances, same seed, identical inputs (900 ticks)
// ---------------------------------------------------------------------------

function runDeterminism(mod) {
  const TICKS = 900;
  let gA = null;
  let gB = null;
  let gC = null;
  let gD = null;
  try {
    gA = createFreshGame(mod, SEED_DET, 'detA');
    gB = createFreshGame(mod, SEED_DET, 'detB');
    gC = createFreshGame(mod, SEED_DET, 'detC');
    const SEED_OTHER = (SEED_DET ^ 0x5bd1e995) >>> 0;
    gD = createFreshGame(mod, SEED_OTHER, 'detD');
    const exA = gA.exports;
    const exB = gB.exports;
    const exC = gC.exports;
    const exD = gD.exports;

    const initialHashA = normHash(exA.fbh_state_hash(gA.handle));
    const initialHashD = normHash(exD.fbh_state_hash(gD.handle));

    let firstMismatch = null;
    let trap = null;
    let finalHashA = null;
    let finalHashB = null;
    let finalHashC = null;
    let finalHashD = null;
    let lastNA = 0;
    let lastNB = 0;

    for (let i = 0; i < TICKS; i++) {
      const mask = scriptMask(i);
      const maskC = mask | (i >= 780 ? BTN.DOWN | BTN.RAGE : 0);
      try {
        exA.fbh_set_buttons(gA.handle, mask >>> 0);
        gA.refreshViews();
        lastNA = exA.fbh_step(gA.handle, gA.framePtr, FRAME_WORDS, gA.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        gA.refreshViews();

        exB.fbh_set_buttons(gB.handle, mask >>> 0);
        gB.refreshViews();
        lastNB = exB.fbh_step(gB.handle, gB.framePtr, FRAME_WORDS, gB.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        gB.refreshViews();

        exC.fbh_set_buttons(gC.handle, maskC >>> 0);
        gC.refreshViews();
        exC.fbh_step(gC.handle, gC.framePtr, FRAME_WORDS, gC.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        gC.refreshViews();

        exD.fbh_set_buttons(gD.handle, mask >>> 0);
        gD.refreshViews();
        exD.fbh_step(gD.handle, gD.framePtr, FRAME_WORDS, gD.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        gD.refreshViews();
      } catch (e) {
        trap = { tick: i, error: errText(e) };
        break;
      }
      const hA = normHash(exA.fbh_state_hash(gA.handle));
      const hB = normHash(exB.fbh_state_hash(gB.handle));
      finalHashA = hA;
      finalHashB = hB;
      if (hA !== hB && firstMismatch === null) {
        firstMismatch = { tick: i, a: hex64(hA), b: hex64(hB) };
      }
    }

    if (trap) {
      fail('determinism.identical', `trap at tick ${trap.tick}: ${trap.error}`);
      fail('determinism.input_sensitivity', 'skipped due to trap');
      fail('determinism.seed_sensitivity', 'skipped due to trap');
      summary.determinism = { ok: false, trap };
      return;
    }

    finalHashC = normHash(exC.fbh_state_hash(gC.handle));
    finalHashD = normHash(exD.fbh_state_hash(gD.handle));

    const frameA = analyzeFrame(gA.frame);
    const frameB = analyzeFrame(gB.frame);
    const frameEqual = frameA.hash === frameB.hash;
    const audioEqual =
      lastNA === lastNB && audioFingerprint(gA.audio, lastNA) === audioFingerprint(gB.audio, lastNB);

    if (firstMismatch === null && frameEqual && audioEqual) {
      pass(
        'determinism.identical',
        `2 fresh instances, seed=0x${(SEED_DET >>> 0).toString(16)}, ${TICKS} identical scripted ticks: state hash ${hex64(finalHashA)} equal every tick; final frame hash 0x${frameA.hash.toString(16)}, audio hash ${audioFingerprint(gA.audio, lastNA).toString(16)} equal (${lastNA} frames)`,
      );
      summary.determinism = {
        ok: true,
        ticks: TICKS,
        hash: hex64(finalHashA),
        frameHash: frameA.hash,
        audioFrames: lastNA,
      };
    } else {
      const bits = [];
      if (firstMismatch) bits.push(`state hash diverged at tick ${firstMismatch.tick}: A=${firstMismatch.a} B=${firstMismatch.b}`);
      if (!frameEqual) bits.push(`final frame hash differs: A=0x${frameA.hash.toString(16)} B=0x${frameB.hash.toString(16)}`);
      if (!audioEqual) bits.push(`final audio differs (frames A=${lastNA} B=${lastNB})`);
      fail('determinism.identical', bits.join('; '));
      summary.determinism = { ok: false, detail: bits.join('; ') };
    }

    if (finalHashC !== finalHashA) {
      pass(
        'determinism.input_sensitivity',
        `different inputs (DOWN+RAGE ticks 780..899) -> different state hash ${hex64(finalHashC)} vs ${hex64(finalHashA)}`,
      );
    } else {
      fail(
        'determinism.input_sensitivity',
        `state hash unchanged (${hex64(finalHashC)}) when inputs differed on ticks 780..899`,
      );
    }

    if (initialHashA !== initialHashD && finalHashD !== finalHashA) {
      pass(
        'determinism.seed_sensitivity',
        `different reset seed 0x${SEED_OTHER.toString(16)} -> different hash at reset (${hex64(initialHashD)} vs ${hex64(initialHashA)}) and after ${TICKS} ticks (${hex64(finalHashD)} vs ${hex64(finalHashA)})`,
      );
    } else {
      fail(
        'determinism.seed_sensitivity',
        `reset seed 0x${(SEED_DET >>> 0).toString(16)} vs 0x${SEED_OTHER.toString(16)} produced same hash (reset ${hex64(initialHashA)}/${hex64(initialHashD)}, final ${hex64(finalHashA)}/${hex64(finalHashD)})`,
      );
    }
  } catch (e) {
    fail('determinism.identical', errText(e));
    summary.determinism = { ok: false, detail: errText(e) };
  } finally {
    for (const g of [gA, gB, gC, gD]) {
      if (g) g.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// start_match contract (invalid args no-op, mode/difficulty, from TITLE and match)
// ---------------------------------------------------------------------------

function runStartMatchContract(mod) {
  let g = null;
  try {
    g = createFreshGame(mod, SEED_START, 'startmatch');
    const ex = g.exports;
    const h = g.handle;
    const problems = [];

    const step0 = () => {
      ex.fbh_set_buttons(h, 0);
      g.refreshViews();
      ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
      g.refreshViews();
    };

    // Advance a few TITLE ticks so frame_count > 0 (start_match must leave frame_count as-is).
    for (let i = 0; i < 5; i++) step0();
    const fcBefore = ex.fbh_get_frame_count(h) >>> 0;
    const modeBefore = ex.fbh_get_mode(h) >>> 0;
    const diffBefore = ex.fbh_get_difficulty(h) >>> 0;
    const phaseBefore = ex.fbh_get_phase(h) >>> 0;
    const hashBefore = normHash(ex.fbh_state_hash(h));

    // Invalid arguments in TITLE: return 0 and change nothing.
    const invalidCalls = [
      [2, 0],
      [0, 3],
      [2, 3],
      [0xffffffff, 0],
      [0, 0xffffffff],
    ];
    for (const [m, d] of invalidCalls) {
      const r = ex.fbh_start_match(h, m >>> 0, d >>> 0) >>> 0;
      if (r !== 0) problems.push(`TITLE start_match(${m >>> 0},${d >>> 0}) returned ${r}, expected 0`);
    }
    if (normHash(ex.fbh_state_hash(h)) !== hashBefore) problems.push('invalid start_match changed state hash');
    if ((ex.fbh_get_phase(h) >>> 0) !== phaseBefore) problems.push(`invalid start_match changed phase ${phaseBefore} -> ${ex.fbh_get_phase(h)}`);
    if ((ex.fbh_get_mode(h) >>> 0) !== modeBefore) problems.push(`invalid start_match changed mode ${modeBefore} -> ${ex.fbh_get_mode(h)}`);
    if ((ex.fbh_get_difficulty(h) >>> 0) !== diffBefore) problems.push(`invalid start_match changed difficulty ${diffBefore} -> ${ex.fbh_get_difficulty(h)}`);
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcBefore) problems.push(`invalid start_match changed frame_count ${fcBefore} -> ${ex.fbh_get_frame_count(h)}`);

    // Valid 2P / Brutal.
    const r1 = ex.fbh_start_match(h, 1, 2) >>> 0;
    if (r1 !== 1) problems.push(`start_match(1,2) returned ${r1}, expected 1`);
    if ((ex.fbh_get_mode(h) >>> 0) !== 1) problems.push(`mode=${ex.fbh_get_mode(h)} expected 1 (2P)`);
    if ((ex.fbh_get_difficulty(h) >>> 0) !== 2) problems.push(`difficulty=${ex.fbh_get_difficulty(h)} expected 2 (Brutal)`);
    const ph1 = ex.fbh_get_phase(h) >>> 0;
    if (ph1 !== PHASE.KICKOFF) problems.push(`phase after start_match=${ph1} (${PHASE_NAMES[ph1] ?? '?'}), expected KICKOFF(1)`);
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcBefore) {
      problems.push(`start_match changed frame_count ${fcBefore} -> ${ex.fbh_get_frame_count(h)} (ABI: not reset by start_match)`);
    }
    if (typeof ex.fbh_get_flags === 'function') {
      const fl = ex.fbh_get_flags(h) >>> 0;
      if (!(fl & 16)) problems.push('in-match flag bit4 clear right after start_match');
    }
    if (typeof ex.fbh_get_team_blood === 'function') {
      for (let t = 0; t < 2; t++) {
        const b = ex.fbh_get_team_blood(h, t) >>> 0;
        if (b > 1000) problems.push(`team_blood(${t})=${b} > 1000 after start_match`);
      }
    }

    // Advance through kickoff to PLAY.
    let reachedPlay = false;
    let kickoffTicks = 0;
    for (let t = 0; t < 200; t++) {
      step0();
      kickoffTicks++;
      if ((ex.fbh_get_phase(h) >>> 0) === PHASE.PLAY) {
        reachedPlay = true;
        break;
      }
    }
    if (!reachedPlay) {
      const ph = ex.fbh_get_phase(h) >>> 0;
      problems.push(`KICKOFF did not reach PLAY(2) within 200 ticks (phase=${ph} ${PHASE_NAMES[ph] ?? '?'})`);
    }

    // Invalid args in a match also return 0 and change nothing.
    const hashPlay = normHash(ex.fbh_state_hash(h));
    const fcPlay = ex.fbh_get_frame_count(h) >>> 0;
    const phasePlay = ex.fbh_get_phase(h) >>> 0;
    for (const [m, d] of [[2, 0], [0, 3]]) {
      const r = ex.fbh_start_match(h, m, d) >>> 0;
      if (r !== 0) problems.push(`in-match start_match(${m},${d}) returned ${r}, expected 0`);
    }
    if (normHash(ex.fbh_state_hash(h)) !== hashPlay) problems.push('invalid start_match in match changed state hash');
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcPlay) problems.push('invalid start_match in match changed frame_count');
    if ((ex.fbh_get_phase(h) >>> 0) !== phasePlay) problems.push('invalid start_match in match changed phase');

    // Restart directly from PLAY as 1P Practice.
    const r2 = ex.fbh_start_match(h, 0, 0) >>> 0;
    if (r2 !== 1) problems.push(`start_match(0,0) from PLAY returned ${r2}, expected 1`);
    if ((ex.fbh_get_mode(h) >>> 0) !== 0) problems.push(`mode=${ex.fbh_get_mode(h)} expected 0 (1P) after restart`);
    if ((ex.fbh_get_difficulty(h) >>> 0) !== 0) problems.push(`difficulty=${ex.fbh_get_difficulty(h)} expected 0 (Practice) after restart`);
    const ph2 = ex.fbh_get_phase(h) >>> 0;
    if (ph2 !== PHASE.KICKOFF) problems.push(`phase after restart=${ph2}, expected KICKOFF(1)`);
    if ((ex.fbh_get_score(h, 0) >>> 0) !== 0 || (ex.fbh_get_score(h, 1) >>> 0) !== 0) {
      problems.push(`score after start_match=${ex.fbh_get_score(h, 0)}-${ex.fbh_get_score(h, 1)}, expected 0-0`);
    }
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcPlay) {
      problems.push(`start_match from PLAY changed frame_count ${fcPlay} -> ${ex.fbh_get_frame_count(h)}`);
    }

    // Invalid args in KICKOFF too.
    const hashKo = normHash(ex.fbh_state_hash(h));
    const fcKo = ex.fbh_get_frame_count(h) >>> 0;
    if ((ex.fbh_start_match(h, 2, 0) >>> 0) !== 0) problems.push('start_match(2,0) in KICKOFF returned non-zero');
    if (normHash(ex.fbh_state_hash(h)) !== hashKo) problems.push('invalid start_match in KICKOFF changed state hash');
    if ((ex.fbh_get_phase(h) >>> 0) !== PHASE.KICKOFF) problems.push('invalid start_match in KICKOFF changed phase');
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcKo) problems.push('invalid start_match in KICKOFF changed frame_count');

    if (problems.length) {
      fail('start_match.contract', problems.join('; '));
    } else {
      pass(
        'start_match.contract',
        `invalid args (2,0),(0,3),(2,3),(0xffffffff,*) -> 0 with hash/phase/mode/difficulty/frame_count unchanged in TITLE/KICKOFF/PLAY; start_match(1,2) -> 2P/Brutal/KICKOFF, frame_count preserved (${fcBefore}); KICKOFF->PLAY in ${kickoffTicks} ticks (ABI KICKOFF_TICKS=75); start_match(0,0) from PLAY -> 1P/Practice/KICKOFF/0-0`,
      );
      if (kickoffTicks !== 75) {
        warn('start_match.kickoff_ticks', `KICKOFF->PLAY took ${kickoffTicks} ticks; docs/ABI.md KICKOFF_TICKS = 75`);
      }
    }
  } catch (e) {
    fail('start_match.contract', `trap/error: ${errText(e)}`);
  } finally {
    if (g) g.dispose();
  }
}

// ---------------------------------------------------------------------------
// fbh_set_difficulty: TITLE only, valid 0..2 returns 1, otherwise 0 unchanged
// ---------------------------------------------------------------------------

function runSetDifficultyContract(mod) {
  let g = null;
  try {
    g = createFreshGame(mod, (SEED_START ^ 0x1111) >>> 0, 'setdiff');
    const ex = g.exports;
    const h = g.handle;
    const problems = [];

    if ((ex.fbh_get_phase(h) >>> 0) !== PHASE.TITLE) problems.push(`expected TITLE(0) at start, got phase ${ex.fbh_get_phase(h)}`);
    if ((ex.fbh_get_phase(h) >>> 0) === PHASE.TITLE && (ex.fbh_get_difficulty(h) >>> 0) !== 1) {
      problems.push(`initial difficulty=${ex.fbh_get_difficulty(h)}, expected Normal(1)`);
    }

    // Valid values in TITLE apply immediately, return 1 and do not advance ticks.
    for (const d of [0, 2, 1]) {
      const fc = ex.fbh_get_frame_count(h) >>> 0;
      const r = ex.fbh_set_difficulty(h, d) >>> 0;
      if (r !== 1) problems.push(`TITLE set_difficulty(${d}) returned ${r}, expected 1`);
      const got = ex.fbh_get_difficulty(h) >>> 0;
      if (got !== d) problems.push(`TITLE set_difficulty(${d}) -> getter ${got}`);
      if ((ex.fbh_get_frame_count(h) >>> 0) !== fc) problems.push(`TITLE set_difficulty(${d}) advanced frame_count ${fc} -> ${ex.fbh_get_frame_count(h)}`);
    }

    // Invalid values in TITLE: return 0 and change nothing.
    const hashBeforeInvalid = normHash(ex.fbh_state_hash(h));
    const fcBeforeInvalid = ex.fbh_get_frame_count(h) >>> 0;
    for (const d of [3, 0xffffffff]) {
      const r = ex.fbh_set_difficulty(h, d >>> 0) >>> 0;
      if (r !== 0) problems.push(`TITLE set_difficulty(${d >>> 0}) returned ${r}, expected 0`);
    }
    if ((ex.fbh_get_difficulty(h) >>> 0) !== 1) problems.push(`rejected set_difficulty changed getter to ${ex.fbh_get_difficulty(h)}`);
    if (normHash(ex.fbh_state_hash(h)) !== hashBeforeInvalid) problems.push('rejected set_difficulty (>2) changed state hash');
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcBeforeInvalid) problems.push('rejected set_difficulty changed frame_count');

    // Outside TITLE (KICKOFF, then PLAY): valid value rejected with 0 and state unchanged.
    const sm = ex.fbh_start_match(h, 0, 2) >>> 0;
    if (sm !== 1) problems.push(`start_match(0,2) returned ${sm}, expected 1`);
    if ((ex.fbh_get_difficulty(h) >>> 0) !== 2) problems.push(`difficulty after start_match(0,2)=${ex.fbh_get_difficulty(h)}, expected 2`);
    const hashK = normHash(ex.fbh_state_hash(h));
    const fcK = ex.fbh_get_frame_count(h) >>> 0;
    const rk = ex.fbh_set_difficulty(h, 0) >>> 0;
    if (rk !== 0) problems.push(`KICKOFF set_difficulty(0) returned ${rk}, expected 0`);
    if ((ex.fbh_get_difficulty(h) >>> 0) !== 2) problems.push(`KICKOFF set_difficulty changed difficulty to ${ex.fbh_get_difficulty(h)}`);
    if (normHash(ex.fbh_state_hash(h)) !== hashK) problems.push('KICKOFF set_difficulty changed state hash');
    if ((ex.fbh_get_frame_count(h) >>> 0) !== fcK) problems.push('KICKOFF set_difficulty advanced frame_count');

    let phase = ex.fbh_get_phase(h) >>> 0;
    let t = 0;
    while (phase === PHASE.KICKOFF && t < 200) {
      ex.fbh_set_buttons(h, 0);
      g.refreshViews();
      ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
      g.refreshViews();
      t++;
      phase = ex.fbh_get_phase(h) >>> 0;
    }
    if (phase !== PHASE.PLAY) {
      problems.push(`did not reach PLAY after kickoff (phase=${phase})`);
    } else {
      const hashP = normHash(ex.fbh_state_hash(h));
      const fcP = ex.fbh_get_frame_count(h) >>> 0;
      const rp = ex.fbh_set_difficulty(h, 1) >>> 0;
      if (rp !== 0) problems.push(`PLAY set_difficulty(1) returned ${rp}, expected 0`);
      if ((ex.fbh_get_difficulty(h) >>> 0) !== 2) problems.push(`PLAY set_difficulty changed difficulty to ${ex.fbh_get_difficulty(h)}`);
      if (normHash(ex.fbh_state_hash(h)) !== hashP) problems.push('PLAY set_difficulty changed state hash');
      if ((ex.fbh_get_frame_count(h) >>> 0) !== fcP) problems.push('PLAY set_difficulty advanced frame_count');
    }

    if (problems.length) {
      fail('set_difficulty.contract', problems.join('; '));
    } else {
      pass(
        'set_difficulty.contract',
        'TITLE set_difficulty 0/2/1 -> 1 with getter matching, no tick advance; TITLE 3/0xffffffff -> 0 unchanged; KICKOFF/PLAY set_difficulty -> 0 with getter/hash/frame_count unchanged',
      );
    }
  } catch (e) {
    fail('set_difficulty.contract', `trap/error: ${errText(e)}`);
  } finally {
    if (g) g.dispose();
  }
}

// ---------------------------------------------------------------------------
// Goal reachability at 1P Practice (honest: GOAL_REACHED or NOT REACHED)
// ---------------------------------------------------------------------------

function runGoalReachability(mod) {
  const MAX_TICKS = 12000;
  let g = null;
  try {
    g = createFreshGame(mod, SEED_GOAL, 'goal');
    const ex = g.exports;
    const h = g.handle;
    const sm = ex.fbh_start_match(h, 0, 0) >>> 0;
    if (sm !== 1) {
      fail('scripted_goal', `fbh_start_match(handle, 0, 0) returned ${sm}, expected 1`);
      summary.goal = 'SKIP';
      return;
    }

    // Skip kickoff.
    let tick = 0;
    let phase = ex.fbh_get_phase(h) >>> 0;
    let kickoffTicks = 0;
    while (phase === PHASE.KICKOFF && kickoffTicks < 200) {
      ex.fbh_set_buttons(h, 0);
      g.refreshViews();
      ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
      g.refreshViews();
      kickoffTicks++;
      tick++;
      phase = ex.fbh_get_phase(h) >>> 0;
    }
    if (phase !== PHASE.PLAY) {
      fail(
        'scripted_goal',
        `start_match(0,0) did not reach PLAY within 200 kickoff ticks (phase=${phase} ${PHASE_NAMES[phase] ?? '?'})`,
      );
      summary.goal = 'FAIL';
      return;
    }

    let prev0 = ex.fbh_get_score(h, 0) >>> 0;
    let prev1 = ex.fbh_get_score(h, 1) >>> 0;
    let goalTick = -1;
    let goalPhase = -1;
    let goalScore = null;
    let scoreAtDetection = [prev0, prev1];
    const scoreViolations = [];
    const scoreJumpViolations = [];
    const phasesSeen = new Set();
    let halfTicks = 0;
    let resultTicks = 0;
    let postGoal = 0;
    let rematches = 0;
    let trap = null;
    const attackStartTick = tick;
    let attackDir = BTN.RIGHT; // first half: Vampire FC attacks right

    try {
      while (tick < MAX_TICKS) {
        phase = ex.fbh_get_phase(h) >>> 0;
        phasesSeen.add(phase);
        // Sides swap for the second half (and stay swapped for the golden goal).
        if (phase === PHASE.HALF_TIME) attackDir = BTN.LEFT;

        let mask;
        if (goalTick >= 0) {
          if (postGoal >= 120) break;
          mask = 0;
          postGoal++;
        } else {
          const rel = tick - attackStartTick;
          mask = attackMask(rel, attackDir);
          if (phase === PHASE.HALF_TIME) {
            halfTicks++;
            // Confirm edge after HALF_TIME_SKIP_AFTER (30) ticks skips the breather.
            if (halfTicks > 40 && halfTicks % 2 === 0) mask |= BTN.START;
          } else {
            halfTicks = 0;
          }
          if (phase === PHASE.RESULT) {
            resultTicks++;
            if (resultTicks % 2 === 1) mask |= BTN.START; // rematch, same mode/difficulty
          } else {
            resultTicks = 0;
          }
        }

        const wasResult = phase === PHASE.RESULT;
        ex.fbh_set_buttons(h, mask >>> 0);
        g.refreshViews();
        ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
        g.refreshViews();
        tick++;

        const s0 = ex.fbh_get_score(h, 0) >>> 0;
        const s1 = ex.fbh_get_score(h, 1) >>> 0;
        if (s0 < prev0 || s1 < prev1) {
          // A rematch confirmed on RESULT legitimately clears scores to 0-0 and enters KICKOFF.
          const rematchReset =
            wasResult &&
            s0 === 0 &&
            s1 === 0 &&
            (ex.fbh_get_phase(h) >>> 0) === PHASE.KICKOFF;
          if (rematchReset) {
            rematches++;
            attackDir = BTN.RIGHT; // rematch starts again in the first half
          } else {
            if (s0 < prev0) scoreViolations.push(`tick ${tick}: team0 ${prev0} -> ${s0}`);
            if (s1 < prev1) scoreViolations.push(`tick ${tick}: team1 ${prev1} -> ${s1}`);
          }
        }
        if (s0 > prev0) {
          const delta = s0 - prev0;
          if (delta > 1) scoreJumpViolations.push(`tick ${tick}: team0 score jumped ${prev0} -> ${s0}`);
          if (goalTick < 0) {
            goalTick = tick;
            goalPhase = ex.fbh_get_phase(h) >>> 0;
            goalScore = [s0, s1];
            scoreAtDetection = [prev0, prev1];
          }
        }
        if (s1 > prev1 && s1 - prev1 > 1) {
          scoreJumpViolations.push(`tick ${tick}: team1 score jumped ${prev1} -> ${s1}`);
        }
        prev0 = s0;
        prev1 = s1;
      }
    } catch (e) {
      trap = { tick, error: errText(e) };
    }

    if (trap) {
      fail('scripted_goal', `wasm trap at tick ${trap.tick}: ${trap.error}`);
      summary.goal = 'FAIL';
      return;
    }

    const final0 = ex.fbh_get_score(h, 0) >>> 0;
    const final1 = ex.fbh_get_score(h, 1) >>> 0;

    if (scoreViolations.length) {
      fail('scripted_goal.score_monotonic', scoreViolations.slice(0, 5).join('; '));
    } else {
      pass(
        'scripted_goal.score_monotonic',
        `score never decreased over ${tick} ticks within a match${rematches ? ` (${rematches} legitimate rematch reset${rematches === 1 ? '' : 's'} to 0-0)` : ''}; final ${final0}-${final1}`,
      );
    }
    if (scoreJumpViolations.length) {
      fail('scripted_goal.score_step', scoreJumpViolations.slice(0, 5).join('; '));
    } else {
      pass('scripted_goal.score_step', 'every score increase was by exactly 1 (one goal = one point)');
    }

    const phaseNames = [...phasesSeen].map((p) => PHASE_NAMES[p] ?? String(p)).join(',');
    const coreTests = detectCoreScoringTests();

    if (goalTick >= 0) {
      const retained = final0 >= (goalScore ? goalScore[0] : 1);
      pass(
        'scripted_goal',
        `GOAL_REACHED at tick ${goalTick} (score ${scoreAtDetection[0]}-${scoreAtDetection[1]} -> ${goalScore[0]}-${goalScore[1]}, phase at detection=${PHASE_NAMES[goalPhase] ?? goalPhase}, rematches=${rematches}); score retained after +${postGoal} ticks=${retained}; final ${final0}-${final1}; phases seen: ${phaseNames}; core scoring tests detected=${coreTests.found ? coreTests.names.join(' | ') : 'none'}`,
      );
      summary.goal = 'REACHED';
      summary.coreScoringTests = coreTests.total;
    } else {
      const msg =
        `scripted goal: NOT REACHED after ${tick} ticks at 1P Practice (score ${final0}-${final1}); ` +
        `kickoff skipped in ${kickoffTicks} ticks; rematches=${rematches}; phases seen: ${phaseNames}. ` +
        `Tune attackMask() in scripts/smoke.mjs against the real core.`;
      warn('scripted_goal', msg);
      if (process.env.FBH_REQUIRE_GOAL === '1') {
        fail('scripted_goal.strict', `${msg} [FBH_REQUIRE_GOAL=1]`);
        summary.goal = 'NOT_REACHED_STRICT';
      } else if (!coreTests.found) {
        fail(
          'scripted_goal.core_coverage',
          `no Blood test covering scoring was detected in game/**/*.blood; scripted goal NOT REACHED cannot exit 0 without core scoring tests (add tests or set FBH_REQUIRE_GOAL=0 to treat as warning)`,
        );
        summary.goal = 'NOT_REACHED_NO_COVERAGE';
      } else {
        summary.goal = 'NOT_REACHED_WARN';
      }
      summary.coreScoringTests = coreTests.total;
    }
  } catch (e) {
    fail('scripted_goal', `error: ${errText(e)}`);
    summary.goal = 'FAIL';
  } finally {
    if (g) g.dispose();
  }
}

// Detect Blood `test "..." { ... assert ... }` blocks that mention scoring/goals.
function detectCoreScoringTests() {
  const dir = path.join(ROOT, 'game');
  const files = [];
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) {
        if (ent.name !== '.blood' && ent.name !== 'node_modules') walk(p);
      } else if (ent.name.endsWith('.blood')) {
        files.push(p);
      }
    }
  };
  walk(dir);
  const names = [];
  for (const file of files) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const matches = [...text.matchAll(/\btest\s+"([^"]+)"/g)];
    for (let idx = 0; idx < matches.length; idx++) {
      const m = matches[idx];
      const start = m.index;
      const end = idx + 1 < matches.length ? matches[idx + 1].index : Math.min(text.length, start + 30000);
      const block = text.slice(start, end);
      const title = m[1];
      const hasAssert = /\bassert\b/.test(block);
      const gate = /goal|score/i.test(title) || (/\bgoal/i.test(block) && /\bscore/i.test(block));
      if (hasAssert && gate) names.push(`${path.relative(ROOT, file)}: ${title}`);
    }
  }
  return { found: names.length > 0, names: names.slice(0, 8), total: names.length };
}

// ---------------------------------------------------------------------------
// Mute contract: mute never changes state hash; muted audio is zero samples
// with unchanged 546/547 frame counts; unmute restores non-silence.
// ---------------------------------------------------------------------------

function stepGame(g, mask) {
  const ex = g.exports;
  ex.fbh_set_buttons(g.handle, mask >>> 0);
  g.refreshViews();
  const n = ex.fbh_step(g.handle, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
  g.refreshViews();
  return n;
}

function runMuteTest(mod) {
  let gM = null;
  let gU = null;
  let gE = null;
  let gN = null;
  try {
    // --- Part 1: fbh_set_muted(1) twin vs unmuted twin, 60 identical ticks + unmute ---
    gM = createFreshGame(mod, SEED_MUTE, 'muteM');
    gU = createFreshGame(mod, SEED_MUTE, 'muteU');
    const exM = gM.exports;
    const exU = gU.exports;
    const hM = gM.handle;
    const hU = gU.handle;
    const problems = [];

    const initialHashM = normHash(exM.fbh_state_hash(hM));
    const initialHashU = normHash(exU.fbh_state_hash(hU));
    const rM = exM.fbh_set_muted(hM, 1) >>> 0;
    const rU = exU.fbh_set_muted(hU, 0) >>> 0;
    if (rM !== 1) problems.push(`set_muted(1) returned ${rM}, expected 1`);
    if (rU !== 0) problems.push(`set_muted(0) returned ${rU}, expected 0`);
    if ((exM.fbh_set_muted(hM, 1) >>> 0) !== 1) problems.push('set_muted(1) is not idempotent (second call != 1)');
    if ((exM.fbh_get_flags(hM) & 1) !== 1) problems.push('muted twin flags bit0 not set after set_muted(1)');
    if ((exU.fbh_get_flags(hU) & 1) !== 0) problems.push('unmuted twin flags bit0 set after set_muted(0)');

    const framesM = [];
    const framesU = [];
    let mutedAllZero = true;
    let mutedPeak = 0;
    let unmutedNonzeroSteps = 0;
    let unmutedPeak = 0;
    let hashMismatch = null;
    let framesMismatch = null;
    let frameCountMismatch = null;
    let finalHashM = null;

    const add = (arr, msg) => {
      if (arr.length < 6) arr.push(msg);
    };
    const countProblems = [];
    const silentProblems = [];

    for (let i = 0; i < 60; i++) {
      const mask = scriptMask(i); // never includes MUTE
      let nM;
      let nU;
      try {
        nM = stepGame(gM, mask);
        nU = stepGame(gU, mask);
      } catch (e) {
        problems.push(`tick ${i}: trap ${errText(e)}`);
        break;
      }
      framesM.push(nM);
      framesU.push(nU);
      if (nM !== nU && !framesMismatch) framesMismatch = `tick ${i}: muted=${nM} unmuted=${nU}`;
      if (!(nM >= 1 && nM <= AUDIO_MAX_FRAMES) || (nM !== 546 && nM !== 547)) {
        add(countProblems, `muted tick ${i}: ${nM}`);
      }
      if (!(nU >= 1 && nU <= AUDIO_MAX_FRAMES) || (nU !== 546 && nU !== 547)) {
        add(countProblems, `unmuted tick ${i}: ${nU}`);
      }
      if (nM >= 1 && nM <= AUDIO_MAX_FRAMES) {
        const as = audioStats(gM.audio, nM);
        if (!as.allZero) {
          mutedAllZero = false;
          add(silentProblems, `tick ${i}: peak ${as.peak}`);
        }
        if (as.peak > mutedPeak) mutedPeak = as.peak;
      }
      if (nU >= 1 && nU <= AUDIO_MAX_FRAMES) {
        const as = audioStats(gU.audio, nU);
        if (as.nonzero > 0) unmutedNonzeroSteps++;
        if (as.peak > unmutedPeak) unmutedPeak = as.peak;
      }
      const hMi = normHash(exM.fbh_state_hash(hM));
      const hUi = normHash(exU.fbh_state_hash(hU));
      finalHashM = hMi;
      if (hMi !== hUi && !hashMismatch) hashMismatch = `tick ${i}: muted=${hex64(hMi)} unmuted=${hex64(hUi)}`;
      const fcM = exM.fbh_get_frame_count(hM) >>> 0;
      const fcU = exU.fbh_get_frame_count(hU) >>> 0;
      if (fcM !== fcU && !frameCountMismatch) frameCountMismatch = `tick ${i}: muted=${fcM} unmuted=${fcU}`;
    }

    if (initialHashM !== initialHashU) problems.push(`set_muted changed state hash before stepping (${hex64(initialHashM)} vs ${hex64(initialHashU)})`);
    if (hashMismatch) problems.push(`mute changed state hash: ${hashMismatch}`);
    if (framesMismatch) problems.push(`muted/unmuted audio frame counts differ: ${framesMismatch}`);
    if (frameCountMismatch) problems.push(`muted/unmuted fbh_get_frame_count differ: ${frameCountMismatch}`);
    if (countProblems.length) problems.push(`audio frame counts not 546/547: ${countProblems.join('; ')}`);
    if (!mutedAllZero) problems.push(`muted ticks produced nonzero audio: ${silentProblems.join('; ')}`);
    const sumM = framesM.reduce((a, b) => a + b, 0);
    const sumU = framesU.reduce((a, b) => a + b, 0);
    if (sumM !== 32768) problems.push(`60 muted ticks summed ${sumM} audio frames, expected 32768`);
    if (sumU !== 32768) problems.push(`60 unmuted ticks summed ${sumU} audio frames, expected 32768`);

    // Unmute the muted twin and keep stepping both with identical inputs.
    const rUn = exM.fbh_set_muted(hM, 0) >>> 0;
    if (rUn !== 0) problems.push(`set_muted(0) on muted twin returned ${rUn}, expected 0`);
    if ((exM.fbh_get_flags(hM) & 1) !== 0) problems.push('mute flag still set after set_muted(0)');
    let unmutedAfterNonzero = false;
    let postHashMismatch = null;
    const postCountProblems = [];
    for (let i = 60; i < 90; i++) {
      const mask = scriptMask(i);
      const nM = stepGame(gM, mask);
      const nU = stepGame(gU, mask);
      if (nM !== nU) add(postCountProblems, `tick ${i}: frame counts ${nM} vs ${nU}`);
      if (!(nM >= 1 && nM <= AUDIO_MAX_FRAMES) || (nM !== 546 && nM !== 547)) add(postCountProblems, `tick ${i}: ${nM}`);
      if (nM >= 1 && nM <= AUDIO_MAX_FRAMES && audioStats(gM.audio, nM).nonzero > 0) unmutedAfterNonzero = true;
      const hMi = normHash(exM.fbh_state_hash(hM));
      const hUi = normHash(exU.fbh_state_hash(hU));
      finalHashM = hMi;
      if (hMi !== hUi && !postHashMismatch) postHashMismatch = `tick ${i}: muted=${hex64(hMi)} unmuted=${hex64(hUi)}`;
    }
    if (postHashMismatch) problems.push(`unmute changed state hash: ${postHashMismatch}`);
    if (postCountProblems.length) problems.push(`post-unmute frame count issue: ${postCountProblems.join('; ')}`);
    if (unmutedNonzeroSteps > 0 && !unmutedAfterNonzero) {
      problems.push('audio stayed silent for 30 ticks after set_muted(0) (unmuted twin baseline was nonzero)');
    }
    if (unmutedNonzeroSteps === 0) {
      warn('mute.baseline', 'twin unmuted audio was silent for 60 ticks; unmuted-nonzero return after unmute was not asserted');
    }

    if (problems.length) {
      fail('mute.set_muted_twin', problems.join('; '));
    } else {
      pass(
        'mute.set_muted_twin',
        `60 muted ticks: frames 546/547 sum ${sumM}, all samples zero (flags bit0=1); state hash equal to unmuted twin every tick (${hex64(finalHashM)}); unmuted 60-tick sum ${sumU}, nonzero steps ${unmutedNonzeroSteps} (peak ${unmutedPeak}); after unmute audio nonzero=${unmutedAfterNonzero}`,
      );
    }

    // --- Part 2: MUTE input-bit edge toggles mute in TITLE, hash matches twin without MUTE ---
    gE = createFreshGame(mod, (SEED_MUTE + 1) >>> 0, 'muteEdge');
    gN = createFreshGame(mod, (SEED_MUTE + 1) >>> 0, 'muteNoEdge');
    const exE = gE.exports;
    const exN = gN.exports;
    const hE = gE.handle;
    const hN = gN.handle;
    const edgeProblems = [];
    const seq = [BTN.MUTE, 0, 0, BTN.MUTE, 0, 0]; // press, release, idle, press, release, idle
    const expectMuted = [1, 1, 1, 0, 0, 0];
    const mutedTicks = [];
    let unstableEdge = false;
    let edgePeak = 0;
    for (let i = 0; i < seq.length; i++) {
      let nE;
      let nN;
      try {
        nE = stepGame(gE, seq[i]);
        nN = stepGame(gN, 0);
      } catch (e) {
        edgeProblems.push(`tick ${i}: trap ${errText(e)}`);
        break;
      }
      if (nE !== nN) edgeProblems.push(`tick ${i}: audio frame counts ${nE} vs ${nN}`);
      if (!(nE >= 1 && nE <= AUDIO_MAX_FRAMES) || (nE !== 546 && nE !== 547)) {
        edgeProblems.push(`tick ${i}: audioFrames=${nE}`);
      }
      const flE = exE.fbh_get_flags(hE) >>> 0;
      const flN = exN.fbh_get_flags(hN) >>> 0;
      if (((flE & 1) ? 1 : 0) !== expectMuted[i]) {
        edgeProblems.push(`tick ${i}: edge mute flag=${flE & 1}, expected ${expectMuted[i]}`);
      }
      if ((flN & 1) !== 0) edgeProblems.push(`tick ${i}: no-mute twin flag bit0 set`);
      const hEi = normHash(exE.fbh_state_hash(hE));
      const hNi = normHash(exN.fbh_state_hash(hN));
      if (hEi !== hNi) {
        edgeProblems.push(`tick ${i}: MUTE edge changed state hash ${hex64(hEi)} vs ${hex64(hNi)}`);
      }
      if ((exE.fbh_get_frame_count(hE) >>> 0) !== (exN.fbh_get_frame_count(hN) >>> 0)) {
        edgeProblems.push(`tick ${i}: frame_count differs from no-mute twin`);
      }
      if (nE >= 1 && nE <= AUDIO_MAX_FRAMES) {
        const as = audioStats(gE.audio, nE);
        if (expectMuted[i] === 1) {
          mutedTicks.push(nE);
          if (!as.allZero) edgeProblems.push(`tick ${i}: muted edge audio nonzero (peak ${as.peak})`);
        } else if (as.nonzero > 0) {
          unstableEdge = true;
          if (as.peak > edgePeak) edgePeak = as.peak;
        }
      }
    }
    if ((exE.fbh_get_flags(hE) & 1) !== 0) edgeProblems.push('mute flag still set at end of MUTE-edge test');
    if (edgeProblems.length) {
      fail('mute.edge_hash_invariant', edgeProblems.join('; '));
    } else {
      pass(
        'mute.edge_hash_invariant',
        `MUTE bit edge in TITLE toggled flags bit0 1->0 over ${seq.length} ticks; state hash equal to no-mute twin every tick (${hex64(normHash(exE.fbh_state_hash(hE)))}); muted ticks [${mutedTicks.join(',')}] all-zero samples; unmuted edge nonzero=${unstableEdge} (peak ${edgePeak})`,
      );
    }
  } catch (e) {
    fail('mute.contract', `trap/error: ${errText(e)}`);
  } finally {
    for (const g of [gM, gU, gE, gN]) {
      if (g) g.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// Reduced motion: changes only the picture. Same state hash and audio as a twin
// without it, and a title screen that holds still.
// ---------------------------------------------------------------------------

function runReducedMotionTest(mod) {
  const TITLE_TICKS = 120;
  const PLAY_TICKS = 600;
  let gR = null;
  let gN = null;
  try {
    gR = createFreshGame(mod, SEED_MOTION, 'motionReduced');
    gN = createFreshGame(mod, SEED_MOTION, 'motionNormal');
    const flags = (g) => g.exports.fbh_get_flags(g.handle) >>> 0;
    const hash = (g) => normHash(g.exports.fbh_state_hash(g.handle));
    const picture = (g) => Buffer.from(g.frame.buffer, g.frame.byteOffset, g.frame.byteLength);
    const problems = [];
    if ((gR.exports.fbh_set_reduced_motion(gR.handle, 1) >>> 0) !== 1) problems.push('set_reduced_motion(1) did not return 1');
    if ((gN.exports.fbh_set_reduced_motion(gN.handle, 0) >>> 0) !== 0) problems.push('set_reduced_motion(0) did not return 0');
    if (flags(gR) !== 32 || flags(gN) !== 0) problems.push(`flags ${flags(gR)}/${flags(gN)}, expected 32/0`);

    const titles = { reduced: new Set(), normal: new Set() };
    let differing = 0;
    for (let i = 0; i < TITLE_TICKS + PLAY_TICKS && !problems.length; i++) {
      const mask = i < TITLE_TICKS ? 0 : scriptMask(i - TITLE_TICKS);
      const nR = stepGame(gR, mask);
      const nN = stepGame(gN, mask);
      if (hash(gR) !== hash(gN)) problems.push(`tick ${i}: state hash differs`);
      if (nR !== nN || gR.audio.subarray(0, nR * 2).some((v, k) => v !== gN.audio[k])) problems.push(`tick ${i}: audio differs`);
      if (i < TITLE_TICKS) {
        titles.reduced.add(picture(gR).toString('latin1'));
        titles.normal.add(picture(gN).toString('latin1'));
      } else if (!picture(gR).equals(picture(gN))) differing++;
    }
    if (!problems.length) {
      if (titles.reduced.size !== 1) problems.push(`reduced title drew ${titles.reduced.size} different frames, expected 1`);
      if (titles.normal.size < 10) problems.push(`normal title drew only ${titles.normal.size} different frames`);
      if (differing === 0) problems.push('the picture never differed in play');
    }
    if (problems.length) {
      fail('motion.reduced_twin', problems.join('; '));
    } else {
      pass(
        'motion.reduced_twin',
        `${TITLE_TICKS} title + ${PLAY_TICKS} scripted ticks: state hash and audio equal to a normal twin every tick; title drew 1 frame (normal: ${titles.normal.size}); picture differed on ${differing} play ticks`,
      );
    }
  } catch (e) {
    fail('motion.reduced_twin', `trap/error: ${errText(e)}`);
  } finally {
    for (const g of [gR, gN]) {
      if (g) g.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// Controls: only the texts on the menu screens depend on what the players have in hand
// ---------------------------------------------------------------------------

function runControlsTest(mod) {
  const games = [];
  try {
    const problems = [];
    const sets = [[0, 0, 0], [1, 0, 1], [2, 2, 1]];
    for (const [i, controls] of sets.entries()) {
      const g = createFreshGame(mod, SEED_MOTION, `controls${i}`);
      games.push(g);
      if ((g.exports.fbh_set_controls(g.handle, ...controls) >>> 0) !== 1) problems.push(`set_controls(${controls}) did not return 1`);
      if ((g.exports.fbh_set_controls(g.handle, 0, 3, 0) >>> 0) !== 0) problems.push('set_controls(0, 3, 0) did not return 0');
    }
    const [keys, ...others] = games;
    const hash = (g) => normHash(g.exports.fbh_state_hash(g.handle));
    const picture = (g) => Buffer.from(g.frame.buffer, g.frame.byteOffset, g.frame.byteLength);
    const seen = new Set();
    // The title, a match, and a pause in it.
    for (let i = 0; i < 800 && !problems.length; i++) {
      const mask = i < 20 ? 0 : i === 700 ? BTN.PAUSE : i > 700 ? 0 : scriptMask(i - 20);
      const frames = games.map((g) => stepGame(g, mask));
      const phase = keys.exports.fbh_get_phase(keys.handle) >>> 0;
      seen.add(phase);
      const menu = [PHASE.TITLE, PHASE.HALF_TIME, PHASE.RESULT, PHASE.PAUSED].includes(phase);
      others.forEach((g, k) => {
        const label = `tick ${i} (${PHASE_NAMES[phase]}), controls ${sets[k + 1]}`;
        if (hash(g) !== hash(keys)) problems.push(`${label}: state hash differs`);
        const n = frames[k + 1];
        if (n !== frames[0] || g.audio.subarray(0, n * 2).some((v, j) => v !== keys.audio[j])) problems.push(`${label}: audio differs`);
        if (picture(g).equals(picture(keys)) === menu) problems.push(`${label}: the picture is ${menu ? 'the same' : 'different'}`);
      });
    }
    for (const phase of [PHASE.TITLE, PHASE.PLAY, PHASE.PAUSED]) if (!seen.has(phase)) problems.push(`never reached ${PHASE_NAMES[phase]}`);
    if (problems.length) fail('controls.twin', problems.slice(0, 5).join('; '));
    else pass('controls.twin', 'keyboard, gamepad and touch: title and pause screen differ, 680 ticks of play do not; state hash and audio equal every tick');
  } catch (e) {
    fail('controls.twin', `trap/error: ${errText(e)}`);
  } finally {
    for (const g of games) g.dispose();
  }
}

// ---------------------------------------------------------------------------
// Performance benchmark (report-only timing; no flaky hard threshold)
// ---------------------------------------------------------------------------

function runPerformance(mod) {
  const WARMUP = 180;
  const TIMED = 900;
  let g = null;
  try {
    const t0 = performance.now();
    g = createFreshGame(mod, SEED_PERF, 'perf');
    // ^ includes instantiation, blood_alloc, create, reset
    const initMs = performance.now() - t0;
    summary.initTotalMs = initMs;
    const ex = g.exports;
    const h = g.handle;

    if (typeof ex.fbh_start_match === 'function') {
      ex.fbh_start_match(h, 0, 1);
      const maxKickoff = 200;
      let k = 0;
      for (; k < maxKickoff; k++) {
        if (typeof ex.fbh_get_phase === 'function' && (ex.fbh_get_phase(h) >>> 0) === PHASE.PLAY) break;
        ex.fbh_set_buttons(h, 0);
        ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
      }
      g.refreshViews();
    }

    // Warmup (not measured).
    for (let i = 0; i < WARMUP; i++) {
      ex.fbh_set_buttons(h, attackMask(i));
      ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES);
    }
    g.refreshViews();

    const durations = new Float64Array(TIMED);
    const memBefore = g.memory.buffer.byteLength;
    let audioProblems = 0;
    let trap = null;
    try {
      for (let i = 0; i < TIMED; i++) {
        const mask = attackMask(WARMUP + i);
        const a = performance.now();
        ex.fbh_set_buttons(h, mask >>> 0);
        const n = ex.fbh_step(h, g.framePtr, FRAME_WORDS, g.audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
        const b = performance.now();
        durations[i] = b - a;
        if (!(n >= 1 && n <= AUDIO_MAX_FRAMES)) audioProblems++;
      }
    } catch (e) {
      trap = errText(e);
    }
    g.refreshViews();

    if (trap) {
      fail('perf.step', `trap during timed loop: ${trap}`);
      return;
    }

    const sorted = Array.from(durations).sort((a, b) => a - b);
    let sum = 0;
    for (const d of sorted) sum += d;
    const min = sorted[0];
    const avg = sum / TIMED;
    const p50 = sorted[Math.floor(TIMED * 0.5)];
    const p95 = sorted[Math.min(TIMED - 1, Math.ceil(TIMED * 0.95) - 1)];
    const max = sorted[TIMED - 1];
    const fps = 1000 / avg;

    summary.perf = {
      warmup: WARMUP,
      ticks: TIMED,
      min,
      avg,
      p50,
      p95,
      max,
      fps,
      initMs,
      audioProblems,
      bufferChangesDuringStep: g.bufferChangesDuringStep,
      memBefore,
      memAfter: g.memory.buffer.byteLength,
    };

    if (audioProblems > 0) {
      fail('perf.audio', `${audioProblems}/${TIMED} timed steps returned audio frames outside 1..1024`);
    }
    pass(
      'perf.step',
      `${TIMED} ticks after ${WARMUP} warmup: min=${min.toFixed(4)} ms, avg=${avg.toFixed(4)} ms (${fps.toFixed(0)} fps), p50=${p50.toFixed(4)} ms, p95=${p95.toFixed(4)} ms, max=${max.toFixed(4)} ms; init=${initMs.toFixed(3)} ms (report-only timing)`,
    );
    if (avg >= 16.667) {
      warn(
        'perf.budget',
        `avg step ${avg.toFixed(4)} ms exceeds 16.667 ms 60 Hz budget (report-only, not a failure; min=${min.toFixed(4)}, p95=${p95.toFixed(4)}, max=${max.toFixed(4)})`,
      );
    }
    if (g.memory.buffer.byteLength !== memBefore || g.bufferChangesDuringStep > 0) {
      warn(
        'perf.memory_growth',
        `wasm memory changed during timed fbh_step: ${memBefore} -> ${g.memory.buffer.byteLength} bytes (${g.bufferChangesDuringStep} buffer change(s), report-only)`,
      );
    }
  } catch (e) {
    fail('perf.step', `error: ${errText(e)}`);
  } finally {
    if (g) g.dispose();
  }
}

function printSummary() {
  console.log('\n=== ABI smoke summary ===');
  const failures = results.filter((r) => r.status === 'FAIL');
  const warnings = results.filter((r) => r.status === 'WARN');
  console.log(
    `Checks: ${passCount} passed, ${failCount} failed, ${warnCount} warnings, ${skipCount} skipped ` +
      `(exports present: ${summary.abiComplete ? 'complete' : 'INCOMPLETE'}, wasm exports total: ${summary.exportsCount})`,
  );
  if (failures.length) {
    console.log('Failures:');
    for (const f of failures) console.log(`  - ${f.name}: ${f.detail}`);
  }
  if (warnings.length) {
    console.log('Warnings:');
    for (const w of warnings) console.log(`  - ${w.name}: ${w.detail}`);
  }

  const fmt = (v, digits = 4) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : 'n/a');

  console.log('\nMeasurements:');
  console.log(`  wasm artifact        : ${WASM_PATH}`);
  console.log(`  wasm raw bytes       : ${summary.bytes}`);
  console.log(`  wasm gzip-9 bytes    : ${summary.gzip9}`);
  console.log(`  compile (Module)     : ${fmt(summary.compileMs, 3)} ms`);
  console.log(`  instantiate (Instance): ${fmt(summary.instantiateMs, 3)} ms`);
  console.log(`  init (inst+alloc+reset): ${fmt(summary.initTotalMs, 3)} ms`);
  if (summary.scripted) {
    const s = summary.scripted;
    console.log(
      `  scripted ticks       : ${s.ticks}/600, trap=${s.trap ? 'YES' : 'no'}, audio frames ${Number.isFinite(s.audioMin) ? s.audioMin : '?'}..${Number.isFinite(s.audioMax) ? s.audioMax : '?'} (546×${s.count546}, 547×${s.count547}), 60-tick windows checked ${s.windowsChecked}, nonzero-audio steps ${s.audioNonzeroSteps}`,
    );
    console.log(
      `  frame distinct colours: ${Number.isFinite(s.minDistinct) ? s.minDistinct : '?'}..${s.maxDistinct}, alpha-bad frames ${s.alphaBadFrames}, final frame hash 0x${s.frameHashFinal !== null ? s.frameHashFinal.toString(16) : '?'}`,
    );
    console.log(
      `  memory during 600    : ${s.memBeforeSteps} -> ${s.memAfterSteps} bytes (buffer changes during step: ${s.bufferChangesDuringStep})`,
    );
    console.log(
      `  scripted score       : ${s.finalScore[0]}-${s.finalScore[1]}, phases seen: ${[...s.phasesSeen].map((p) => PHASE_NAMES[p] ?? p).join(',') || 'none'}`,
    );
  }
  if (summary.perf) {
    const p = summary.perf;
    console.log(
      `  step time (ms)       : min=${fmt(p.min)} avg=${fmt(p.avg)} p50=${fmt(p.p50)} p95=${fmt(p.p95)} max=${fmt(p.max)} over ${p.ticks} ticks (${fmt(p.fps, 0)} fps; report-only)`,
    );
  }
  console.log(`  scripted goal        : ${summary.goal}${summary.coreScoringTests !== null ? ` (core scoring tests detected: ${summary.coreScoringTests})` : ''}`);
  console.log(`  determinism          : ${summary.determinism ? (summary.determinism.ok ? 'IDENTICAL (' + summary.determinism.hash + ')' : 'FAILED') : 'SKIP'}`);

  const p = summary.perf;
  const s = summary.scripted;
  const kv = [
    'FBH_SMOKE',
    `abi_version=${summary.abiVersion === null ? 'n/a' : summary.abiVersion}`,
    `exports_complete=${summary.abiComplete ? 1 : 0}`,
    `imports=${summary.imports}`,
    `wasm_raw_bytes=${summary.bytes}`,
    `wasm_gzip9_bytes=${summary.gzip9}`,
    `exports=${summary.exportsCount}`,
    `scripted_ticks=${s ? s.ticks : 0}`,
    `audio_frames=${s && Number.isFinite(s.audioMin) ? s.audioMin + '..' + s.audioMax : 'n/a'}`,
    `audio_546=${s ? s.count546 : 0}`,
    `audio_547=${s ? s.count547 : 0}`,
    `audio_windows60_checked=${s ? s.windowsChecked : 0}`,
    `audio_nonzero_steps=${s ? s.audioNonzeroSteps : 0}`,
    `distinct_colors_min=${s && Number.isFinite(s.minDistinct) ? s.minDistinct : 'n/a'}`,
    `memory_stable_600=${s && s.memBeforeSteps === s.memAfterSteps && s.bufferChangesDuringStep === 0 ? 1 : 0}`,
    `determinism=${summary.determinism ? (summary.determinism.ok ? 'PASS' : 'FAIL') : 'SKIP'}`,
    `scripted_goal=${summary.goal}`,
    `core_scoring_tests=${summary.coreScoringTests === null ? 'n/a' : summary.coreScoringTests}`,
    `compile_ms=${fmt(summary.compileMs, 3)}`,
    `instantiate_ms=${fmt(summary.instantiateMs, 3)}`,
    `init_ms=${fmt(summary.initTotalMs, 3)}`,
    `step_min_ms=${p ? fmt(p.min) : 'n/a'}`,
    `step_avg_ms=${p ? fmt(p.avg) : 'n/a'}`,
    `step_p50_ms=${p ? fmt(p.p50) : 'n/a'}`,
    `step_p95_ms=${p ? fmt(p.p95) : 'n/a'}`,
    `step_max_ms=${p ? fmt(p.max) : 'n/a'}`,
    `step_fps=${p ? fmt(p.fps, 0) : 'n/a'}`,
    `pass=${passCount}`,
    `fail=${failCount}`,
    `warn=${warnCount}`,
    `skip=${skipCount}`,
  ];
  console.log('\n' + kv.join(' '));

  console.log(failCount === 0 ? '\nSMOKE RESULT: PASS' : `\nSMOKE RESULT: FAIL (${failCount} failing check${failCount === 1 ? '' : 's'})`);
  process.exitCode = failCount === 0 ? 0 : 1;
}

try {
  await main();
} catch (e) {
  fail('smoke.uncaught', errText(e));
  console.error(e);
}
printSummary();
