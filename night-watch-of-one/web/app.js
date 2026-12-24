/* Night Watch of One: the page round the Blood core.
 *
 * night-watch-of-one.wasm is the whole game: rules, recordings, picture, sound, screens and links. This file only
 *   - runs it at 60 steps a second whatever the display does (frame-pacer.js), and copies its picture to the canvas
 *   - passes on what the keyboard, the touch controls and the gamepads (gamepad.js) press
 *   - plays the samples it makes (audio-worklet.js, or a ScriptProcessor where there is no worklet)
 *   - tells it the date, the text of a link and what the player has set
 *   - keeps the best score of every night in localStorage, and puts links on the clipboard
 *   - pauses it when the player leaves.
 * docs/ABI.md lists the core's functions and numbers.
 */

import { AudioFifo } from './audio-fifo.js';
import { FramePacer } from './frame-pacer.js';
import { Gamepads } from './gamepad.js';
import { layOutTouch } from './touch-layout.js';

const W = 384;
const H = 216;
const PIXELS = W * H;
const AUDIO_RATE = 32768;
const AUDIO_SAMPLES = 2048;
const LINK_MOST = 6000; // the core refuses longer ones; it gets one letter more, so that it can say so

const BTN = { up: 1, down: 2, left: 4, right: 8, strike: 16, dash: 32, start: 64, back: 128 };
const KEYS = {
  ArrowUp: BTN.up, KeyW: BTN.up, ArrowDown: BTN.down, KeyS: BTN.down,
  ArrowLeft: BTN.left, KeyA: BTN.left, ArrowRight: BTN.right, KeyD: BTN.right,
  Space: BTN.strike, KeyJ: BTN.strike,
  KeyX: BTN.dash, KeyZ: BTN.dash, KeyK: BTN.dash, KeyL: BTN.dash,
  Enter: BTN.start, NumpadEnter: BTN.start, Escape: BTN.back, KeyP: BTN.back,
};
const PHASE = { TITLE: 0, WATCH: 2, RESULT: 6, PAUSED: 7 };
const GET = { PHASE: 0, NIGHT: 2, SCORE: 4, IS_BEST: 6, HAS_LEARNED: 7, REPLAY: 9, RELAY: 10, STOPPED: 16 };
const HAND = { KEYS: 0, PAD: 1, TOUCH: 2 };

const EMBED = new URLSearchParams(window.location.search).has('embed'); // inside an arcade page: see site-adapter.js

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const el = {
  canvas: $('game'), stage: $('stage'), screen: $('screen'), loading: $('loading'), error: $('error'),
  links: $('links'), replay: $('btn-replay'), relay: $('btn-relay'), said: $('said'),
  sound: $('btn-sound'), start: $('touch-start'), touchSound: $('touch-sound'), dpad: $('dpad'),
};

/* ── What stays on this device ─────────────────────────────────────────────── */

const STORE = 'lf_arcade_night_watch_of_one_';
/* In the arcade its sound button and M in the game are one setting. */
const MUTE_KEY = EMBED ? 'lf_arcade_mute' : `${STORE}muted`;

function read(key) {
  try { return window.localStorage.getItem(key); } catch { return null; } // private windows still play
}
function write(key, value) {
  try { window.localStorage.setItem(key, String(value)); } catch { /* the same */ }
}

/** The best score of each night, as { night: score }. Whatever else is in there is left out. */
function readBests() {
  try {
    const all = Object.entries(JSON.parse(read(`${STORE}nights`)) ?? {});
    return Object.fromEntries(all.filter(([night, score]) => /^\d{1,5}$/.test(night) && Number.isInteger(score) && score > 0 && score < 700));
  } catch {
    return {};
  }
}

const bests = readBests();
let muted = read(MUTE_KEY) === '1';

/* ── Sound ─────────────────────────────────────────────────────────────────── */

