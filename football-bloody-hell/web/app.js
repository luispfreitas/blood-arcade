/* Football: Bloody Hell! — thin vanilla ES-module shell for the Blood wasm core.
 *
 * The core (./football-bloody-hell.wasm) owns the whole game: simulation, rendering into a
 * 512x288 RGBA8888 framebuffer, audio synthesis (32768 Hz stereo i16) and UI screens.
 * This shell only does plumbing:
 *   - fetch + validate + instantiate the zero-import wasm core (ABI v1)
 *   - allocate the frame + audio scratch buffers once via blood_alloc
 *   - fixed 60 Hz timestep on requestAnimationFrame with a clamped accumulator
 *   - blit the u32 framebuffer through a single ImageData
 *   - keyboard + touch input -> ABI button mask (sent every tick, even when 0)
 *   - audio transport: AudioWorklet "fbh-audio" with a ScriptProcessor fallback
 *   - persistence (lf_arcade_football_bloody_hell_*), win-streak badge, debug hook window.__fbh
 *
 * Streaks / wins count 1P RESULT transitions for the human Vampire FC (team 0, vs CPU): a win
 * extends win_streak/best_streak/wins; a loss or draw resets win_streak. Every RESULT screen
 * increments matches once (local 2P friendlies only count as matches played, never streaks).
 * Mute + difficulty are persisted and restored through fbh_set_muted / fbh_set_difficulty.
 */

const FRAME_W = 512;
const FRAME_H = 288;
const FRAME_WORDS = FRAME_W * FRAME_H; // 147456 pixels
const FRAME_BYTES = FRAME_WORDS * 4; // 589824 bytes
const AUDIO_RATE = 32768;
const AUDIO_MAX_FRAMES = 1024; // stereo frames per fbh_step call
const AUDIO_MAX_SAMPLES = AUDIO_MAX_FRAMES * 2; // 2048 i16 = 4096 bytes
const AUDIO_QUEUE_MAX_FRAMES = 16384; // 0.5 s at 32768 Hz (ScriptProcessor fallback cap)
const AUDIO_RAMP_FRAMES = 24; // ~0.73 ms declick ramp
const STEP_MS = 1000 / 60;
const MAX_STEPS_PER_FRAME = 5;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const MAX_FRAME_DELTA_MS = 250;

const WASM_URL = new URL('./football-bloody-hell.wasm', import.meta.url).href;
const WORKLET_URL = new URL('./audio-worklet.js', import.meta.url).href;

const PHASE = Object.freeze({ TITLE: 0, KICKOFF: 1, PLAY: 2, GOAL: 3, HALF_TIME: 4, RESULT: 5, PAUSED: 6, GOLDEN_GOAL: 7 });
const PHASE_NAMES = ['TITLE', 'KICKOFF', 'PLAY', 'GOAL', 'HALF_TIME', 'RESULT', 'PAUSED', 'GOLDEN_GOAL'];
const FLAG = Object.freeze({ MUTED: 1, RAGE: 2, GOLDEN: 4, PAUSED: 8, IN_MATCH: 16 });

/* Input mask layout — docs/ABI.md. Bits 20..31 stay zero. */
const BIT = Object.freeze({
  P1_UP: 1 << 0, P1_DOWN: 1 << 1, P1_LEFT: 1 << 2, P1_RIGHT: 1 << 3,
  P1_SHOOT: 1 << 4, P1_PASS: 1 << 5, P1_TACKLE: 1 << 6, P1_RAGE: 1 << 7, P1_START: 1 << 8,
  PAUSE: 1 << 9, MUTE: 1 << 10,
  P2_UP: 1 << 11, P2_DOWN: 1 << 12, P2_LEFT: 1 << 13, P2_RIGHT: 1 << 14,
  P2_SHOOT: 1 << 15, P2_PASS: 1 << 16, P2_TACKLE: 1 << 17, P2_RAGE: 1 << 18, P2_START: 1 << 19,
});

const TOUCH_BITS = Object.freeze({
  up: BIT.P1_UP, down: BIT.P1_DOWN, left: BIT.P1_LEFT, right: BIT.P1_RIGHT,
  shoot: BIT.P1_SHOOT, pass: BIT.P1_PASS, tackle: BIT.P1_TACKLE, rage: BIT.P1_RAGE,
});

/* Exports the shell cannot run without. Everything else in docs/ABI.md (getters for mode,
 * difficulty, flags, clock, frame_count, team_blood; fbh_set_muted, fbh_set_difficulty,
 * fbh_state_hash, fbh_start_match, fbh_destroy, blood_free) is used when present and degrades
 * gracefully when absent, so the same shell runs against both the plumbing stub and the full core. */
const REQUIRED_EXPORTS = ['memory', 'blood_alloc', 'fbh_abi_version', 'fbh_create', 'fbh_reset', 'fbh_set_buttons', 'fbh_step', 'fbh_get_phase', 'fbh_get_score'];

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyZ', 'KeyK', 'KeyX', 'KeyL', 'KeyC', 'KeyP', 'KeyM',
  'Space', 'Enter', 'Escape',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Numpad0', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad7', 'NumpadEnter', // Numpad5 is deliberately unmapped
]);

const STORE_PREFIX = 'lf_arcade_football_bloody_hell_';
const TOUCH_MODES = ['auto', 'on', 'off'];

/* ?embed=1 is used by site-adapter.js: the host stage supplies the chrome, so the standalone
 * header/legend/cabinet frame hide themselves and the canvas fills the iframe. */
const EMBED = (() => {
  try { return new URLSearchParams(window.location.search).has('embed'); } catch (err) { return false; }
})();

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $('game'),
  frame: $('screen-frame'),
  wrap: $('screen-wrap'),
  shell: $('game-shell'),
  loading: $('loading'),
  error: $('error'),
  errorMessage: $('error-message'),
  streak: $('streak-badge'),
  btnPause: $('btn-pause'),
  btnMute: $('btn-mute'),
  btnTouch: $('btn-touch'),
  btnTouchStart: $('touch-start'),
  masthead: document.querySelector('.masthead'),
  legend: $('controls-legend'),
};

