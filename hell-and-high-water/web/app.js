/* Hell & High Water: the page round the wasm core.
 *
 * The core (./hell-and-high-water.wasm, written in Blood) is the whole game: the valley, the rules, the picture, the
 * menus and the sound. This page
 *   - steps it 60 times a second, whatever the display does (frame-pacer.js),
 *   - copies its picture to a canvas and hands its samples to the audio device,
 *   - passes on keys, touch and gamepads as one number of button bits,
 *   - pauses the night and goes silent when the player leaves,
 *   - keeps the best points of every valley, the sound setting and the last valley on this device.
 */

import { AudioFifo } from './audio-fifo.js';
import { FramePacer } from './frame-pacer.js';
import { Gamepads } from './gamepad.js';
import { layOutTouch } from './touch-layout.js';

const W = 512;
const H = 288;
const AUDIO_RATE = 32768;
const SAMPLES = 547 * 2; // the most that one tick makes

const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, DROP: 16, START: 32, PAUSE: 64, MUTE: 128 };
const KEYS = {
  ArrowUp: BTN.UP, KeyW: BTN.UP, ArrowDown: BTN.DOWN, KeyS: BTN.DOWN,
  ArrowLeft: BTN.LEFT, KeyA: BTN.LEFT, ArrowRight: BTN.RIGHT, KeyD: BTN.RIGHT,
  Space: BTN.DROP, KeyJ: BTN.DROP, KeyZ: BTN.DROP, KeyX: BTN.DROP,
  Enter: BTN.START, NumpadEnter: BTN.START, KeyP: BTN.PAUSE, Escape: BTN.PAUSE, KeyM: BTN.MUTE,
};
/* What hw_get answers: see game/main.blood. */
const GET = { PHASE: 0, CLOCK: 1, POINTS: 2, X: 6, Y: 7, WATER: 8, FIRES: 9, VALLEY: 14, MUTED: 15, ROW: 16, LESSON: 17, CALM: 18 };
const PHASE = { TITLE: 0, FLYING: 1, RAIN: 2, RESULT: 3, PAUSED: 4 };
const CONTROL = { KEYS: 0, TOUCH: 1, PAD: 2 };
const VALLEYS = 99;

/* ?embed=1: site-adapter.js shows the game inside the arcade, which has its own frame and sound button. */
const EMBED = new URLSearchParams(location.search).has('embed');
if (EMBED) document.documentElement.dataset.embed = '1';

const el = (id) => document.getElementById(id);
const els = {
  stage: el('stage'), screen: el('screen'), canvas: el('game'), note: el('note'), best: el('best'), pause: el('pause'), sound: el('sound'),
  dpad: el('dpad'), drop: el('drop'), touchPause: el('touch-pause'), pads: el('pads'),
};

// ---------------------------------------------------------------------------
// What is kept on this device
// ---------------------------------------------------------------------------

const PREFIX = 'lf_arcade_hell_and_high_water_';
/* In the arcade, its sound button and the one in the game are one setting. */
const MUTE_KEY = EMBED ? 'lf_arcade_mute' : `${PREFIX}muted`;

function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function keep(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* a private window: it lasts until the page closes */ }
}

function recallBests() {
  try {
    const kept = JSON.parse(recall(`${PREFIX}valleys`) || '{}');
    return new Map(Object.entries(kept).map(([valley, points]) => [Number(valley), Number(points)]).filter(([v, p]) => v >= 1 && v <= VALLEYS && p > 0));
  } catch { return new Map(); }
}

const bests = recallBests();

// ---------------------------------------------------------------------------
// Sound: the core makes it, the page only plays it. Browsers allow it from the first key or touch on.
// ---------------------------------------------------------------------------

class Speaker {
  constructor() {
    this.context = null;
    this.send = null; // takes samples, or a boolean for silence
    this.isQuiet = false;
  }