/** Browsers start sound only from a key or a touch, so everything here waits for unlock(). */
const audio = {
  ctx: null,
  port: null, // the worklet's
  fifo: null, // without a worklet
  quiet: false,

  unlock() {
    if (!this.ctx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try { this.ctx = new Context({ sampleRate: AUDIO_RATE, latencyHint: 'interactive' }); } catch { this.ctx = new Context(); }
      this.connect().catch(() => {});
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  },

  async connect() {
    try {
      await this.ctx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url).href);
      const node = new AudioWorkletNode(this.ctx, 'nwo-audio', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      node.connect(this.ctx.destination);
      this.port = node.port;
    } catch {
      const node = this.ctx.createScriptProcessor(1024, 1, 2);
      const fifo = new AudioFifo(this.ctx.sampleRate);
      node.onaudioprocess = ({ outputBuffer: out }) => fifo.pull(out.getChannelData(0), out.getChannelData(1));
      node.connect(this.ctx.destination);
      this.node = node; // or it would be collected
      this.fifo = fifo;
    }
    this.setQuiet(this.quiet);
  },

  /** One tick of sound: an Int16Array, left and right by turns, that nobody else uses. */
  push(samples) {
    if (this.port) this.port.postMessage(samples, [samples.buffer]);
    else this.fifo?.push(samples);
  },

  /** Silence while the player is away. Not the same as muted, which is their own setting. */
  setQuiet(quiet) {
    this.quiet = quiet;
    if (this.port) this.port.postMessage(quiet);
    else if (this.fifo) this.fifo.quiet = quiet;
  },
};

/* ── The core ──────────────────────────────────────────────────────────────── */

let core = null; // the wasm exports
let handle = 0n;
const at = { frame: 0, audio: 0, text: 0 }; // buffers inside the core's memory
let ctx2d = null;
let image = null;
let imagePixels = null;

const get = (what) => core.nwo_get(handle, what) >>> 0;

async function loadCore() {
  const answer = await fetch(new URL('./night-watch-of-one.wasm', import.meta.url), { cache: 'no-cache' });
  if (!answer.ok) throw new Error(`The game file did not load (HTTP ${answer.status}).`);
  const { module, instance } = await WebAssembly.instantiate(await answer.arrayBuffer(), {});
  if (WebAssembly.Module.imports(module).length) throw new Error('The game file asks for things it should not need.');
  core = instance.exports;
  core.__wasm_call_ctors?.();
  if (core.nwo_abi?.() !== 1) throw new Error('The game file and this page do not belong together.');
  at.frame = core.blood_alloc(PIXELS * 4, 16) >>> 0;
  at.audio = core.blood_alloc(AUDIO_SAMPLES * 2, 16) >>> 0;
  at.text = core.blood_alloc(LINK_MOST + 1, 16) >>> 0;
  handle = core.nwo_create();
}

function tellDate() {
  const now = new Date();
  core.nwo_set_date(handle, now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/* ── Buttons ───────────────────────────────────────────────────────────────── */

const held = new Map(); // key code or pointer -> bits
let taps = 0; // pressed since the last tick, so that a quick press is never lost
const pads = new Gamepads();
let watchPads = true;
let hand = window.matchMedia('(pointer: coarse)').matches ? HAND.TOUCH : HAND.KEYS;
let away = false;
let focusLost = false; // they left by moving the focus, so seeing the page again is not coming back
let used = false; // a key or a touch has reached this page, so it is in use even without the focus

function hold(id, bits) {
  taps |= bits & ~(held.get(id) ?? 0);
  held.set(id, bits);
}

function letGo() {
  held.clear();
  taps = 0;
  dpad.id = null;
  showDown();
  pads.release();
}

function buttons() {
  let mask = taps | pads.mask();
  taps = 0;
  for (const bits of held.values()) mask |= bits;
  return mask | (debug.play?.() ?? 0);
}

function takeInHand(what) {
  hand = what;
  core.nwo_set_hand(handle, what);
  // A phone hands links to its own list of apps and people.
  const verb = canShare() ? 'Send' : 'Copy';
  const keys = what === HAND.KEYS;
  el.replay.textContent = `${verb} replay${keys ? ' (C)' : ''}`;
  el.relay.textContent = `${verb} relay${keys ? ' (R)' : ''}`;
}

const canShare = () => hand === HAND.TOUCH && typeof navigator.share === 'function';

function onKeyDown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  used = true;
  const wasAway = away;
  comeBack();
  if (e.code === 'KeyM' && !e.repeat) return toggleSound();
  if (e.code === 'KeyC' && !e.repeat) return void sendLink(false);
  if (e.code === 'KeyR' && !e.repeat) return void sendLink(true);
  const bits = KEYS[e.code];
  if (!bits) return;
  // Someone may use the page's own buttons with the keyboard.
  if (e.target.closest?.('button') && ['Space', 'Enter', 'NumpadEnter'].includes(e.code)) return;
  e.preventDefault();
  if (e.repeat) return;
  takeInHand(HAND.KEYS);
  // The night has just been paused because they left. The same key must not end the pause.
  if (wasAway && bits === BTN.back) return;
  if (EMBED && e.code === 'Escape' && [PHASE.TITLE, PHASE.PAUSED].includes(get(GET.PHASE))) {
    window.parent.postMessage({ type: 'arcade:eject' }, '*');
    return;
  }
  hold(e.code, bits);
}

/* One thumb steers the whole d-pad, so it can roll from one direction to the next. */
const WAYS = [8, 8 | 2, 2, 2 | 4, 4, 4 | 1, 1, 1 | 8]; // clockwise from the right
const dpad = { id: null, x: 0, y: 0, size: 1 };

function steer(e) {
  const dx = e.clientX - dpad.x;
  const dy = e.clientY - dpad.y;
  const way = Math.hypot(dx, dy) < dpad.size * 0.1 ? 0 : WAYS[Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) & 7];
  hold('dpad', way);
  showDown();
}