/* ── Persistence (localStorage failures are swallowed: private mode still plays) ─────────── */

function storeGet(key) {
  try { return window.localStorage.getItem(STORE_PREFIX + key); } catch (err) { return null; }
}
function storeSet(key, value) {
  try { window.localStorage.setItem(STORE_PREFIX + key, String(value)); } catch (err) { /* ignore */ }
}
function readCount(key, fallback) {
  const raw = storeGet(key);
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const storedDifficulty = (() => { const n = readCount('last_difficulty', 1); return n <= 2 ? n : 1; })();
const storedTouchRaw = storeGet('touch');
const persist = {
  winStreak: readCount('win_streak', 0),
  bestStreak: readCount('best_streak', 0),
  wins: readCount('wins', 0),
  matches: readCount('matches', 0),
  lastDifficulty: storedDifficulty,
  muted: storeGet('muted') === '1',
  touch: TOUCH_MODES.includes(storedTouchRaw) ? storedTouchRaw : 'auto',
};
if (persist.bestStreak < persist.winStreak) persist.bestStreak = persist.winStreak;

function saveMuted(muted) {
  persist.muted = !!muted;
  storeSet('muted', muted ? '1' : '0');
}

/* ── Audio engine: gesture-gated AudioContext + AudioWorklet, ScriptProcessor fallback ───── */

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.backend = null; // 'worklet' | 'script' | 'none' | null (still initialising)
    this.unlocked = false;
    this.initStarted = false;
    this.node = null;
    this.pending = []; // chunks produced while the worklet module is still loading
    this.ratio = 1;
    this.onChange = null;
    // ScriptProcessor fallback queue: [{ data, frames, pos }], pos is a fractional frame index.
    this.sq = [];
    this.sqFrames = 0;
    this.sqSilent = true;
  }

  label() {
    if (!this.unlocked) return 'locked';
    if (!this.ctx) return 'unavailable';
    return `${this.ctx.state}:${this.backend || 'pending'}`;
  }

  notify() {
    if (typeof this.onChange === 'function') {
      try { this.onChange(this.label()); } catch (err) { /* ignore */ }
    }
  }

  /** Call from a real user gesture (keydown / pointerdown / touchstart) only. */
  unlock() {
    if (!this.unlocked) {
      this.unlocked = true;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (typeof AC !== 'function') {
        this.backend = 'none';
        this.notify();
        return;
      }
      try {
        try { this.ctx = new AC({ sampleRate: AUDIO_RATE, latencyHint: 'interactive' }); }
        catch (err) { this.ctx = new AC(); }
      } catch (err) {
        this.ctx = null;
        this.backend = 'none';
        this.notify();
        return;
      }
      this.ratio = AUDIO_RATE / (this.ctx.sampleRate || AUDIO_RATE);
      try { this.ctx.addEventListener('statechange', () => this.notify()); } catch (err) { /* ignore */ }
    }
    this.resume();
    if (this.ctx && !this.initStarted) {
      this.initStarted = true;
      this.initBackend().catch(() => {
        if (!this.backend) this.backend = 'none';
        this.notify();
      });
    }
    this.notify();
  }

  resume() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try {
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (err) { /* ignore */ }
    }
  }

  async initBackend() {
    const ctx = this.ctx;
    let ok = false;
    try {
      if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
        await ctx.audioWorklet.addModule(WORKLET_URL);
        // If the browser ignored the requested 32768 Hz rate, tell the processor both rates so it
        // can linearly resample (never pitch-shift the core's audio).
        const node = new AudioWorkletNode(ctx, 'fbh-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
          processorOptions: { sourceRate: AUDIO_RATE, targetRate: ctx.sampleRate || AUDIO_RATE },
        });
        node.port.onmessage = () => {};
        node.onprocessorerror = () => {
          // Worklet processor died: rebuild on the ScriptProcessor fallback, keep the game alive.
          try { node.disconnect(); } catch (err) { /* ignore */ }
          if (this.node === node) {
            this.node = null;
            this.backend = null;
            try { this.startScript(); } catch (err) { this.backend = 'none'; }
            this.notify();
          }
        };
        node.connect(ctx.destination);
        this.node = node;
        this.backend = 'worklet';
        ok = true;
      }
    } catch (err) {
      ok = false;
    }
    if (!ok) {
      try { this.startScript(); ok = true; }
      catch (err) { this.node = null; this.backend = 'none'; }
    }
    const queued = this.pending;
    this.pending = [];
    for (let i = 0; i < queued.length; i++) this.deliver(queued[i]);
    this.notify();
  }

  startScript() {
    const ctx = this.ctx;
    const create = ctx.createScriptProcessor || ctx.createJavaScriptNode;
    if (typeof create !== 'function') throw new Error('ScriptProcessorNode unavailable');
    const node = create.call(ctx, 1024, 1, 2);
    node.onaudioprocess = (ev) => this.fillScript(ev);
    node.connect(ctx.destination);
    this.node = node;
    this.backend = 'script';
    return node;
  }

  /** One freshly copied interleaved stereo Int16Array per tick (ownership transfers to audio). */
  push(samples) {
    if (!this.unlocked) return; // never buffer audio synthesised before the first user gesture
    if (this.backend === null) {
      this.pending.push(samples);
      if (this.pending.length > 12) this.pending.shift(); // ~0.2 s while the worklet loads
      return;
    }
    this.deliver(samples);
  }

  deliver(samples) {
    if (this.backend === 'worklet' && this.node) {
      try {
        this.node.port.postMessage({ type: 'samples', samples }, [samples.buffer]);
      } catch (err) {
        try { this.node.port.postMessage({ type: 'samples', samples }); } catch (err2) { /* ignore */ }
      }
    } else if (this.backend === 'script') {
      this.scriptPush(samples);
    }
  }

  /* — ScriptProcessor fallback: same bounded FIFO + fade rules as audio-worklet.js — */

  scriptPush(samples) {
    const frames = samples.length >> 1;
    if (frames <= 0) return;
    this.sq.push({ data: new Int16Array(samples), frames, pos: 0 });
    this.sqFrames += frames;
    while (this.sq.length > 1 && this.sqFrames - this.sq[0].pos > AUDIO_QUEUE_MAX_FRAMES) {
      const old = this.sq.shift();
      this.sqFrames -= old.frames;
      this.sqSilent = true; // dropped audio mid-stream: fade back in
    }
    const head = this.sq[0];
    if (this.sq.length === 1 && head && this.sqFrames - head.pos > AUDIO_QUEUE_MAX_FRAMES) {
      head.pos = this.sqFrames - AUDIO_QUEUE_MAX_FRAMES;
      this.sqSilent = true;
    }
  }

  fillScript(ev) {
    const out = ev.outputBuffer;
    const left = out.getChannelData(0);
    const right = out.numberOfChannels > 1 ? out.getChannelData(1) : null;
    const n = left.length;
    left.fill(0);
    if (right) right.fill(0);

    const q = this.sq;
    if (q.length === 0) {
      this.sqSilent = true;
      return;
    }

    const ratio = this.ratio;
    let srcAvail = q[0].frames - q[0].pos;
    for (let k = 1; k < q.length; k++) srcAvail += q[k].frames;
    const availOut = Math.floor(srcAvail / ratio);
    let fadeIn = this.sqSilent ? AUDIO_RAMP_FRAMES : 0;
    const fadeOutStart = availOut <= n + AUDIO_RAMP_FRAMES ? Math.max(0, availOut - AUDIO_RAMP_FRAMES) : Infinity;
    let produced = 0;

    while (produced < n && q.length > 0) {
      const head = q[0];
      const d = head.data;
      let sL;
      let sR;
      if (ratio === 1) {
        const idx = (head.pos | 0) * 2;
        sL = d[idx];
        sR = d[idx + 1];
      } else {
        const f0 = Math.floor(head.pos);
        const frac = head.pos - f0;
        const i0 = f0 * 2;
        const i1 = Math.min(f0 + 1, head.frames - 1) * 2;
        sL = d[i0] + (d[i1] - d[i0]) * frac;
        sR = d[i0 + 1] + (d[i1 + 1] - d[i0 + 1]) * frac;
      }
      let gain = 1;
      if (fadeIn > 0) {
        gain *= 1 - fadeIn / (AUDIO_RAMP_FRAMES + 1);
        fadeIn--;
      }
      if (produced >= fadeOutStart) {
        gain *= Math.max(0, (availOut - produced - 1) / AUDIO_RAMP_FRAMES);
      }
      const k = gain / 32768;
      left[produced] = sL * k;
      if (right) right[produced] = sR * k;
      produced++;
      head.pos += ratio;
      if (head.pos >= head.frames) {
        this.sqFrames -= head.frames;
        q.shift();
      }
    }

    this.sqSilent = produced < n;
    if (q.length === 0) this.sqFrames = 0;
  }
}