  /** Call from a key, a click or a touch. */
  unlock() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try { this.context = new Context({ sampleRate: AUDIO_RATE, latencyHint: 'interactive' }); } catch { this.context = new Context(); }
      this.open().catch(() => this.openOld());
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  async open() {
    await this.context.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
    const node = new AudioWorkletNode(this.context, 'hw-audio', { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(this.context.destination);
    this.send = (message) => node.port.postMessage(message, message.buffer ? [message.buffer] : []);
    this.send(this.isQuiet);
  }

  /** For browsers without an AudioWorklet, and pages without https. */
  openOld() {
    if (!this.context.createScriptProcessor) return;
    const node = this.context.createScriptProcessor(1024, 1, 2);
    const fifo = new AudioFifo(this.context.sampleRate);
    fifo.quiet = this.isQuiet;
    node.onaudioprocess = ({ outputBuffer }) => fifo.pull(outputBuffer.getChannelData(0), outputBuffer.getChannelData(1));
    node.connect(this.context.destination);
    this.node = node; // or it may be collected while it plays
    this.send = (message) => {
      if (message.buffer) fifo.push(message);
      else fifo.quiet = message;
    };
  }

  play(samples) {
    if (this.send) this.send(samples);
  }

  quiet(isQuiet) {
    this.isQuiet = isQuiet;
    if (this.send) this.send(isQuiet);
  }
}

const speaker = new Speaker();

// ---------------------------------------------------------------------------
// The core
// ---------------------------------------------------------------------------

let core = null;

async function loadCore() {
  const response = await fetch(new URL('./hell-and-high-water.wasm', import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`The game file could not be loaded (HTTP ${response.status}).`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const x = instance.exports;
  x.__wasm_call_ctors?.();
  const handle = x.hw_create();
  const picture = x.blood_alloc(W * H * 4, 16) >>> 0;
  const sound = x.blood_alloc(SAMPLES * 2, 16) >>> 0;
  const image = new ImageData(W, H);
  const canvas = els.canvas.getContext('2d', { alpha: false });
  const kept = Number(recall(`${PREFIX}valley`));
  x.hw_reset(handle, kept >= 1 && kept <= VALLEYS ? kept : 1);
  for (const [valley, points] of bests) x.hw_set_best(handle, valley, points);
  return {
    get: (what) => x.hw_get(handle, what),
    best: (valley) => x.hw_best(handle, valley),
    hash: () => BigInt.asUintN(64, x.hw_state_hash(handle)).toString(16),
    pause: () => x.hw_pause(handle),
    setMuted: (is) => x.hw_set_muted(handle, is ? 1 : 0),
    setCalm: (is) => x.hw_set_reduced_motion(handle, is ? 1 : 0),
    setControl: (control) => x.hw_set_control(handle, control),
    step(buttons) {
      const pairs = x.hw_step(handle, buttons, sound, SAMPLES);
      speaker.play(new Int16Array(x.memory.buffer, sound, pairs * 2).slice());
    },
    draw() {
      x.hw_draw(handle, picture, W * H);
      image.data.set(new Uint8ClampedArray(x.memory.buffer, picture, W * H * 4));
      canvas.putImageData(image, 0, 0);
    },
  };
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

const keys = new Set();
const pads = new Gamepads();
let taps = 0; // pressed since the last tick, so that even the shortest press counts for one
let thumbs = 0; // held on the touch screen
let control = matchMedia('(pointer: coarse)').matches ? CONTROL.TOUCH : CONTROL.KEYS;
let isAway = false;

const isMenu = () => [PHASE.TITLE, PHASE.RESULT, PHASE.PAUSED].includes(core.get(GET.PHASE));

function buttons() {
  let mask = taps | thumbs | pads.mask();
  for (const code of keys) mask |= KEYS[code];
  taps = 0;
  return mask;
}

function useControl(now) {
  if (control === now) return;
  control = now;
  core?.setControl(control);
}

/** A real key, click or touch: the player is here, and the browser allows sound. */
function wake() {
  comeBack();
  speaker.unlock();
}

function onKeyDown(event) {
  const bit = KEYS[event.code];
  if (!bit || event.ctrlKey || event.metaKey || event.altKey) return;
  // A button of the page that has the focus keeps Enter and Space for itself.
  if (event.target.closest?.('button, a') && (event.code === 'Enter' || event.code === 'Space')) return;
  event.preventDefault();
  if (event.repeat) return;
  const wasAway = isAway;
  wake();
  if (wasAway && bit === BTN.PAUSE) return; // the night is paused already: this would go on with it
  useControl(CONTROL.KEYS);
  if (EMBED && event.code === 'Escape' && core && [PHASE.TITLE, PHASE.PAUSED].includes(core.get(GET.PHASE))) {
    window.parent.postMessage({ type: 'arcade:eject' }, '*'); // Escape pauses, and once more goes back to the arcade
    return;
  }
  keys.add(event.code);
  taps |= bit;
}

function onKeyUp(event) {
  keys.delete(event.code);
}

/* One thumb steers the whole d-pad: eight directions round its middle. */
const WAYS = [BTN.RIGHT, BTN.RIGHT | BTN.DOWN, BTN.DOWN, BTN.DOWN | BTN.LEFT, BTN.LEFT, BTN.LEFT | BTN.UP, BTN.UP, BTN.UP | BTN.RIGHT];
const ARROWS = BTN.UP | BTN.DOWN | BTN.LEFT | BTN.RIGHT;
let steering = null;

function steer(event) {
  const box = els.dpad.getBoundingClientRect();
  const x = event.clientX - box.left - box.width / 2;
  const y = event.clientY - box.top - box.height / 2;
  const way = Math.hypot(x, y) < box.width * 0.1 ? 0 : WAYS[Math.round(Math.atan2(y, x) / (Math.PI / 4)) & 7];
  taps |= way & ~thumbs;
  thumbs = (thumbs & ~ARROWS) | way;
  showThumbs();
}

function showThumbs() {
  for (const arrow of els.dpad.children) arrow.classList.toggle('is-down', (thumbs & BTN[arrow.dataset.way]) !== 0);
  els.drop.classList.toggle('is-down', (thumbs & BTN.DROP) !== 0);
}

function bindTouch() {
  const letGo = (event) => {
    if (event.pointerId !== steering) return;
    steering = null;
    thumbs &= ~ARROWS;
    showThumbs();
  };
  els.dpad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    steering = event.pointerId;
    els.dpad.setPointerCapture(event.pointerId); // the thumb may leave the pad
    useControl(CONTROL.TOUCH);
    steer(event);
  });
  els.dpad.addEventListener('pointermove', (event) => { if (event.pointerId === steering) steer(event); });
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture']) els.dpad.addEventListener(kind, letGo);

  els.drop.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    els.drop.setPointerCapture(event.pointerId);
    useControl(CONTROL.TOUCH);
    thumbs |= BTN.DROP;
    taps |= BTN.DROP;
    showThumbs();
  });
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    els.drop.addEventListener(kind, () => { thumbs &= ~BTN.DROP; showThumbs(); });
  }
  els.touchPause.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    useControl(CONTROL.TOUCH);
    taps |= BTN.PAUSE;
  });
  // A tap must not open a menu, select text or zoom.
  for (const kind of ['contextmenu', 'selectstart', 'gesturestart', 'dblclick']) els.stage.addEventListener(kind, (event) => event.preventDefault());
}

