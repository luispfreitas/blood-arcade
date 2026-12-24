/* Football: Bloody Hell! — thin vanilla ES-module shell for the Blood wasm core.
 *
 * The core (./football-bloody-hell.wasm) owns the whole game: simulation, rendering into a
 * 512x288 RGBA8888 framebuffer, audio synthesis (32768 Hz stereo i16) and UI screens.
 * This shell only does plumbing:
 *   - fetch + validate + instantiate the zero-import wasm core (ABI v1)
 *   - allocate the frame + audio scratch buffers once via blood_alloc
 *   - fixed 60 Hz timestep on requestAnimationFrame, paced by frame-pacer.js
 *   - blit the u32 framebuffer through a single ImageData
 *   - keyboard, touch + gamepad input -> ABI button mask (sent every tick, even when 0)
 *   - audio transport: AudioWorklet "fbh-audio" with a ScriptProcessor fallback
 *   - pause the match and silence the page when the player leaves the window or tab
 *   - persistence (lf_arcade_football_bloody_hell_*), win-streak badge, debug hook window.__fbh
 *
 * Streaks / wins count 1P RESULT transitions for the human Vampire FC (team 0, vs CPU): a win
 * extends win_streak/best_streak/wins; a loss or draw resets win_streak. Every RESULT screen
 * increments matches once (local 2P friendlies only count as matches played, never streaks).
 * Mute + difficulty are persisted and restored through fbh_set_muted / fbh_set_difficulty.
 * The system "reduce motion" setting is followed live through fbh_set_reduced_motion.
 * fbh_set_controls keeps the core's screens naming the buttons of what the players have in hand.
 */

import { AudioFifo } from './audio-fifo.js';
import { FramePacer } from './frame-pacer.js';
import { Gamepads } from './gamepad.js';
import { layOutTouch } from './touch-layout.js';

const FRAME_W = 512;
const FRAME_H = 288;
const FRAME_WORDS = FRAME_W * FRAME_H; // 147456 pixels
const FRAME_BYTES = FRAME_WORDS * 4; // 589824 bytes
const AUDIO_RATE = 32768;
const AUDIO_MAX_FRAMES = 1024; // stereo frames per fbh_step call
const AUDIO_MAX_SAMPLES = AUDIO_MAX_FRAMES * 2; // 2048 i16 = 4096 bytes
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

const WASM_URL = new URL('./football-bloody-hell.wasm', import.meta.url).href;
const WORKLET_URL = new URL('./audio-worklet.js', import.meta.url).href;

const PHASE = Object.freeze({ TITLE: 0, KICKOFF: 1, PLAY: 2, GOAL: 3, HALF_TIME: 4, RESULT: 5, PAUSED: 6, GOLDEN_GOAL: 7 });
const PHASE_NAMES = ['TITLE', 'KICKOFF', 'PLAY', 'GOAL', 'HALF_TIME', 'RESULT', 'PAUSED', 'GOLDEN_GOAL'];
const FLAG = Object.freeze({ MUTED: 1, RAGE: 2, GOLDEN: 4, PAUSED: 8, IN_MATCH: 16 });
const START_PHASES = new Set([PHASE.TITLE, PHASE.HALF_TIME, PHASE.RESULT, PHASE.PAUSED]); // where touch START does something
const PAUSE_PHASES = new Set([PHASE.KICKOFF, PHASE.PLAY, PHASE.GOLDEN_GOAL]); // where the PAUSE bit pauses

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

/* The d-pad's eight directions, clockwise from the right in 45 degree slices. */
const DPAD_DIRECTIONS = Object.freeze([
  BIT.P1_RIGHT, BIT.P1_RIGHT | BIT.P1_DOWN, BIT.P1_DOWN, BIT.P1_DOWN | BIT.P1_LEFT,
  BIT.P1_LEFT, BIT.P1_LEFT | BIT.P1_UP, BIT.P1_UP, BIT.P1_UP | BIT.P1_RIGHT,
]);
const DPAD_DEAD_ZONE = 0.1; // radius around the centre that means "no direction", as a share of the pad's width