const audio = new AudioEngine();
audio.onChange = (label) => {
  try { if (els.shell) els.shell.dataset.audio = label; } catch (err) { /* ignore */ }
};

/* ── Core + loop state ──────────────────────────────────────────────────────────────────── */

let wasm = null;
let handle = 0n;
let framePtr = 0;
let audioPtr = 0;
let abiVersion = 0;
let memBuffer = null;
let frameView = null;
let audioView = null;
let localFrameCount = 0;

let ctx2d = null;
let imageData = null;
let imageU32 = null;

let running = false;
let rafId = 0;
let lastTime = 0;
let acc = 0;
let stepMsLast = 0;
let stepMsAvg = 0;
let lastAudioFrames = 0;
let readySignalled = false;
let fatalShown = false;

const state = {
  phase: PHASE.TITLE, score0: 0, score1: 0, mode: 0, difficulty: 1, flags: 0, clock: 0, frameCount: 0,
  masked: 0, paused: false, muted: false,
};

let lastPhaseSeen = -1;
let prevFrameCount = 0;
let resultCounted = false;
let seenDifficulty = -1;
let seenMuted = null;
let localMuted = persist.muted; // fallback UI state when the core has no flags getter (stub)
let lastResult = null;

let uiPaused = null;
let uiMuted = null;
let uiBadge = '';
let touchMode = 'auto';
let flashSeq = 0;

const heldKeys = new Set();
const keyTaps = new Set(); // keys pressed since the last tick (a tap shorter than one tick still lands once)
const touchTaps = new Set(); // touch buttons pressed since the last tick (same guarantee for quick taps)
const pulses = new Map(); // bit -> remaining ticks (one-shot presses from touch / DOM buttons)
const touchPointers = new Map(); // pointerId -> { name, btn }
const touchHeld = new Set(); // button names currently held by any pointer
const touchButtons = Array.from(document.querySelectorAll('#touch-controls [data-btn]'));
const flashTimers = new Map();

/* ── Debug hook (read-only) ─────────────────────────────────────────────────────────────── */

const debug = {
  ready: false,
  error: null,
  abiVersion: () => abiVersion,
  phase: () => state.phase,
  phaseName: () => PHASE_NAMES[state.phase] || 'UNKNOWN',
  score: (team) => ((team | 0) === 1 ? state.score1 : state.score0),
  mode: () => state.mode,
  difficulty: () => state.difficulty,
  flags: () => state.flags,
  clock: () => state.clock,
  frameCount: () => state.frameCount,
  buttons: () => state.masked,
  audioState: () => audio.label(),
  lastAudioFrames: () => lastAudioFrames,
  stepTimeMs: () => Math.round(stepMsAvg * 1000) / 1000,
  stateHash: () => {
    if (!wasm || !opt('fbh_state_hash')) return null;
    try { return '0x' + BigInt.asUintN(64, wasm.fbh_state_hash(handle)).toString(16).padStart(16, '0'); } catch (err) { return null; }
  },
  streak: () => ({
    winStreak: persist.winStreak,
    bestStreak: persist.bestStreak,
    wins: persist.wins,
    matches: persist.matches,
    lastDifficulty: persist.lastDifficulty,
    lastResult: lastResult ? { outcome: lastResult.outcome, score: lastResult.score.slice() } : null,
  }),
  running: () => running,
};
window.__fbh = debug;

