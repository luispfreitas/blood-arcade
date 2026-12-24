/* Blood Count — the page round the wasm core.
 *
 * The core (./blood-count.wasm) owns the game: the rules, the opponents, the picture, the sound and every screen. This
 * page steps it 60 times a second, copies its picture to the canvas, plays its samples, passes on keys, pointers and
 * gamepads, and keeps its record in localStorage.
 */

import { FramePacer } from './frame-pacer.js';
import { Sound } from './sound.js';

const LONG = 512;
const SHORT = 288;
const PIXELS = LONG * SHORT;
const SAMPLES = 2048; // more than the 547 stereo frames of a tick
const RECORD_SIZE = 12;

// The numbers below are the core's: see game/types.blood and bc_set and bc_news in game/main.blood.
const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, OK: 16, BACK: 32, PAUSE: 64, UNDO: 128, MUTE: 256 };
const SET = { TALL: 0, CALM: 1, MUTED: 2, HANDS: 3, LEAVE: 4 };
const HANDS = { KEYS: 0, PAD: 1, TOUCH: 2 };
const NEWS = { SAVED: 1, MUTED: 2, PAUSED: 8, TITLE: 16 };

const KEYS = {
  ArrowUp: BTN.UP, KeyW: BTN.UP, ArrowDown: BTN.DOWN, KeyS: BTN.DOWN,
  ArrowLeft: BTN.LEFT, KeyA: BTN.LEFT, ArrowRight: BTN.RIGHT, KeyD: BTN.RIGHT,
  Enter: BTN.OK, NumpadEnter: BTN.OK, Space: BTN.OK, Escape: BTN.BACK, KeyP: BTN.PAUSE,
  KeyU: BTN.UNDO, KeyZ: BTN.UNDO, Backspace: BTN.UNDO, KeyM: BTN.MUTE,
};
const PAD_BUTTONS = { 0: BTN.OK, 1: BTN.BACK, 2: BTN.UNDO, 9: BTN.PAUSE, 12: BTN.UP, 13: BTN.DOWN, 14: BTN.LEFT, 15: BTN.RIGHT };

const EMBEDDED = new URLSearchParams(location.search).has('embed');
const STORE = 'lf_arcade_blood_count_';
// In the arcade, its sound button and M in the game are one setting.
const MUTE_KEY = EMBEDDED ? 'lf_arcade_mute' : `${STORE}muted`;

const stage = document.getElementById('stage');
const canvas = document.getElementById('game');
const message = document.getElementById('message');
const screen = canvas.getContext('2d', { alpha: false });
const small = document.createElement('canvas'); // the picture at its own size
const sound = new Sound();
const pacer = new FramePacer();

let core = null;
let news = 0;
let isTall = false;
let hands = HANDS.KEYS;
let held = 0; // buttons down on the keyboard
let taps = 0; // buttons that went down since the last tick, so that a quick press is never lost
let padHeld = 0;
let isAway = false;

// ---------------------------------------------------------------------------
// What is kept between visits. A private window may refuse; the game plays on without it.
// ---------------------------------------------------------------------------

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function keep(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* it lasts until the page closes */ }
}

function readRecord() {
  try {
    const words = JSON.parse(read(`${STORE}record`));
    return Array.isArray(words) && words.length === RECORD_SIZE && words.every(Number.isInteger) ? words : null;
  } catch {
    return null;
  }
}

function saveAll() {
  const words = core.record();
  keep(`${STORE}record`, JSON.stringify(words));
  // One number for the arcade's shelf: all the best wins together.
  keep(`${STORE}total`, words.slice(2, 10).reduce((sum, best) => sum + best, 0));
  keep(MUTE_KEY, news & NEWS.MUTED ? '1' : '0');
}

// ---------------------------------------------------------------------------
// The core
// ---------------------------------------------------------------------------