/* Exports the shell cannot run without. Everything else in docs/ABI.md (getters for mode,
 * difficulty, flags, clock, frame_count, team_blood; fbh_set_muted, fbh_set_difficulty,
 * fbh_set_reduced_motion, fbh_set_controls, fbh_state_hash, fbh_start_match, fbh_destroy, blood_free) is used when present and degrades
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
  dpad: document.querySelector('.dpad'),
  masthead: document.querySelector('.masthead'),
  base: document.querySelector('.cabinet-base'),
  padLine: $('pad-line'),
};

/* ── Persistence (localStorage failures are swallowed: private mode still plays) ─────────── */

/* In the arcade, its sound button and M in the game are one setting: both sides keep it under the arcade's name. */
const storeName = (key) => (EMBED && key === 'muted' ? 'lf_arcade_mute' : STORE_PREFIX + key);

function storeGet(key) {
  try { return window.localStorage.getItem(storeName(key)); } catch (err) { return null; }
}
function storeSet(key, value) {
  try { window.localStorage.setItem(storeName(key), String(value)); } catch (err) { /* ignore */ }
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
    this.onChange = null;
    this.fifo = null; // ScriptProcessor fallback only; the worklet owns its own
    this.quiet = false;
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
        const node = new AudioWorkletNode(ctx, 'fbh-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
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
    this.setQuiet(this.quiet);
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
    const fifo = new AudioFifo(ctx.sampleRate);
    fifo.quiet = this.quiet;
    node.onaudioprocess = ({ outputBuffer: out }) => fifo.pull(out.getChannelData(0), out.getChannelData(1));
    node.connect(ctx.destination);
    this.node = node;
    this.fifo = fifo;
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
    if (this.backend === 'worklet' && this.node) this.node.port.postMessage(samples, [samples.buffer]);
    else if (this.backend === 'script') this.fifo.push(samples);
  }

  /** Silence while the player is away. It has nothing to do with mute, which is the player's own setting. */
  setQuiet(quiet) {
    this.quiet = quiet;
    if (this.backend === 'worklet' && this.node) this.node.port.postMessage(quiet);
    else if (this.backend === 'script') this.fifo.quiet = quiet;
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
const pacer = new FramePacer();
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
let uiSound = '';
let uiPhase = -1;
let usingTouch = false; // the player's last input was a touch on the game, not a key or the mouse
let touchLast = window.matchMedia('(pointer: coarse)').matches; // the same, but a gamepad does not end it; at first a guess
let playingByTouch = false; // in a match and using touch: the game gets the whole screen
let uiBadge = '';
let touchMode = 'auto';
let flashSeq = 0;
let away = false; // the player left this window or tab
let focusLost = false; // they left by moving the focus, so seeing the page again does not mean they are back
let pauseDue = false; // they left and the match is not paused yet
let used = false; // they pressed a key or touched the page, so it is in use even if it never had the focus

const heldKeys = new Set();
const keyTaps = new Set(); // keys pressed since the last tick (a tap shorter than one tick still lands once)
const touchTaps = new Set(); // touch buttons pressed since the last tick (same guarantee for quick taps)
const pulses = new Map(); // bit -> remaining ticks (one-shot presses from touch / DOM buttons)
const touchPointers = new Map(); // pointerId -> { name, btn }
const touchHeld = new Set(); // button names currently held by any pointer
const touchButtons = Array.from(document.querySelectorAll('#touch-controls [data-btn]:not(.t-dir)'));
const dpadArrows = Array.from(document.querySelectorAll('.dpad [data-btn]'));
/* One thumb steers the whole d-pad. `held` and `tap` are direction bits; `tap` outlives a quick release until the
 * next tick, like touchTaps. The centre is kept from the press, so the pad may move on screen without changing course. */
const dpad = { pointer: null, x: 0, y: 0, deadZone: 0, held: 0, tap: 0 };
const flashTimers = new Map();
const pads = new Gamepads();
let watchPads = true; // look at the pads every frame: once at the start, and for as long as one is connected
let padPauseDue = false; // a pad in use is gone and the match is not paused yet
let padSilent = false; // playing by pad, but the browser wants a click or a key before it plays sound
let wokeSound = false; // the last click or key gave it that
let uiPads = '';
let uiControls = '';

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
  const sound = state.muted ? 'SOUND OFF' : padSilent ? 'CLICK FOR SOUND' : 'SOUND ON';
  if (els.btnMute && uiSound !== sound) {
    uiSound = sound;
    els.btnMute.setAttribute('aria-pressed', state.muted ? 'true' : 'false');
    els.btnMute.textContent = sound;
  }
  if (els.btnTouchStart && uiPhase !== state.phase) {
    uiPhase = state.phase;
    els.btnTouchStart.hidden = !START_PHASES.has(state.phase);
  }
  const touchPlay = usingTouch && (state.flags & FLAG.IN_MATCH) !== 0;
  if (playingByTouch !== touchPlay) {
    playingByTouch = touchPlay;
    fitScreen();
  }
}

function applyTouchMode(mode) {
  touchMode = TOUCH_MODES.includes(mode) ? mode : 'auto';
  persist.touch = touchMode;
  if (els.btnTouch) {
    els.btnTouch.textContent = 'TOUCH PAD: ' + touchMode.toUpperCase();
    els.btnTouch.setAttribute('aria-pressed', touchMode === 'on' ? 'true' : 'false');
  }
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
  if (state.paused) pauseDue = false;
  if (state.paused || !(s.flags & FLAG.IN_MATCH)) padPauseDue = false;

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
  used = true;
  const alreadyPausing = away && (e.code === 'KeyP' || e.code === 'Escape'); // pressed just after leaving: it would resume
  comeBack();
  if (!keyAllowed(e)) return;
  e.preventDefault();
  if (e.repeat || alreadyPausing) return; // state-based: a held key is tracked from its first press only
  if (EMBED && e.code === 'Escape' && (state.phase === PHASE.TITLE || state.phase === PHASE.PAUSED)) {
    window.parent.postMessage({ type: 'arcade:eject' }, '*'); // Escape pauses, and once more goes back to the cartridges
    return;
  }
  heldKeys.add(e.code);
  keyTaps.add(e.code);
  playWith(false);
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

function dpadDirection(dx, dy, deadZone) {
  if (Math.hypot(dx, dy) < deadZone) return 0;
  return DPAD_DIRECTIONS[Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) & 7];
}

function steerDpad(direction) {
  dpad.held = direction;
  if (direction) dpad.tap = direction;
  for (const arrow of dpadArrows) arrow.classList.toggle('is-down', (direction & TOUCH_BITS[arrow.dataset.btn]) !== 0);
}

function releaseDpad() {
  const id = dpad.pointer;
  if (id === null) return;
  dpad.pointer = null; // first: releasing the capture reports back here
  steerDpad(0);
  try { if (els.dpad.hasPointerCapture(id)) els.dpad.releasePointerCapture(id); } catch (err) { /* ignore */ }
}

function onDpadDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  releaseDpad(); // the newest thumb takes over
  const box = els.dpad.getBoundingClientRect();
  dpad.x = box.left + box.width / 2;
  dpad.y = box.top + box.height / 2;
  dpad.deadZone = box.width * DPAD_DEAD_ZONE;
  dpad.pointer = e.pointerId;
  try { els.dpad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } // the thumb may leave the pad
  onDpadMove(e);
}