function opt(name) {
  return !!wasm && typeof wasm[name] === 'function';
}

/* ── Chrome helpers ────────────────────────────────────────────────────────────────────── */

function badgeText() {
  return persist.winStreak > 0
    ? `STREAK: ${persist.winStreak} · BEST STREAK: ${persist.bestStreak}`
    : `BEST STREAK: ${persist.bestStreak}`;
}

function updateBadge(hot) {
  const text = badgeText();
  if (els.streak) {
    if (els.streak.textContent !== text) els.streak.textContent = text;
    els.streak.dataset.best = String(persist.bestStreak);
    if (hot) {
      els.streak.classList.remove('is-hot');
      void els.streak.offsetWidth; // restart the CSS pop
      els.streak.classList.add('is-hot');
    }
  }
  uiBadge = text;
}

function syncChrome() {
  if (els.btnPause && uiPaused !== state.paused) {
    uiPaused = state.paused;
    els.btnPause.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
    els.btnPause.setAttribute('aria-label', state.paused ? 'Resume game' : 'Pause game');
    els.btnPause.textContent = state.paused ? 'RESUME' : 'PAUSE';
  }
  if (els.btnMute && uiMuted !== state.muted) {
    uiMuted = state.muted;
    els.btnMute.setAttribute('aria-pressed', state.muted ? 'true' : 'false');
    els.btnMute.textContent = state.muted ? 'SOUND OFF' : 'SOUND ON';
  }
}

function applyTouchMode(mode) {
  touchMode = TOUCH_MODES.includes(mode) ? mode : 'auto';
  persist.touch = touchMode;
  const root = document.documentElement;
  if (touchMode === 'auto') delete root.dataset.touch; else root.dataset.touch = touchMode;
  if (els.btnTouch) {
    els.btnTouch.textContent = 'TOUCH PAD: ' + touchMode.toUpperCase();
    els.btnTouch.setAttribute('aria-pressed', touchMode === 'on' ? 'true' : 'false');
  }
  lastFitKey = '';
  fitScreen();
}

/* ── Persistence transitions ───────────────────────────────────────────────────────────── */

function toggleLocalMuted() {
  // Only used when the core has no flags getter (plumbing stub); real cores report bit 0.
  localMuted = !localMuted;
  state.muted = localMuted;
  saveMuted(localMuted);
  syncChrome();
}

/**
 * Called once per visit to the RESULT screen. `matches` counts every finished match.
 * win_streak / best_streak / wins belong to the human Vampire FC in 1P (mode 0, vs CPU):
 * a team-0 win extends them, a loss or draw resets win_streak. 2P friendlies (mode 1) only
 * bump `matches` and never touch streaks or wins.
 */
function recordResult(score0, score1, mode) {
  persist.matches += 1;
  storeSet('matches', persist.matches);

  if (mode !== 0) {
    lastResult = { outcome: '2p', score: [score0, score1] };
    return lastResult.outcome;
  }

  if (score0 > score1) {
    persist.wins += 1;
    persist.winStreak += 1;
    storeSet('wins', persist.wins);
    storeSet('win_streak', persist.winStreak);
    if (persist.winStreak > persist.bestStreak) {
      persist.bestStreak = persist.winStreak;
      storeSet('best_streak', persist.bestStreak);
    }
    lastResult = { outcome: 'win', score: [score0, score1] };
  } else {
    persist.winStreak = 0;
    storeSet('win_streak', 0);
    lastResult = { outcome: score0 === score1 ? 'draw' : 'loss', score: [score0, score1] };
  }
  updateBadge(true);
  return lastResult.outcome;
}

/* ── Polling core state (once per tick) ────────────────────────────────────────────────── */

function sampleCore() {
  const phase = wasm.fbh_get_phase(handle) >>> 0;
  const score0 = wasm.fbh_get_score(handle, 0) >>> 0;
  const score1 = wasm.fbh_get_score(handle, 1) >>> 0;
  const hasDifficulty = opt('fbh_get_difficulty');
  const hasFlags = opt('fbh_get_flags');
  const mode = opt('fbh_get_mode') ? (wasm.fbh_get_mode(handle) >>> 0) : 0;
  const difficulty = hasDifficulty ? (wasm.fbh_get_difficulty(handle) >>> 0) : 1;
  // Fallback flags (no getter): in-match = KICKOFF, PLAY, GOAL, HALF_TIME, PAUSED, GOLDEN_GOAL.
  const fallbackInMatch = phase !== PHASE.TITLE && phase !== PHASE.RESULT;
  const flags = hasFlags
    ? (wasm.fbh_get_flags(handle) >>> 0)
    : ((phase === PHASE.PAUSED ? FLAG.PAUSED : 0) | (fallbackInMatch ? FLAG.IN_MATCH : 0));
  const clock = opt('fbh_get_clock') ? (wasm.fbh_get_clock(handle) >>> 0) : 0;
  const frameCount = opt('fbh_get_frame_count') ? (wasm.fbh_get_frame_count(handle) >>> 0) : (localFrameCount >>> 0);
  return { phase, score0, score1, mode, difficulty, flags, clock, frameCount, hasDifficulty, hasFlags };
}

