/* Sappers: the thin page round the Blood core (./sappers.wasm).
 *
 * The core is the whole game: rules, terrain, computer player, menus, picture and sound. This page runs it 60 times a
 * second, copies its picture to the canvas, plays the samples it makes, passes on what is pressed, pauses it when the
 * player leaves, and keeps the few numbers that should be there next time.
 */

import { FramePacer } from './frame-pacer.js';
import { BTN, Keys, Pads } from './keys.js';
import { Sound } from './sound.js';
import { Touch, layOut } from './touch.js';

const W = 512;
const H = 288;
const PIXELS = W * H;
const SOUND_SAMPLES = 547 * 2; // the most that one tick makes, stereo

/* What sp_get, sp_set and sp_device mean by their numbers: see game/main.blood. */
const GET = { MODE: 7, PAUSED: 8, MUTED: 9, LEVEL: 10, STREAK: 32, BEST: 35 };
const SET = { MUTED: 0, CALM: 1, LEVEL: 2, STREAK: 3, BEST: 6 };
const MODE = { TITLE: 0, TWO: 2 };
const DEVICE = { KEYS: 0, PAD: 1, TOUCH: 2 };
const LEVELS = ['easy', 'normal', 'hard'];

const isEmbedded = new URLSearchParams(location.search).has('embed'); // in the arcade page, by site-adapter.js
const root = document.documentElement;
const el = (id) => document.getElementById(id);
const canvas = el('game');
const context = canvas.getContext('2d', { alpha: false });

const sound = new Sound();
const keys = new Keys();
const pads = new Pads();
const touch = new Touch(el('touch'));
const pacer = new FramePacer();

let core = null;
let device = matchMedia('(pointer: coarse)').matches ? DEVICE.TOUCH : DEVICE.KEYS; // what player 1 used last; at first a guess
let isAway = false;
let shownDevices = '';
let wasPlaying = null;

// ---------------------------------------------------------------------------
// The core
// ---------------------------------------------------------------------------