async function loadCore() {
  const response = await fetch(new URL('./blood-count.wasm', import.meta.url));
  if (!response.ok) throw new Error(`blood-count.wasm: HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const x = instance.exports;
  x.__wasm_call_ctors?.();
  const picture = x.blood_alloc(PIXELS * 4, 16) >>> 0;
  const samples = x.blood_alloc(SAMPLES * 2, 16) >>> 0;
  const words = x.blood_alloc(RECORD_SIZE * 4, 16) >>> 0;
  const handle = x.bc_create(Math.floor(Math.random() * 2 ** 31));
  const wordsNow = () => new Uint32Array(x.memory.buffer, words, RECORD_SIZE);
  return {
    x,
    handle,
    set: (what, value) => x.bc_set(handle, what, Number(value)),
    news: () => x.bc_news(handle),
    /** One tick. Returns its sound as a view of the core's memory. */
    step(buttons, { x: px, y: py, isDown }) {
      const frames = x.bc_step(handle, buttons, px, py, Number(isDown), picture, PIXELS, samples, SAMPLES);
      return new Int16Array(x.memory.buffer, samples, frames * 2);
    },
    picture: () => new ImageData(new Uint8ClampedArray(x.memory.buffer, picture, PIXELS * 4), small.width, small.height),
    record() {
      x.bc_save(handle, words, RECORD_SIZE);
      return [...wordsNow()];
    },
    restore(record) {
      wordsNow().set(record);
      x.bc_load(handle, words, RECORD_SIZE);
    },
  };
}

// ---------------------------------------------------------------------------
// The picture
// ---------------------------------------------------------------------------

/** Turns the picture to whichever side makes it larger, and fits it to the window. */
function fit() {
  const style = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (w <= 0 || h <= 0) return;
  isTall = Math.min(w / SHORT, h / LONG) > Math.min(w / LONG, h / SHORT);
  [small.width, small.height] = isTall ? [SHORT, LONG] : [LONG, SHORT];
  core?.set(SET.TALL, isTall);
  const scale = Math.min(w / small.width, h / small.height);
  // Every pixel is first drawn as a whole number of screen pixels, and the browser takes the last bit off evenly.
  const whole = Math.max(1, Math.ceil(scale * devicePixelRatio - 0.02));
  canvas.width = small.width * whole;
  canvas.height = small.height * whole;
  canvas.style.width = `${small.width * scale}px`;
  canvas.style.height = `${small.height * scale}px`;
}

function show() {
  small.getContext('2d').putImageData(core.picture(), 0, 0);
  screen.imageSmoothingEnabled = false;
  screen.drawImage(small, 0, 0, canvas.width, canvas.height);
}

// ---------------------------------------------------------------------------
// Pointers. Every press and release is queued, and a tick takes one of them at the most.
// ---------------------------------------------------------------------------

const pointer = { x: -1, y: -1, isDown: false, id: null };
const waiting = [];

function point(event, isDown) {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor(((event.clientX - box.left) / box.width) * small.width);
  const y = Math.floor(((event.clientY - box.top) / box.height) * small.height);
  waiting.push({ x, y, isDown, isGone: event.pointerType !== 'mouse' && !isDown });
}

function nextPointer() {
  if (pointer.isGone) Object.assign(pointer, { x: -1, y: -1, isGone: false });
  while (waiting.length) {
    const next = waiting.shift();
    const isPress = next.isDown !== pointer.isDown;
    Object.assign(pointer, next);
    if (isPress) break;
  }
  return pointer;
}

function setHands(value) {
  if (hands === value) return;
  hands = value;
  core?.set(SET.HANDS, value);
}

stage.addEventListener('pointerdown', (event) => {
  sound.unlock();
  canvas.focus({ preventScroll: true });
  if (pointer.id !== null || event.button > 0) return; // one finger at a time
  pointer.id = event.pointerId;
  setHands(event.pointerType === 'mouse' ? HANDS.KEYS : HANDS.TOUCH);
  point(event, true);
  event.preventDefault();
});
addEventListener('pointermove', (event) => {
  if (pointer.id === null ? event.pointerType === 'mouse' : event.pointerId === pointer.id) point(event, pointer.id !== null);
});
for (const name of ['pointerup', 'pointercancel']) {
  addEventListener(name, (event) => {
    if (event.pointerId !== pointer.id) return;
    pointer.id = null;
    point(event, false);
    sound.unlock(); // on a phone the browser counts the end of a touch as the click
  });
}
document.documentElement.addEventListener('pointerleave', () => { if (pointer.id === null) waiting.push({ x: -1, y: -1, isDown: false }); });
stage.addEventListener('contextmenu', (event) => event.preventDefault());

// ---------------------------------------------------------------------------
// Keys and gamepads
// ---------------------------------------------------------------------------

addEventListener('keydown', (event) => {
  const button = KEYS[event.code];
  if (!button || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  if (event.repeat) return;
  sound.unlock();
  setHands(HANDS.KEYS);
  // In the arcade, Escape on the title or in a pause leaves the game.
  if (EMBEDDED && event.code === 'Escape' && news & (NEWS.TITLE | NEWS.PAUSED)) {
    parent.postMessage({ type: 'arcade:eject' }, '*');
    return;
  }
  held |= button;
  taps |= button;
});
addEventListener('keyup', (event) => { held &= ~(KEYS[event.code] ?? 0); });

function readPads() {
  let now = 0;
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad?.connected) continue;
    for (const [i, button] of Object.entries(PAD_BUTTONS)) if (pad.buttons[i]?.pressed) now |= button;
    const [x = 0, y = 0] = pad.axes;
    // The stick counts as one direction, the one it leans to most.
    if (Math.max(Math.abs(x), Math.abs(y)) > 0.55) {
      now |= Math.abs(x) > Math.abs(y) ? (x < 0 ? BTN.LEFT : BTN.RIGHT) : (y < 0 ? BTN.UP : BTN.DOWN);
    }
  }
  if (now & ~padHeld) setHands(HANDS.PAD);
  padHeld = now;
  return now;
}

// ---------------------------------------------------------------------------
// Coming and going
// ---------------------------------------------------------------------------

function leave() {
  isAway = true;
  held = 0;
  sound.setQuiet(true);
  core?.set(SET.LEAVE, 1);
}

function comeBack() {
  if (document.hidden) return;
  isAway = false;
  sound.setQuiet(false);
  pacer.restart();
}

addEventListener('blur', leave);
addEventListener('focus', comeBack);
document.addEventListener('visibilitychange', () => (document.hidden ? leave() : comeBack()));
addEventListener('gamepaddisconnected', () => { if (hands === HANDS.PAD) core?.set(SET.LEAVE, 1); });

const calm = matchMedia('(prefers-reduced-motion: reduce)');
calm.addEventListener('change', () => core?.set(SET.CALM, calm.matches));
addEventListener('storage', (event) => { if (event.key === MUTE_KEY) core?.set(SET.MUTED, event.newValue === '1'); });
new ResizeObserver(() => {
  fit();
  if (core) show();
}).observe(stage);

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

function frame(now) {
  requestAnimationFrame(frame);
  const pads = readPads();
  const steps = pacer.steps(now);
  for (let i = 0; i < steps; i++) {
    const samples = core.step(held | taps | pads, nextPointer());
    taps = 0;
    sound.push(samples);
    news = core.news();
    if (news & NEWS.SAVED) saveAll();
  }
  if (steps > 0) show();
}

try {
  core = await loadCore();
  const record = readRecord();
  if (record) core.restore(record);
  core.set(SET.MUTED, read(MUTE_KEY) === '1');
  core.set(SET.CALM, calm.matches);
  if (matchMedia('(pointer: coarse)').matches) setHands(HANDS.TOUCH);
  fit();
  message.hidden = true;
  // For the browser test and for trying things in the console.
  window.__count = {
    get: (what) => core.x.bc_get(core.handle, what),
    button: (i) => core.x.bc_button(core.handle, i),
    square: (i) => core.x.bc_square(core.handle, i),
    advice: (mind) => core.x.bc_advice(core.handle, mind),
    mindOf: (who) => core.x.bc_mind(who),
    start: (foe) => core.x.bc_start(core.handle, foe),
    memory: () => core.x.memory.buffer.byteLength,
    news: () => news,
    sound: () => sound.state,
    isTall: () => isTall,
    isAway: () => isAway,
    /** Runs up to `most` ticks at once, until it is the player's turn or the match is over. */
    skip(most) {
      for (let i = 0; i < most && core.x.bc_get(core.handle, 0) === 2 && core.x.bc_get(core.handle, 1) !== 0; i++) {
        core.step(0, { x: -1, y: -1, isDown: false });
      }
    },
  };
  requestAnimationFrame(frame);
} catch (error) {
  console.error(error);
  message.hidden = false;
  message.textContent = `The candles will not light. ${error.message ?? error} Reload the page, or serve this folder over HTTP.`;
}