function observe() {
  const s = sampleCore();

  // Core-side reset (frame counter went backwards): a fresh session. Never count a stale RESULT.
  if (s.frameCount < prevFrameCount) {
    lastPhaseSeen = s.phase;
    resultCounted = s.phase === PHASE.RESULT;
  }
  prevFrameCount = s.frameCount;

  state.phase = s.phase;
  state.score0 = s.score0;
  state.score1 = s.score1;
  state.mode = s.mode;
  state.difficulty = s.difficulty;
  state.flags = s.flags;
  state.clock = s.clock;
  state.frameCount = s.frameCount;
  state.paused = s.phase === PHASE.PAUSED || (s.flags & FLAG.PAUSED) !== 0;

  // Mute: the core owns the state; persist whenever flags bit 0 changes.
  if (s.hasFlags) {
    const mutedNow = (s.flags & FLAG.MUTED) !== 0;
    localMuted = mutedNow;
    state.muted = mutedNow;
    if (seenMuted !== mutedNow) {
      seenMuted = mutedNow;
      saveMuted(mutedNow);
    }
  } else {
    state.muted = localMuted; // stub fallback, persisted in toggleLocalMuted()
  }

  // Persist the difficulty shown by the title menu whenever the core reports a change.
  if (s.hasDifficulty && s.difficulty !== seenDifficulty) {
    seenDifficulty = s.difficulty;
    if (persist.lastDifficulty !== s.difficulty) {
      persist.lastDifficulty = s.difficulty;
      storeSet('last_difficulty', s.difficulty);
    }
  }

  // RESULT edge: count each visit to the result screen exactly once. Leaving RESULT re-arms it,
  // which covers instant rematches (RESULT -> KICKOFF -> ... -> RESULT) and RESULT -> TITLE.
  if (s.phase === PHASE.RESULT) {
    if (lastPhaseSeen !== PHASE.RESULT && !resultCounted) {
      resultCounted = true;
      recordResult(s.score0, s.score1, s.mode);
    }
  } else {
    resultCounted = false;
  }
  lastPhaseSeen = s.phase;
}

/* ── Input ─────────────────────────────────────────────────────────────────────────────── */

function isInteractive(target) {
  if (!target || target === document.body || target === document.documentElement) return false;
  const tag = target.tagName;
  if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY') return true;
  return !!target.isContentEditable;
}

function keyAllowed(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (!GAME_KEYS.has(e.code)) return false;
  // Keyboard users can still Tab to a chrome button and activate it with Enter/Space; every other
  // game key keeps flowing to the game even while a DOM control happens to hold focus.
  if (isInteractive(e.target) && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) return false;
  return true;
}

function onKeyDown(e) {
  if (!keyAllowed(e)) return;
  e.preventDefault();
  if (e.repeat) return; // state-based: a held key is tracked from its first press only
  heldKeys.add(e.code);
  keyTaps.add(e.code);
  if (e.code === 'KeyM' && !opt('fbh_get_flags')) toggleLocalMuted();
}

function onKeyUp(e) {
  if (!GAME_KEYS.has(e.code)) return;
  heldKeys.delete(e.code); // always release, even if modifiers changed mid-hold
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !isInteractive(e.target)) e.preventDefault();
}

function pulse(bit, ticks = 1) {
  pulses.set(bit, Math.max(pulses.get(bit) || 0, ticks));
}

function recomputeTouch() {
  touchHeld.clear();
  const active = new Set();
  for (const p of touchPointers.values()) {
    touchHeld.add(p.name);
    active.add(p.btn);
  }
  for (const btn of touchButtons) btn.classList.toggle('is-down', active.has(btn));
}

function clearInputs() {
  heldKeys.clear();
  keyTaps.clear();
  touchTaps.clear();
  pulses.clear();
  const entries = Array.from(touchPointers.entries());
  touchPointers.clear();
  recomputeTouch();
  for (const [id, p] of entries) {
    try { if (p.btn.hasPointerCapture(id)) p.btn.releasePointerCapture(id); } catch (err) { /* ignore */ }
  }
}

function flashButton(btn) {
  const seq = ++flashSeq;
  flashTimers.set(btn, seq);
  btn.classList.add('is-down');
  window.setTimeout(() => {
    if (flashTimers.get(btn) === seq) btn.classList.remove('is-down');
  }, 150);
}

/**
 * Full held-button mask for this tick. Called once per tick, before fbh_set_buttons/fbh_step.
 *
 * docs/ABI.md mapping:
 *  - Always P1: WASD move, Space/J shoot, Z/K pass, X/L tackle, C rage, Enter start/confirm.
 *  - Arrows -> P2 direction ONLY while a 2P match is live (mode === 1 && flags bit 4 "in a match");
 *    otherwise arrows are P1 direction, so the title/pause/result menus stay arrow-navigable.
 *  - P2 numpad: 0 / NumpadEnter shoot, 1 pass, 2 tackle, 3 rage, 7 start (Numpad5 is unmapped).
 *  - Every physical key is OR-ed per bit: holding W + ArrowUp and releasing one keeps UP held.
 *  - One-shot pulse bits (touch START/PAUSE/MUTE, header buttons) last exactly this tick.
 */