async function loadCore() {
  const response = await fetch(new URL('./sappers.wasm', import.meta.url));
  if (!response.ok) throw new Error(`sappers.wasm: HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const x = instance.exports;
  x.__wasm_call_ctors?.();
  const alloc = (bytes) => x.blood_alloc(bytes, 16) >>> 0;
  const [cells, back, frame, samples] = [alloc(PIXELS), alloc(PIXELS), alloc(PIXELS * 4), alloc(SOUND_SAMPLES * 2)];
  const handle = x.sp_create();
  return {
    open: (seed) => x.sp_open(handle, seed, cells, PIXELS, back, PIXELS),
    /** Runs a tick and returns its samples. */
    step(buttons) {
      const frames = x.sp_step(handle, buttons, cells, PIXELS, back, PIXELS, samples, SOUND_SAMPLES);
      return new Int16Array(x.memory.buffer, samples, frames * 2).slice();
    },
    picture() {
      x.sp_draw(handle, cells, PIXELS, back, PIXELS, frame, PIXELS);
      return new ImageData(new Uint8ClampedArray(x.memory.buffer, frame, PIXELS * 4), W, H);
    },
    get: (what) => x.sp_get(handle, what),
    set: (what, value) => x.sp_set(handle, what, value),
    miner: (who, what) => x.sp_miner(handle, who, what),
    setDevice: (who, which) => x.sp_device(handle, who, which),
    pause: () => x.sp_pause(handle),
    tap: (px, py) => x.sp_tap(handle, px, py),
  };
}

// ---------------------------------------------------------------------------
// What is kept for next time
// ---------------------------------------------------------------------------

/* In the arcade its sound button and M in the game are one setting, kept under the arcade's name. */
const MUTE_KEY = isEmbedded ? 'lf_arcade_mute' : 'lf_arcade_sappers_muted';
const storeName = (name) => `lf_arcade_sappers_${name}`;

function readNumber(key) {
  try { return Math.max(0, Math.min(1e6, Math.floor(Number(localStorage.getItem(key))) || 0)); } catch { return 0; }
}

function keep(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* a private window: it lasts until the page closes */ }
}

const kept = [
  { key: MUTE_KEY, get: GET.MUTED, set: SET.MUTED },
  { key: storeName('level'), get: GET.LEVEL, set: SET.LEVEL },
  ...LEVELS.flatMap((level, i) => [
    { key: storeName(`streak_${level}`), get: GET.STREAK + i, set: SET.STREAK + i },
    { key: storeName(`best_${level}`), get: GET.BEST + i, set: SET.BEST + i },
  ]),
];

function recall() {
  for (const item of kept) {
    item.value = readNumber(item.key);
    core.set(item.set, item.value);
  }
}

/** Keeps what has changed in the core. The arcade page shows best_streak on the game's card. */
function remember() {
  for (const item of kept) {
    const value = core.get(item.get);
    if (value === item.value) continue;
    item.value = value;
    keep(item.key, value);
    if (item.get >= GET.BEST) keep(storeName('best_streak'), Math.max(...LEVELS.map((_, i) => core.get(GET.BEST + i))));
  }
}

// ---------------------------------------------------------------------------
// Keys, gamepads and touch
// ---------------------------------------------------------------------------

const isTwo = () => core.get(GET.MODE) === MODE.TWO;
const isInMatch = () => core.get(GET.MODE) !== MODE.TITLE;

function use(which) {
  if (device === which) return;
  device = which;
  fit();
}

addEventListener('keydown', (event) => {
  const wasAway = isAway;
  comeBack();
  if (!core || event.ctrlKey || event.metaKey || event.altKey || !Keys.has(event.code)) return;
  // Enter and Space on a button of the page press that button.
  if (event.target instanceof HTMLButtonElement && (event.code === 'Enter' || event.code === 'Space')) return;
  event.preventDefault();
  // P or Escape just after leaving would go on instead of pausing.
  if (event.repeat || (wasAway && (event.code === 'KeyP' || event.code === 'Escape'))) return;
  if (isEmbedded && event.code === 'Escape' && (!isInMatch() || core.get(GET.PAUSED))) {
    parent.postMessage({ type: 'arcade:eject' }, '*'); // Escape pauses, and once more goes back to the arcade
    return;
  }
  sound.unlock();
  use(DEVICE.KEYS);
  keys.press(event.code);
});
addEventListener('keyup', (event) => keys.release(event.code));

/** A finger or the mouse on a line of a menu. */
canvas.addEventListener('pointerup', (event) => {
  const box = canvas.getBoundingClientRect();
  core?.tap(Math.floor(((event.clientX - box.left) / box.width) * W), Math.floor(((event.clientY - box.top) / box.height) * H));
});
addEventListener('pointerdown', (event) => {
  comeBack();
  sound.unlock();
  if (event.pointerType === 'touch') use(DEVICE.TOUCH);
});
// iOS lets sound start only when a finger goes up again.
addEventListener('pointerup', () => sound.unlock());
addEventListener('contextmenu', (event) => { if (device === DEVICE.TOUCH) event.preventDefault(); });

/* The buttons of the page. A key would do the same, so it goes in as one. */
function pageButton(id, code) {
  el(id).addEventListener('click', (event) => {
    keys.taps.add(code);
    event.currentTarget.blur(); // or else Space would press it again
  });
}
pageButton('pause', 'KeyP');
pageButton('mute', 'KeyM');
pageButton('touch-pause', 'KeyP');
pageButton('touch-mute', 'KeyM');

function readPads() {
  if (isAway || !document.hasFocus()) {
    pads.clear();
    return;
  }
  let list = [];
  try { list = navigator.getGamepads(); } catch { /* the page round this one may forbid them */ }
  if (!pads.read(list)) return;
  if (navigator.userActivation?.hasBeenActive) sound.unlock();
  if (!isTwo() && device !== DEVICE.PAD) use(DEVICE.PAD);
}
addEventListener('gamepaddisconnected', (event) => { if (pads.lost(event.gamepad.index)) core?.pause(); });

/** Tells the core what each player has in hand, so that its texts name the right buttons. */
function showDevices() {
  const seats = pads.seats().map((index) => index !== undefined);
  const rest = device === DEVICE.TOUCH ? DEVICE.TOUCH : DEVICE.KEYS;
  const devices = isTwo() ? [seats[0] ? DEVICE.PAD : rest, seats[1] ? DEVICE.PAD : DEVICE.KEYS] : [device, DEVICE.KEYS];
  if (devices.join() === shownDevices) return;
  shownDevices = devices.join();
  devices.forEach((which, who) => core.setDevice(who, which));
}

// ---------------------------------------------------------------------------
// Leaving and coming back
// ---------------------------------------------------------------------------

function leave() {
  isAway = true;
  keys.clear();
  touch.clear();
  pads.clear();
  core?.pause();
  sound.setQuiet(true);
}

function comeBack() {
  if (!isAway) return;
  isAway = false;
  sound.setQuiet(false);
  pacer.restart();
}

addEventListener('blur', leave);
addEventListener('focus', comeBack);
addEventListener('pagehide', leave);
document.addEventListener('visibilitychange', () => (document.hidden ? leave() : comeBack()));

const calm = matchMedia('(prefers-reduced-motion: reduce)');
calm.addEventListener('change', () => core?.set(SET.CALM, calm.matches ? 1 : 0));
// The arcade's sound button, or the same game in another tab.
addEventListener('storage', (event) => {
  if (event.key === MUTE_KEY) core?.set(SET.MUTED, event.newValue === '1' ? 1 : 0);
});

// ---------------------------------------------------------------------------
// The picture
// ---------------------------------------------------------------------------

/** Whole screen pixels for each pixel of the picture, if that costs little of its size. */
function crisp(width) {
  const scale = (width * devicePixelRatio) / W;
  const whole = Math.floor(scale);
  return whole >= 1 && whole / scale > 0.86 ? (whole * W) / devicePixelRatio : width;
}

function fit() {
  const isTouch = device === DEVICE.TOUCH;
  root.dataset.device = ['keys', 'pad', 'touch'][device];
  const box = el('stage').getBoundingClientRect();
  if (isTouch) {
    const plan = layOut(box.width, box.height);
    root.dataset.place = plan.place;
    root.style.setProperty('--pad', `${plan.pad}px`);
    canvas.style.width = `${crisp(plan.width)}px`;
  } else {
    delete root.dataset.place;
    canvas.style.width = `${crisp(Math.min(box.width, (box.height * W) / H))}px`;
  }
}
new ResizeObserver(fit).observe(el('stage'));

/** The page's own words and buttons, when something about them has changed. */
function showPage() {
  const isMuted = core.get(GET.MUTED) === 1;
  const isPaused = core.get(GET.PAUSED) === 1;
  const now = `${isMuted} ${isPaused} ${isInMatch()} ${pads.isStrange}`;
  if (now === wasPlaying) return;
  wasPlaying = now;
  for (const id of ['mute', 'touch-mute']) {
    el(id).textContent = isMuted ? 'Sound off' : 'Sound on';
    el(id).setAttribute('aria-pressed', String(isMuted));
  }
  for (const id of ['pause', 'touch-pause']) {
    el(id).textContent = isPaused ? 'Go on' : 'Pause';
    el(id).hidden = !isInMatch();
  }
  el('note').hidden = !pads.isStrange;
}

function frame(now) {
  requestAnimationFrame(frame);
  readPads();
  const steps = pacer.steps(now);
  for (let i = 0; i < steps; i++) {
    showDevices();
    const two = isTwo();
    sound.push(core.step(keys.take(two) | pads.take(two) | touch.take()));
  }
  if (steps === 0) return;
  context.putImageData(core.picture(), 0, 0);
  remember();
  showPage();
}

try {
  core = await loadCore();
  recall();
  core.set(SET.CALM, calm.matches ? 1 : 0);
  core.open(crypto.getRandomValues(new Uint32Array(1))[0]);
  if (isEmbedded) root.dataset.embed = '';
  fit();
  // For the browser test and for trying things in the console.
  window.__sappers = { get: core.get, miner: core.miner, sound: () => sound.state, layOut };
  requestAnimationFrame(frame);
} catch (error) {
  el('trouble').hidden = false;
  el('trouble').textContent = `The game did not start: ${error.message ?? error}. Serve this folder over HTTP and reload the page.`;
}