function onDpadMove(e) {
  if (e.pointerId === dpad.pointer) steerDpad(dpadDirection(e.clientX - dpad.x, e.clientY - dpad.y, dpad.deadZone));
}

function onDpadUp(e) {
  if (e.pointerId === dpad.pointer) releaseDpad();
}

function clearInputs() {
  heldKeys.clear();
  keyTaps.clear();
  touchTaps.clear();
  releaseDpad();
  dpad.tap = 0;
  pads.release();
  pulses.clear();
  const entries = Array.from(touchPointers.entries());
  touchPointers.clear();
  recomputeTouch();
  for (const [id, p] of entries) {
    try { if (p.btn.hasPointerCapture(id)) p.btn.releasePointerCapture(id); } catch (err) { /* ignore */ }
  }
}

/* Leaving is losing the focus, not being without it: a match played by touch inside an iframe may never have had it. */
function leave(e) {
  clearInputs();
  away = true;
  pauseDue = true;
  if (e.type === 'blur') focusLost = true;
  audio.setQuiet(true);
}

function comeBack() {
  if (!away) return;
  away = false;
  focusLost = false;
  if (!PAUSE_PHASES.has(state.phase)) pauseDue = false; // back before the kick-off that would have been paused
  audio.setQuiet(false);
}

/**
 * Adds the PAUSE press that is due after leaving or losing a pad. The core has no "pause" call, only this bit, which
 * resumes a paused match and leaves the result screen: so it goes out only in a phase that it pauses. The core wants a
 * fresh press, so if the last tick already had the bit (the player just resumed with P), this one goes without.
 */