function computeMask() {
  const p2Arrows = state.mode === 1 && (state.flags & FLAG.IN_MATCH) !== 0;
  let m = 0;
  // Held keys plus any tap that started since the previous tick: a press shorter than one tick
  // (fast touch tap, synthetic keyboard.press) still lands in exactly one tick's mask.
  const down = (code) => heldKeys.has(code) || keyTaps.has(code);

  // P1 directions.
  if (down('KeyW') || (!p2Arrows && down('ArrowUp'))) m |= BIT.P1_UP;
  if (down('KeyS') || (!p2Arrows && down('ArrowDown'))) m |= BIT.P1_DOWN;
  if (down('KeyA') || (!p2Arrows && down('ArrowLeft'))) m |= BIT.P1_LEFT;
  if (down('KeyD') || (!p2Arrows && down('ArrowRight'))) m |= BIT.P1_RIGHT;

  // P1 actions + system keys (always).
  if (down('Space') || down('KeyJ')) m |= BIT.P1_SHOOT;
  if (down('KeyZ') || down('KeyK')) m |= BIT.P1_PASS;
  if (down('KeyX') || down('KeyL')) m |= BIT.P1_TACKLE;
  if (down('KeyC')) m |= BIT.P1_RAGE;
  if (down('Enter')) m |= BIT.P1_START;
  if (down('KeyP') || down('Escape')) m |= BIT.PAUSE;
  if (down('KeyM')) m |= BIT.MUTE;

  // P2 numpad actions: the core applies them in 2P, and accepts P2 START as confirm on
  // TITLE / PAUSED / HALF_TIME / RESULT (ignored in PLAY/GOLDEN_GOAL).
  if (down('Numpad0') || down('NumpadEnter')) m |= BIT.P2_SHOOT;
  if (down('Numpad1')) m |= BIT.P2_PASS;
  if (down('Numpad2')) m |= BIT.P2_TACKLE;
  if (down('Numpad3')) m |= BIT.P2_RAGE;
  if (down('Numpad7')) m |= BIT.P2_START;

  // P2 directions: arrows only while a 2P match is live; never double-fed to P1.
  if (p2Arrows) {
    if (down('ArrowUp')) m |= BIT.P2_UP;
    if (down('ArrowDown')) m |= BIT.P2_DOWN;
    if (down('ArrowLeft')) m |= BIT.P2_LEFT;
    if (down('ArrowRight')) m |= BIT.P2_RIGHT;
  }

  // Touch overlay: always feeds P1 (SHOOT doubles as confirm outside active play in the core).
  for (const name of touchTaps) {
    const bit = TOUCH_BITS[name];
    if (bit) m |= bit;
  }
  for (const name of touchHeld) {
    const bit = TOUCH_BITS[name];
    if (bit) m |= bit;
  }

  // One-shot pulses: OR in for this tick, then expire.
  if (pulses.size > 0) {
    for (const [bit, remaining] of pulses) {
      m |= bit;
      if (remaining <= 1) pulses.delete(bit); else pulses.set(bit, remaining - 1);
    }
  }

  // Taps have now been delivered for one tick; held state (if still pressed) keeps them going.
  keyTaps.clear();
  touchTaps.clear();

  return m >>> 0;
}

/* ── Responsive pixel-perfect fit (integer device-pixel scale when close, else pixelated fill) ── */

let lastFitKey = '';

function fitScreen() {
  if (!els.wrap || !els.frame) return;
  const wrapW = els.wrap.clientWidth;
  if (!wrapW) return;
  const dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const headH = els.masthead ? els.masthead.offsetHeight : 0;

  // Desktop: the screen is width-driven (1024x576 inside the 1100px page); the legend sits below
  // and may need a short scroll on laptops. Small / short viewports: cap the height so the screen
  // and header always fit the viewport together (legend scrolls below) and never overflow badly.
  let budget;
  if (EMBED) budget = vh - 4;
  else if (vw >= 900) budget = vh < 560 ? vh - headH - 56 : 1e6;
  else budget = vh - headH - 70;
  if (!EMBED && vh < 560 && vw > vh) budget = vh - headH - 56;
  const maxH = Math.max(200, budget);
  const availW = Math.min(wrapW, (maxH * FRAME_W) / FRAME_H);

  // Pixel-perfect: snap to an integer device-pixel texel scale (k * 512 x k * 288 device px)
  // when rounding to k either uses >= 88% of the available width or overflows it by <= 3.5%.
  // Otherwise fill the available width and rely on nearest-neighbour `image-rendering: pixelated`.
  const target = (availW * dpr) / FRAME_W;
  const nearest = Math.round(target);
  let cssW = 0;
  if (nearest >= 1) {
    if (nearest <= target) {
      if (nearest / target >= 0.88) cssW = (nearest * FRAME_W) / dpr;
    } else if ((nearest * FRAME_W) / dpr <= availW * 1.035) {
      cssW = (nearest * FRAME_W) / dpr;
    }
  }
  if (!cssW) cssW = Math.floor(availW);
  cssW = Math.max(200, cssW);
  const cssH = Math.round(((cssW * FRAME_H) / FRAME_W) * 1000) / 1000;

  const key = `${cssW}x${cssH}@${dpr}`;
  if (key === lastFitKey) return;
  lastFitKey = key;
  els.frame.style.width = `${cssW}px`;
  els.frame.style.height = `${cssH}px`;
  // Height-limited (short landscape phones, ?embed=1): let the cabinet hug the screen instead of
  // leaving wide empty side panels. Width-limited desktops keep the full-width cabinet.
  if (els.shell) {
    const heightLimited = !EMBED && availW < wrapW - 1;
    const hug = `${Math.round(cssW + 26)}px`; // cabinet padding 12px * 2 + 1px border * 2
    if (heightLimited) els.shell.style.maxWidth = hug;
    else els.shell.style.removeProperty('max-width');
  }
}

/* ── Core memory views, tick, blit, result loop ────────────────────────────────────────── */

function refreshViews() {
  const buf = wasm.memory.buffer;
  if (buf === memBuffer && frameView && audioView) return;
  if (buf.byteLength < framePtr + FRAME_BYTES || buf.byteLength < audioPtr + AUDIO_MAX_SAMPLES * 2) {
    throw new Error('Core memory no longer covers the frame/audio scratch buffers');
  }
  memBuffer = buf;
  frameView = new Uint32Array(buf, framePtr, FRAME_WORDS);
  audioView = new Int16Array(buf, audioPtr, AUDIO_MAX_SAMPLES);
}

function tick() {
  const mask = computeMask();
  state.masked = mask;

  const t0 = performance.now();
  wasm.fbh_set_buttons(handle, mask);
  const frames = wasm.fbh_step(handle, framePtr, FRAME_WORDS, audioPtr, AUDIO_MAX_SAMPLES) >>> 0;
  const dt = performance.now() - t0;
  stepMsLast = dt;
  stepMsAvg = stepMsAvg === 0 ? dt : stepMsAvg + (dt - stepMsAvg) * 0.05;

  localFrameCount = (localFrameCount + 1) >>> 0;
  refreshViews(); // wasm may grow/detach memory at any point

  const n = Math.min(frames, AUDIO_MAX_FRAMES);
  lastAudioFrames = n;
  if (n > 0) {
    // Fresh copy per tick: the worklet owns it (transferred), the wasm buffer is reused next tick.
    audio.push(audioView.subarray(0, n * 2).slice());
  }

  observe();
  syncChrome();
}