function readPads() {
  let list = [];
  try { list = navigator.getGamepads(); } catch { /* the page round this one may forbid them */ }
  if (isAway || !list.length) return;
  if (pads.read(list, isMenu())) {
    useControl(CONTROL.PAD);
    if (navigator.userActivation?.hasBeenActive) speaker.unlock(); // a pad alone does not allow sound in every browser
  }
  const words = pads.connected ? 'Gamepad: stick to fly, any button to drop, Start to pause' : pads.unknown ? 'This browser does not know your gamepad' : '';
  if (els.pads.textContent !== words) els.pads.textContent = words;
}

// ---------------------------------------------------------------------------
// Leaving and coming back
// ---------------------------------------------------------------------------

function leave() {
  keys.clear();
  pads.release();
  thumbs = 0;
  taps = 0;
  steering = null;
  showThumbs();
  isAway = true;
  core?.pause();
  speaker.quiet(true);
}

function comeBack() {
  if (!isAway) return;
  isAway = false;
  speaker.quiet(false);
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const touchScreen = matchMedia('(pointer: coarse), (hover: none)');

function fit() {
  const root = document.documentElement;
  root.toggleAttribute('data-touch', touchScreen.matches);
  const style = els.screen.style;
  if (touchScreen.matches) {
    const it = layOutTouch(els.stage.clientWidth, els.stage.clientHeight);
    root.style.setProperty('--arrow', `${it.arrow}px`);
    Object.assign(style, { left: `${it.left}px`, top: `${it.top}px`, width: `${it.width}px`, height: `${it.height}px` });
    return;
  }
  // Whole screen pixels for every pixel of the picture if that costs little room, and as large as fits otherwise.
  const ratio = Math.max(1, devicePixelRatio || 1);
  const room = EMBED ? innerHeight : Math.max(200, innerHeight - els.stage.getBoundingClientRect().top - scrollY - 16);
  const free = Math.min(els.stage.clientWidth, (room * W) / H);
  const whole = (Math.floor((free * ratio) / W) * W) / ratio;
  const width = whole >= free * 0.86 ? whole : free;
  Object.assign(style, { left: '', top: '', width: `${width}px`, height: `${(width * H) / W}px` });
}

let shown = '';

/** The header, and what is kept, follow the core. */
function follow() {
  const phase = core.get(GET.PHASE);
  const isMuted = core.get(GET.MUTED) === 1;
  const valley = core.get(GET.VALLEY);
  const isLesson = core.get(GET.LESSON) !== 0;
  const now = `${phase} ${isMuted} ${valley} ${isLesson}`;
  if (now === shown) return;
  shown = now;
  keep(MUTE_KEY, isMuted ? '1' : '0');
  if (!isLesson) keep(`${PREFIX}valley`, valley);
  const best = core.best(valley);
  if (phase === PHASE.RESULT && best > (bests.get(valley) || 0)) {
    bests.set(valley, best);
    keep(`${PREFIX}valleys`, JSON.stringify(Object.fromEntries(bests)));
    keep(`${PREFIX}best`, Math.max(...bests.values()));
  }
  els.best.textContent = bests.size ? `Best: ${Math.max(...bests.values()).toLocaleString('en-US')}` : 'No night flown yet';
  els.sound.textContent = isMuted ? 'Sound off' : 'Sound on';
  els.pause.textContent = phase === PHASE.PAUSED ? 'Go on' : 'Pause';
  els.pause.disabled = ![PHASE.FLYING, PHASE.RAIN, PHASE.PAUSED].includes(phase);
}

function fail(error) {
  els.note.textContent = `${error?.message || error} Serve this folder over HTTP and load the page again.`;
  els.note.hidden = false;
  document.documentElement.dataset.error = '1';
  console.error(error);
}

const pacer = new FramePacer();

function frame(now) {
  if (document.hidden) {
    pacer.restart();
    requestAnimationFrame(frame);
    return;
  }
  try {
    readPads();
    const steps = pacer.steps(now);
    for (let i = 0; i < steps; i++) core.step(buttons());
    if (steps) {
      core.draw();
      follow();
    }
    requestAnimationFrame(frame);
  } catch (error) {
    fail(error);
  }
}

async function start() {
  fit();
  bindTouch();
  addEventListener('resize', fit);
  touchScreen.addEventListener('change', fit);
  document.fonts?.ready.then(fit);
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('pointerdown', wake, true);
  addEventListener('pointerup', wake, true); // some browsers count only the end of a touch
  addEventListener('blur', leave);
  addEventListener('focus', comeBack);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else if (document.hasFocus()) comeBack(); });
  addEventListener('pagehide', leave);
  const press = (button, bit) => button.addEventListener('click', (event) => {
    taps |= bit;
    if (event.detail) button.blur(); // hands Space and Enter back to the game
  });
  press(els.pause, BTN.PAUSE);
  press(els.sound, BTN.MUTE);

  core = await loadCore();
  core.setMuted(recall(MUTE_KEY) === '1');
  core.setControl(control);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  core.setCalm(calm.matches);
  calm.addEventListener('change', () => core.setCalm(calm.matches));
  addEventListener('storage', (event) => { if (event.key === MUTE_KEY) core.setMuted(event.newValue === '1'); });

  core.step(0);
  core.draw();
  follow();
  els.note.hidden = true;
  /* For the tests and the curious. It only reads. */
  window.__hw = { get: (name) => core.get(GET[name]), hash: core.hash, audio: () => speaker.context?.state ?? 'none', ready: true };
  requestAnimationFrame(frame);
}

start().catch(fail);