/** Lights up what is held on the touch controls. */
function showDown() {
  const way = held.get('dpad') ?? 0;
  for (const arrow of el.dpad.children) arrow.classList.toggle('is-down', (way & Number(arrow.dataset.way)) !== 0);
  for (const button of document.querySelectorAll('[data-hold]')) {
    button.classList.toggle('is-down', [...held.keys()].some((id) => id === `touch-${button.dataset.hold}`));
  }
}

function initTouch() {
  el.dpad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const box = el.dpad.getBoundingClientRect();
    Object.assign(dpad, { id: e.pointerId, x: box.left + box.width / 2, y: box.top + box.height / 2, size: box.width });
    el.dpad.setPointerCapture?.(e.pointerId);
    steer(e);
  });
  el.dpad.addEventListener('pointermove', (e) => { if (e.pointerId === dpad.id) steer(e); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.dpad.addEventListener(type, (e) => {
      if (e.pointerId !== dpad.id) return;
      dpad.id = null;
      held.delete('dpad');
      showDown();
    });
  }
  for (const button of document.querySelectorAll('[data-hold]')) {
    const id = `touch-${button.dataset.hold}`;
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      button.setPointerCapture?.(e.pointerId); // the thumb may slide off
      hold(id, BTN[button.dataset.hold]);
      showDown();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, () => {
        held.delete(id);
        showDown();
      });
    }
  }
  for (const button of document.querySelectorAll('[data-press]')) {
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      taps |= BTN[button.dataset.press];
    });
  }
  el.touchSound.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    toggleSound();
  });
  el.stage.addEventListener('contextmenu', (e) => e.preventDefault());
}

/**
 * Looks at the pads. Browsers also show them to a page that is only visible, or to a frame while its player is busy
 * elsewhere, so they count only while this page is in use.
 */
function readPads() {
  if (!watchPads) return;
  if (away || !(used || document.hasFocus())) return pads.release();
  let list = [];
  try { list = [...navigator.getGamepads()]; } catch { /* an outer page may forbid them */ }
  const { pressed, lost } = pads.read(list);
  watchPads = pads.connected;
  if (lost) core.nwo_pause(handle);
  if (!pressed) return;
  takeInHand(HAND.PAD);
  if (navigator.userActivation?.hasBeenActive) audio.unlock(); // a pad alone may not start sound everywhere
}

/* ── Leaving and coming back ───────────────────────────────────────────────── */

function leave(e) {
  if (e.type === 'blur') focusLost = true;
  away = true;
  letGo();
  audio.setQuiet(true);
  if (core && !stopped) core.nwo_pause(handle);
}

function comeBack() {
  if (!away) return;
  away = false;
  focusLost = false;
  audio.setQuiet(false);
}

/* ── Sound button ──────────────────────────────────────────────────────────── */

function showSound() {
  core?.nwo_set_muted(handle, muted ? 1 : 0);
  el.sound.textContent = muted ? 'Sound off' : 'Sound on';
  el.sound.setAttribute('aria-pressed', String(muted));
  el.touchSound.textContent = muted ? 'MUTED' : 'SOUND';
}

function toggleSound() {
  muted = !muted;
  write(MUTE_KEY, muted ? '1' : '0');
  showSound();
}

/* ── Links ─────────────────────────────────────────────────────────────────── */