function withPauseDue(mask) {
  if (!(pauseDue || padPauseDue) || !PAUSE_PHASES.has(state.phase)) return mask;
  return state.masked & BIT.PAUSE ? mask & ~BIT.PAUSE : mask | BIT.PAUSE;
}

/* ── Gamepads (gamepad.js decides what they press) ─────────────────────────────────────── */

const padGame = () => ({ phase: state.phase, mode: state.mode, inMatch: (state.flags & FLAG.IN_MATCH) !== 0 });

/**
 * Looks at the pads, once per display frame. Browsers also report them to a visible page without the focus, and to a
 * frame while the player is busy elsewhere on its host page. So a pad works only while the page has the focus, or has
 * been used without it, and it never counts as coming back.
 */
function readPads() {
  if (!watchPads) return;
  if (away || !(used || document.hasFocus())) {
    pads.release();
    return;
  }
  let list = [];
  try { list = Array.from(navigator.getGamepads()); } catch (err) { /* a host page may forbid pads; very old browsers have none */ }
  const game = padGame();
  if (pads.read(list, game)) padPauseDue = game.inMatch;
  else if (!pads.missing && !PAUSE_PHASES.has(state.phase)) padPauseDue = false; // back before the kick-off
  watchPads = pads.connected;
  if (!pads.pressed) return;
  if (pads.pressed & 1) usingTouch = false; // player 2 may have a pad while player 1 plays by touch
  if (navigator.userActivation?.hasBeenActive) audio.unlock(); // not every browser takes a pad for a user gesture
  padSilent = !audio.unlocked;
}

/** Player 1 used the touch screen, or a key or the mouse. */
function playWith(touch) {
  usingTouch = touch;
  touchLast = touch;
}

/** Tells the core what the players have in hand, so that its screens name buttons they can press: see docs/ABI.md. */
function syncControls() {
  const [KEYS, PAD, TOUCH] = [0, 1, 2];
  const [alone, first, second] = pads.connected ? pads.inHand() : [];
  const other = touchLast && touchControlsShown() ? TOUCH : KEYS;
  const controls = [alone && !usingTouch ? PAD : other, first ? PAD : other, second ? PAD : KEYS];
  if (uiControls === controls.join() || !opt('fbh_set_controls')) return;
  uiControls = controls.join();
  wasm.fbh_set_controls(handle, ...controls);
}

/** The line under the picture that says who has which pad. */
function showPads() {
  const lines = pads.connected || pads.missing ? pads.describe(usingTouch) : [];
  if (lines.length && padSilent && !state.muted) lines.push({ text: 'CLICK OR PRESS A KEY FOR SOUND', kind: 'pad-sound' });
  const text = lines.map((line) => line.text).join('\n');
  if (text !== uiPads) {
    uiPads = text;
    els.padLine.replaceChildren(...lines.map((line) => Object.assign(document.createElement('span'), { textContent: line.text })));
    els.padLine.hidden = text === '';
    document.documentElement.toggleAttribute('data-gamepads', text !== '');
    fitScreen(); // an embedded page makes room for the line
  }
  lines.forEach(({ team, lit, kind }, i) => {
    const look = `pad-item ${kind || ['p1', 'p2'][team] || ''}${lit ? ' is-lit' : ''}`;
    if (els.padLine.children[i].className !== look) els.padLine.children[i].className = look;
  });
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
  m |= dpad.held | dpad.tap;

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
  dpad.tap = 0;

  return m >>> 0;
}

/* ── Responsive pixel-perfect fit (integer device-pixel scale when close, else pixelated fill) ── */

let lastFitKey = '';
// A frame on a computer is often narrower than 760 px, so embedded its width says nothing about touch.
const padMedia = window.matchMedia(`(pointer: coarse), (hover: none)${EMBED ? '' : ', (max-width: 760px)'}`);