function blit() {
  imageU32.set(frameView);
  ctx2d.putImageData(imageData, 0, 0);
}

function markReady() {
  if (readySignalled) return;
  readySignalled = true;
  debug.ready = true;
  try { document.documentElement.dataset.fbhReady = 'true'; } catch (err) { /* ignore */ }
  if (els.loading) {
    els.loading.hidden = true;
    els.loading.setAttribute('aria-hidden', 'true');
  }
  try { window.dispatchEvent(new CustomEvent('fbh-ready', { detail: { abiVersion } })); } catch (err) { /* ignore */ }
}

function fatal(err) {
  if (fatalShown) return;
  fatalShown = true;
  running = false;
  if (rafId) {
    try { cancelAnimationFrame(rafId); } catch (e) { /* ignore */ }
    rafId = 0;
  }
  const msg = err && err.message ? err.message : String(err);
  debug.error = msg;
  try { document.documentElement.dataset.fbhError = msg; } catch (e) { /* ignore */ }
  if (els.loading) els.loading.hidden = true;
  if (els.errorMessage) els.errorMessage.textContent = msg;
  if (els.error) els.error.hidden = false;
  try { window.dispatchEvent(new CustomEvent('fbh-error', { detail: { message: msg } })); } catch (e) { /* ignore */ }
  // Only real failures log to the console; normal operation is silent.
  try { console.error('[Football: Bloody Hell!] ' + msg); } catch (e) { /* ignore */ }
}

function startLoop() {
  running = true;
  // First tick + blit synchronously so the loading overlay clears without waiting for rAF.
  tick();
  blit();
  markReady();
  lastTime = 0;
  acc = 0;
  rafId = requestAnimationFrame(frame);
}

function frame(now) {
  rafId = requestAnimationFrame(frame);
  if (!running) return;
  try {
    if (document.hidden) {
      lastTime = now;
      acc = 0;
      return;
    }
    if (!lastTime) {
      lastTime = now;
      return;
    }
    let dt = now - lastTime;
    lastTime = now;
    if (dt < 0) dt = 0;
    if (dt > MAX_FRAME_DELTA_MS) dt = MAX_FRAME_DELTA_MS;
    acc += dt;

    let steps = 0;
    while (acc >= STEP_MS && steps < MAX_STEPS_PER_FRAME && running) {
      tick();
      acc -= STEP_MS;
      steps++;
    }
    if (steps >= MAX_STEPS_PER_FRAME && acc >= STEP_MS) acc = 0; // drop backlog: never spiral
    if (steps > 0 && running) blit();
  } catch (err) {
    fatal(err);
  }
}