/** The core's text for this night as a whole address, or '' if there is nothing to send now. */
function linkText(isRelay) {
  const length = core.nwo_link(handle, isRelay ? 1 : 0, at.text, LINK_MOST);
  if (!length) return '';
  const page = new URL('./', import.meta.url).href; // not this address: it may say ?embed
  return `${page}#${new TextDecoder().decode(new Uint8Array(core.memory.buffer, at.text, length))}`;
}

async function sendLink(isRelay) {
  const url = core ? linkText(isRelay) : '';
  if (!url) return;
  if (canShare()) {
    try {
      await navigator.share({ title: 'Night Watch of One', url });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  say((await copy(url)) ? (isRelay ? 'Relay link copied. Send it to a friend.' : 'Replay link copied.') : 'The link could not be copied. It is in the address bar.');
  // The address keeps it as well, in case the clipboard did not take it.
  if (!EMBED) window.history.replaceState(null, '', url);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Without a secure address, or in a frame that may not use the clipboard.
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.style.cssText = 'position:fixed;opacity:0';
    document.body.append(field);
    field.select();
    let isDone = false;
    try { isDone = document.execCommand('copy'); } catch { /* then not */ }
    field.remove();
    return isDone;
  }
}

let saidTimer = 0;
function say(text) {
  el.said.textContent = text;
  clearTimeout(saidTimer);
  saidTimer = setTimeout(() => { el.said.textContent = ''; }, 4000);
}

/** Hands the part of the address after # to the core, which decides whether it is a link and whether it is sound. */
function openLink() {
  const text = window.location.hash.slice(1, LINK_MOST + 2);
  if (!/^(replay|relay)=/.test(text)) return;
  const { written } = new TextEncoder().encodeInto(text, new Uint8Array(core.memory.buffer, at.text, LINK_MOST + 1));
  core.nwo_open(handle, at.text, written);
}

/* ── What the core says after each tick ────────────────────────────────────── */

const seen = { phase: -1, night: -1, hasLearned: false, replay: 0, relay: 0, canStart: true };

function observe() {
  const phase = get(GET.PHASE);
  const night = get(GET.NIGHT);
  if (night !== seen.night) {
    seen.night = night;
    core.nwo_set_best(handle, bests[night] ?? 0);
  }
  if (phase !== seen.phase) {
    if (phase === PHASE.RESULT && get(GET.IS_BEST)) {
      bests[night] = get(GET.SCORE);
      write(`${STORE}nights`, JSON.stringify(bests));
      write(`${STORE}best`, Math.max(...Object.values(bests))); // for the arcade's list of games
    }
    if (phase === PHASE.TITLE && seen.phase !== -1) {
      // The link has been seen, so a reload should not bring it back.
      if (!EMBED && window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      tellDate();
    }
    seen.phase = phase;
    root.toggleAttribute('data-result', phase === PHASE.RESULT);
  }
  // While the heart beats there is nothing to start, and II pauses.
  const canStart = phase !== PHASE.WATCH || get(GET.STOPPED) > 0;
  if (canStart !== seen.canStart) {
    seen.canStart = canStart;
    el.start.hidden = !canStart;
  }
  if (!seen.hasLearned && get(GET.HAS_LEARNED)) {
    seen.hasLearned = true;
    write(`${STORE}learned`, '1');
  }
  const replay = get(GET.REPLAY);
  const relay = get(GET.RELAY);
  if (replay !== seen.replay || relay !== seen.relay) {
    Object.assign(seen, { replay, relay });
    el.links.hidden = !replay && !relay;
    el.replay.hidden = !replay;
    el.relay.hidden = !relay;
  }
}

/* ── Where everything goes ─────────────────────────────────────────────────── */

const touchScreen = window.matchMedia('(pointer: coarse), (hover: none)');
let hasTouched = false; // a laptop with a touch screen gets the controls at the first touch

/** The largest width up to `room` at which every game pixel covers a whole number of real ones, if that loses little. */
function crisp(room) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const whole = Math.floor((room * dpr) / W + 0.001);
  return whole >= 1 && (whole * W) / dpr >= room * 0.9 ? (whole * W) / dpr : Math.floor(room);
}

function fit() {
  if (touchScreen.matches || hasTouched) {
    root.dataset.pad ||= 'beside';
    const { place, left, top, width, pad } = layOutTouch(el.stage.clientWidth, el.stage.clientHeight, crisp);
    root.dataset.pad = place;
    root.style.setProperty('--pad', `${pad}px`);
    Object.assign(el.screen.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` });
    root.style.setProperty('--picture', `${width}px`);
    return;
  }
  delete root.dataset.pad;
  Object.assign(el.screen.style, { left: '', top: '' });
  const high = window.innerHeight - (EMBED ? 0 : 120); // the header and the line under the picture stay in sight
  const width = crisp(Math.min(el.stage.clientWidth, Math.max(180, high) * (W / H)));
  el.screen.style.width = `${width}px`;
  root.style.setProperty('--picture', `${width}px`);
}

/* ── The loop ──────────────────────────────────────────────────────────────── */

const pacer = new FramePacer();
let stopped = false;

function tick() {
  const frames = core.nwo_step(handle, buttons(), at.audio, AUDIO_SAMPLES);
  if (audio.ctx) audio.push(new Int16Array(core.memory.buffer, at.audio, frames * 2).slice());
  observe();
}

function draw() {
  core.nwo_draw(handle, at.frame, PIXELS);
  imagePixels.set(new Uint32Array(core.memory.buffer, at.frame, PIXELS));
  ctx2d.putImageData(image, 0, 0);
}

function onFrame(now) {
  if (stopped) return;
  window.requestAnimationFrame(onFrame);
  try {
    readPads();
    const steps = pacer.steps(now);
    for (let i = 0; i < steps; i++) tick();
    if (steps > 0) draw();
  } catch (err) {
    fail(err);
  }
}

function fail(err) {
  stopped = true;
  debug.error = String(err?.message ?? err);
  $('error-message').textContent = debug.error;
  el.loading.hidden = true;
  el.error.hidden = false;
  console.error(err);
}

/* For the tests: the core, and a function that adds buttons. */
const debug = { ready: false, error: null, play: null, get: (what) => get(what), core: () => ({ exports: core, handle }) };
window.nightWatch = debug;

async function start() {
  if (EMBED) root.dataset.embed = '';
  fit();
  try {
    if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('This device stores its numbers the other way round.');
    ctx2d = el.canvas.getContext('2d', { alpha: false });
    image = ctx2d.createImageData(W, H);
    imagePixels = new Uint32Array(image.data.buffer);
    await loadCore();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const tellStill = () => core.nwo_set_still(handle, still.matches ? 1 : 0);
    still.addEventListener('change', tellStill);
    tellStill();
    tellDate();
    seen.hasLearned = read(`${STORE}learned`) === '1';
    core.nwo_set_learned(handle, seen.hasLearned ? 1 : 0);
    takeInHand(hand);
    showSound();
    openLink();
    tick();
    draw();
  } catch (err) {
    return fail(err);
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => held.delete(e.code));
  initTouch();
  window.addEventListener('gamepadconnected', () => { watchPads = true; });
  window.addEventListener('hashchange', openLink);
  el.sound.addEventListener('click', toggleSound);
  el.replay.addEventListener('click', () => sendLink(false));
  el.relay.addEventListener('click', () => sendLink(true));
  // After a click the space bar belongs to the game again.
  for (const button of document.querySelectorAll('.chip')) button.addEventListener('click', (e) => { if (e.detail > 0) button.blur(); });

  window.addEventListener('blur', leave);
  window.addEventListener('focus', comeBack);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', (e) => {
    pacer.restart(); // the time away is not played
    if (document.hidden) leave(e);
    else if (!focusLost) comeBack();
  });
  // A touch inside a frame may never bring the focus, so any press counts as being back.
  window.addEventListener('pointerdown', (e) => {
    used = true;
    comeBack();
    audio.unlock();
    if (e.pointerType !== 'touch') return;
    takeInHand(HAND.TOUCH);
    if (!hasTouched) {
      hasTouched = true;
      fit();
    }
  }, { capture: true });
  window.addEventListener('keydown', () => audio.unlock(), { capture: true });
  // Phones allow sound only when a touch ends.
  window.addEventListener('pointerup', () => audio.unlock(), { capture: true });
  // The arcade's own sound button.
  window.addEventListener('storage', (e) => {
    if (e.key !== MUTE_KEY) return;
    muted = e.newValue === '1';
    showSound();
  });

  touchScreen.addEventListener('change', fit);
  window.addEventListener('resize', fit);
  new ResizeObserver(fit).observe(el.stage);

  el.loading.hidden = true;
  debug.ready = true;
  window.requestAnimationFrame(onFrame);
}

start();