const pixelRatio = () => Math.max(1, Number(window.devicePixelRatio) || 1);

const touchControlsShown = () => touchMode === 'on' || (touchMode === 'auto' && padMedia.matches);

function fitScreen() {
  if (!els.wrap || !els.frame) return;
  if (touchControlsShown()) {
    fitTouchScreen();
  } else {
    leaveTouchLayout();
    fitPage();
  }
}

/** Room for the picture and the controls together, so that playing never needs a scroll (see touch-layout.js). */
function fitTouchScreen() {
  const root = document.documentElement;
  const dpr = pixelRatio();
  const onPixel = (x) => `${Math.round(x * dpr) / dpr}px`;
  const layOut = (full) => {
    root.toggleAttribute('data-full', full); // style.css: hides the page and gives the wrap the whole screen
    root.style.setProperty('--pad-line', `${els.base.offsetHeight}px`); // which it shares with the line about gamepads
    const pageTop = els.wrap.getBoundingClientRect().top + window.scrollY;
    const h = full ? els.wrap.clientHeight : window.innerHeight - pageTop - 8;
    return layOutTouch(els.wrap.clientWidth, h, full, (width) => crispWidth(width, width, dpr));
  };

  root.dataset.pad = root.dataset.pad || 'below'; // the header is lower with a pad, so say so before measuring
  let fit = layOut(EMBED || playingByTouch);
  if (fit.place === 'over') fit = layOut(true); // the page would leave no room beside or below the picture

  root.dataset.pad = fit.place;
  root.style.setProperty('--tb', `${fit.button}px`);
  root.style.setProperty('--arrow', `${fit.arrow}px`);
  root.style.setProperty('--system', `${fit.system}px`);
  root.style.setProperty('--side', `${fit.side}px`);
  root.style.setProperty('--lift', `${fit.lift}px`);
  root.style.setProperty('--texel', `${fit.width / FRAME_W}px`);
  els.wrap.style.height = root.hasAttribute('data-full') ? '' : `${fit.height}px`;
  els.frame.style.left = onPixel(fit.left);
  els.frame.style.top = onPixel(fit.top);
  els.frame.style.width = `${fit.width}px`;
  els.frame.style.height = `${(fit.width * FRAME_H) / FRAME_W}px`;
  if (els.shell) els.shell.style.removeProperty('max-width');
}

function leaveTouchLayout() {
  const root = document.documentElement;
  if (!root.dataset.pad) return;
  delete root.dataset.pad;
  root.removeAttribute('data-full');
  els.wrap.style.height = '';
  els.frame.style.left = '';
  els.frame.style.top = '';
  lastFitKey = '';
}

/* Pixel-perfect: snap to an integer device-pixel texel scale (k * 512 x k * 288 device px) when rounding to
 * k either uses >= 88% of the available width or overflows it, up to maxW. Otherwise fill the available
 * width and rely on nearest-neighbour `image-rendering: pixelated`. */
function crispWidth(availW, maxW, dpr) {
  const target = (availW * dpr) / FRAME_W;
  const nearest = Math.round(target);
  const width = (nearest * FRAME_W) / dpr;
  return nearest >= 1 && nearest / target >= 0.88 && width <= maxW ? width : Math.floor(availW);
}

function fitPage() {
  const wrapW = els.wrap.clientWidth;
  if (!wrapW) return;
  const dpr = pixelRatio();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const headH = els.masthead ? els.masthead.offsetHeight : 0;

  // Desktop: the screen is width-driven (1024x576 inside the 1100px page); the legend sits below
  // and may need a short scroll on laptops. Small / short viewports: cap the height so the screen
  // and header always fit the viewport together (legend scrolls below) and never overflow badly.
  let budget;
  if (EMBED) budget = vh - 4 - els.base.offsetHeight; // hidden, unless it has the line about gamepads
  else if (vw >= 900) budget = vh < 560 ? vh - headH - 56 : 1e6;
  else budget = vh - headH - 70;
  if (!EMBED && vh < 560 && vw > vh) budget = vh - headH - 56;
  const maxH = Math.max(200, budget);
  const availW = Math.min(wrapW, (maxH * FRAME_W) / FRAME_H);

  const cssW = Math.max(200, crispWidth(availW, availW * 1.035, dpr));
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
  const keys = computeMask();
  const mask = withPauseDue(keys | pads.mask(padGame(), keys));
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
  syncControls();
  tick();
  blit();
  markReady();
  pacer.restart();
  rafId = requestAnimationFrame(frame);
}