function makeSeed() {
  try {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  } catch (err) {
    return (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
  }
}

async function loadCore() {
  const res = await fetch(WASM_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load the wasm core (HTTP ${res.status})`);

  let instantiated = null;
  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType === 'application/wasm' && typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      instantiated = await WebAssembly.instantiateStreaming(res.clone(), {});
    } catch (err) {
      instantiated = null; // MIME/server quirk: fall back to buffering the bytes
    }
  }
  if (!instantiated) {
    let bytes;
    try {
      bytes = await res.arrayBuffer();
    } catch (err) {
      const retry = await fetch(WASM_URL, { cache: 'no-cache' });
      if (!retry.ok) throw new Error(`Could not load the wasm core (HTTP ${retry.status})`);
      bytes = await retry.arrayBuffer();
    }
    if (bytes.byteLength < 8) throw new Error('The wasm core file is empty or truncated');
    const magic = new Uint8Array(bytes, 0, 4);
    if (magic[0] !== 0x00 || magic[1] !== 0x61 || magic[2] !== 0x73 || magic[3] !== 0x6d) {
      throw new Error('The core file is not a WebAssembly module (football-bloody-hell.wasm was not served correctly)');
    }
    instantiated = await WebAssembly.instantiate(bytes, {});
  }
  return instantiated;
}

function validateCore(module, instance) {
  const imports = WebAssembly.Module.imports(module);
  if (imports.length !== 0) {
    const names = imports.slice(0, 3).map((i) => `${i.module}.${i.name}`).join(', ');
    throw new Error(`The core must be self-contained (zero imports) but declares ${imports.length} (${names})`);
  }
  const kinds = new Map(WebAssembly.Module.exports(module).map((e) => [e.name, e.kind]));
  const missing = REQUIRED_EXPORTS.filter((name) => kinds.get(name) !== (name === 'memory' ? 'memory' : 'function'));
  if (missing.length) throw new Error(`The core is missing required exports: ${missing.join(', ')}`);

  const ex = instance.exports;
  const abi = ex.fbh_abi_version() >>> 0;
  if (abi !== 1) throw new Error(`Unsupported core ABI version ${abi} (this shell speaks ABI v1)`);
  return ex;
}

function setupCore(ex) {
  wasm = ex;
  // __wasm_call_ctors runs static initialisers; call it once, if the runtime exports it.
  if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
  abiVersion = ex.fbh_abi_version() >>> 0;

  // Handle + both scratch buffers first: fbh_create / blood_alloc may grow memory, so typed-array
  // views are only created afterwards from the final memory.buffer (refreshViews at the end).
  const rawHandle = ex.fbh_create();
  if (typeof rawHandle !== 'bigint' || rawHandle === 0n) throw new Error('The core could not create a game handle');
  handle = rawHandle;

  framePtr = ex.blood_alloc(FRAME_BYTES, 16) >>> 0;
  audioPtr = ex.blood_alloc(AUDIO_MAX_SAMPLES * 2, 16) >>> 0;
  if (!framePtr || !audioPtr) throw new Error('The core could not allocate its frame/audio scratch buffers');
  if (framePtr % 4 !== 0) throw new Error('The core returned a misaligned frame buffer');
  const memBytes = ex.memory.buffer.byteLength;
  if (framePtr + FRAME_BYTES > memBytes || audioPtr + AUDIO_MAX_SAMPLES * 2 > memBytes) {
    throw new Error('The core allocated its scratch buffers outside linear memory');
  }

  if ((ex.fbh_reset(handle, makeSeed()) >>> 0) !== 1) throw new Error('The core rejected its initial reset');
  ex.fbh_set_buttons(handle, 0);

  // Restore persisted settings through the dedicated setters in TITLE (never by faking buttons).
  // Both are optional so the shell still runs against the older plumbing stub.
  if (opt('fbh_set_muted')) ex.fbh_set_muted(handle, persist.muted ? 1 : 0);
  if (opt('fbh_set_difficulty')) ex.fbh_set_difficulty(handle, persist.lastDifficulty);

  localFrameCount = 0;
  memBuffer = null;
  frameView = null;
  audioView = null;
  refreshViews(); // views built only now, after every create/alloc/reset call
}

async function boot() {
  try {
    const { module, instance } = await loadCore();
    setupCore(validateCore(module, instance));
    startLoop();
  } catch (err) {
    fatal(err);
  }
}

/* ── Event wiring ──────────────────────────────────────────────────────────────────────── */

function bindChip(btn, fn) {
  if (!btn) return;
  btn.addEventListener('click', (e) => {
    fn(e);
    if (e.detail > 0) { try { btn.blur(); } catch (err) { /* ignore */ } } // hand Space/Enter back to the game
  });
}

function initUi() {
  if (EMBED) {
    try { document.documentElement.dataset.embed = '1'; } catch (err) { /* ignore */ }
  }
  if (els.canvas) {
    // alpha:false = opaque blit; willReadFrequently keeps the backing store CPU-side, which suits
    // a putImageData-every-tick loop and avoids Chromium's "multiple readback" warning if a test
    // or extension reads the canvas back with getImageData().
    try { ctx2d = els.canvas.getContext('2d', { alpha: false, willReadFrequently: true }); } catch (err) { ctx2d = null; }
  }
  if (!LITTLE_ENDIAN) {
    fatal(new Error('This shell needs a little-endian host to blit the RGBA8888 framebuffer'));
  } else if (ctx2d) {
    imageData = ctx2d.createImageData(FRAME_W, FRAME_H);
    imageU32 = new Uint32Array(imageData.data.buffer); // R,G,B,A bytes alias the core's u32 pixels
  } else {
    fatal(new Error('Canvas 2D is not available in this browser'));
  }

  updateBadge(false);
  syncChrome();
  applyTouchMode(persist.touch);

  // Quick chrome buttons.
  bindChip(els.btnPause, () => { pulse(BIT.PAUSE); });
  bindChip(els.btnMute, () => {
    pulse(BIT.MUTE);
    if (!opt('fbh_get_flags')) toggleLocalMuted();
  });
  bindChip(els.btnTouch, () => {
    const next = TOUCH_MODES[(TOUCH_MODES.indexOf(touchMode) + 1) % TOUCH_MODES.length];
    applyTouchMode(next);
    storeSet('touch', next);
  });

  // Touch START / confirm button (separate from #touch-controls so its data-btn set stays canonical).
  if (els.btnTouchStart) {
    els.btnTouchStart.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      pulse(BIT.P1_START);
      flashButton(els.btnTouchStart);
    });
    els.btnTouchStart.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // On-screen gamepad: multi-touch via pointer capture, pointerId -> button map.
  for (const btn of touchButtons) {
    const name = btn.dataset.btn;
    if (!name) continue;
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (name === 'pause' || name === 'mute') {
        pulse(name === 'pause' ? BIT.PAUSE : BIT.MUTE); // one-tick edge: PAUSE / MUTE bits
        if (name === 'mute' && !opt('fbh_get_flags')) toggleLocalMuted();
        flashButton(btn);
        return;
      }
      if (!TOUCH_BITS[name]) return;
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      touchPointers.set(e.pointerId, { name, btn });
      touchTaps.add(name); // guarantees even an ultra-quick tap lands in one tick's mask
      recomputeTouch();
    });
    const release = (e) => {
      if (!touchPointers.has(e.pointerId)) return;
      touchPointers.delete(e.pointerId);
      recomputeTouch();
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('pointerleave', (e) => {
      let captured = false;
      try { captured = btn.hasPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (!captured) release(e); // with capture, sliding a thumb off keeps the button held until release
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  if (els.shell) els.shell.addEventListener('contextmenu', (e) => { if (e.target && e.target.closest && e.target.closest('#touch-controls')) e.preventDefault(); });

  // Keyboard.
  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp, { passive: false });
  window.addEventListener('blur', clearInputs);
  window.addEventListener('pagehide', clearInputs);

  // Autoplay policy: only touch the AudioContext from inside a real user gesture.
  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(type, () => { audio.unlock(); }, { capture: true, passive: true });
  }

  // Visibility: reset the accumulator so returning to the tab never fast-forwards.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputs();
      acc = 0;
      lastTime = 0;
    } else {
      acc = 0;
      lastTime = 0;
      if (audio.unlocked) audio.resume();
    }
  });

  // Responsive canvas fit.
  window.addEventListener('resize', fitScreen, { passive: true });
  window.addEventListener('orientationchange', () => fitScreen(), { passive: true });
  if (window.visualViewport) {
    try { window.visualViewport.addEventListener('resize', fitScreen, { passive: true }); } catch (err) { /* ignore */ }
  }
  if (typeof ResizeObserver === 'function' && els.wrap) {
    try { new ResizeObserver(() => fitScreen()).observe(els.wrap); } catch (err) { /* ignore */ }
  }
  fitScreen();
}

initUi();
if (!fatalShown) boot();