function frame(now) {
  rafId = requestAnimationFrame(frame);
  if (!running) return;
  try {
    if (document.hidden) {
      pacer.restart();
      return;
    }
    readPads();
    syncControls();
    const steps = pacer.steps(now);
    for (let i = 0; i < steps && running; i++) tick();
    showPads();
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

/* style.css handles the page around the game; the core stills everything it draws itself. */
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
reducedMotion.addEventListener('change', applyReducedMotion);

function applyReducedMotion() {
  if (opt('fbh_set_reduced_motion')) wasm.fbh_set_reduced_motion(handle, reducedMotion.matches ? 1 : 0);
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
  applyReducedMotion();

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
    if (wokeSound) return; // it said CLICK FOR SOUND
    pulse(BIT.MUTE);
    if (!opt('fbh_get_flags')) toggleLocalMuted();
  });
  bindChip(els.btnTouch, () => {
    const next = TOUCH_MODES[(TOUCH_MODES.indexOf(touchMode) + 1) % TOUCH_MODES.length];
    applyTouchMode(next);
    storeSet('touch', next);
  });

  // Touch START / confirm button (no data-btn: that set stays canonical).
  if (els.btnTouchStart) {
    els.btnTouchStart.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      pulse(BIT.P1_START);
      flashButton(els.btnTouchStart);
    });
    els.btnTouchStart.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // On-screen d-pad: one control, so a thumb can roll between directions.
  if (els.dpad) {
    els.dpad.addEventListener('pointerdown', onDpadDown);
    els.dpad.addEventListener('pointermove', onDpadMove);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) els.dpad.addEventListener(type, onDpadUp);
    // Turning the screen moves the pad away from under the thumb.
    window.matchMedia('(orientation: portrait)').addEventListener('change', releaseDpad);
  }

  // On-screen buttons: multi-touch via pointer capture, pointerId -> button map.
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

  // Gamepads: browsers announce one at its first press, also when it was there before the page.
  window.addEventListener('gamepadconnected', () => { watchPads = true; });

  // Keyboard.
  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp, { passive: false });

  // Leaving and coming back. A touch in an iframe does not bring the focus back, so any press counts as well (keys: onKeyDown).
  const seenAgain = () => { if (!focusLost) comeBack(); };
  window.addEventListener('blur', leave);
  window.addEventListener('focus', comeBack);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', seenAgain);
  window.addEventListener('pointerdown', () => {
    used = true;
    comeBack();
  }, { capture: true, passive: true });

  // Touching the game or its controls means playing by touch; moving or clicking a mouse ends that, like a key does.
  if (els.wrap) els.wrap.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') playWith(true); });
  for (const type of ['pointerdown', 'pointermove']) {
    window.addEventListener(type, (e) => {
      if (e.pointerType === 'mouse' && (type === 'pointerdown' || e.movementX || e.movementY)) playWith(false);
    }, { passive: true });
  }

  // Autoplay policy: only touch the AudioContext from inside a real user gesture.
  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(type, () => {
      if (type !== 'touchstart') wokeSound = padSilent;
      padSilent = false;
      audio.unlock();
    }, { capture: true, passive: true });
  }

  // The arcade's sound button. Browsers send this to every other page and frame of the site when a setting changes.
  if (EMBED) {
    window.addEventListener('storage', (e) => {
      if (e.key !== storeName('muted')) return;
      persist.muted = e.newValue === '1';
      if (handle && opt('fbh_set_muted')) wasm.fbh_set_muted(handle, persist.muted ? 1 : 0);
    });
  }

  // Visibility: restart the pacer so returning to the tab never fast-forwards.
  document.addEventListener('visibilitychange', (e) => {
    pacer.restart();
    if (document.hidden) {
      leave(e);
      return;
    }
    seenAgain();
    if (audio.unlocked) audio.resume();
  });

  // Responsive canvas fit.
  padMedia.addEventListener('change', fitScreen);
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
