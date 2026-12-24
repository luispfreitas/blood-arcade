/* Bloody Noon: the page round the wasm core.
 *
 * The core (./bloody-noon.wasm) owns the day: the town, the shadows, the rules and the picture. This page
 * steps it 60 times a second, copies its picture to the canvas, passes on keys and gamepads, writes the words
 * and makes the sounds. The sounds are a stand-in: in the finished game they belong in the core.
 */

const W = 512;
const H = 288;
const PIXELS = W * H;
const TICK_MS = 1000 / 60;
const DAY_TICKS = 7200;
const BEST_KEY = 'lf_arcade_bloody_noon_best';

const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, LUNGE: 16 };
const KEYS = {
  ArrowUp: BTN.UP, KeyW: BTN.UP, ArrowDown: BTN.DOWN, KeyS: BTN.DOWN,
  ArrowLeft: BTN.LEFT, KeyA: BTN.LEFT, ArrowRight: BTN.RIGHT, KeyD: BTN.RIGHT,
  Space: BTN.LUNGE, KeyJ: BTN.LUNGE, KeyZ: BTN.LUNGE,
};
// What bn_get and bn_step answer: see game/main.blood and the EV_* bits in game/types.blood.
const GET = { PHASE: 0, TICK: 1, HEAT: 3, SCORE: 4, CHAIN: 5, BITES: 6, EXPOSURE: 7, X: 8, Y: 9, BURNED: 12, DARING: 13, HIDE: 14 };
const PHASE = { DAY: 0, NIGHT: 2 };
const EVENT = { BITE: 2, LUNGE: 1, SCREAM: 4, NOON: 8, ASH: 16, NIGHT: 32, DARING: 64 };

const el = (id) => document.getElementById(id);
const canvas = el('game').getContext('2d');

let core = null;
let state = 'title'; // title, play, paused, over
let seed = Math.floor(Math.random() * 100000);
let held = 0;
let padHeld = 0;
let due = 0;
let lastFrame = 0;
let overAt = 0;
let flashUntil = 0;
let best = readBest();

// ---------------------------------------------------------------------------
// The core
// ---------------------------------------------------------------------------

async function loadCore() {
  const response = await fetch(new URL('./bloody-noon.wasm', import.meta.url));
  if (!response.ok) throw new Error(`bloody-noon.wasm: HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const x = instance.exports;
  x.__wasm_call_ctors?.();
  const alloc = (bytes) => x.blood_alloc(bytes, 16) >>> 0;
  const [base, mat, tall] = [alloc(PIXELS), alloc(PIXELS), alloc(PIXELS)];
  const [shade, frame] = [alloc(PIXELS * 4), alloc(PIXELS * 4)];
  const handle = x.bn_create();
  return {
    get: (what) => x.bn_get(handle, what),
    reset: (town) => x.bn_reset(handle, town, base, PIXELS, mat, PIXELS),
    step: (buttons) => x.bn_step(handle, buttons, base, PIXELS, tall, PIXELS, shade, PIXELS),
    picture() {
      x.bn_draw(handle, tall, PIXELS, mat, PIXELS, shade, PIXELS, frame, PIXELS);
      return new ImageData(new Uint8ClampedArray(x.memory.buffer, frame, PIXELS * 4), W, H);
    },
  };
}

function newDay(town) {
  seed = town;
  due = 0;
  overAt = 0;
  core.reset(seed);
  core.step(0); // casts the first shadows
}

// ---------------------------------------------------------------------------
// Title, pause and result
// ---------------------------------------------------------------------------

function showPanel(title, lines, button) {
  el('title').textContent = title;
  el('text').replaceChildren(...lines.map((line) => Object.assign(document.createElement('p'), { textContent: line })));
  el('go').textContent = button;
  el('panel').hidden = false;
}

function play(town) {
  startSound();
  newDay(town);
  state = 'play';
  el('panel').hidden = true;
}

function pause() {
  if (state !== 'play' || overAt) return;
  state = 'paused';
  held = 0;
  showPanel('PAUSED', ['The sun waits.'], 'Go on (Enter)');
}

function confirm() {
  if (!core) return;
  if (state === 'title') play(seed);
  else if (state === 'over') play(seed + 1);
  else if (state === 'paused') {
    state = 'play';
    el('panel').hidden = true;
  }
}

function showResult() {
  const score = core.get(GET.SCORE);
  const bites = core.get(GET.BITES);
  const isBest = score > best;
  if (isBest) saveBest(score);
  const time = hourOf(core.get(GET.TICK));
  const isAlive = core.get(GET.PHASE) === PHASE.NIGHT;
  const end = isAlive ? 'You saw the sun go down. Points doubled.'
    : core.get(GET.BURNED) ? `The sun got you at ${time}.` : `You starved at ${time}.`;
  state = 'over';
  showPanel(isAlive ? 'SUNSET!' : 'ASH', [
    end,
    `${score} points, ${bites} ${bites === 1 ? 'bite' : 'bites'}, ${core.get(GET.DARING)} in broad daylight.`,
    isBest ? 'New best.' : `Best: ${best}.`,
    'Enter: new town. R: same town again.',
  ], 'New town (Enter)');
}

function readBest() {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
}

function saveBest(score) {
  best = score;
  try { localStorage.setItem(BEST_KEY, String(score)); } catch { /* private window: it lasts until the page closes */ }
}

/** The day runs from six to six. */
function hourOf(tick) {
  const minutes = Math.floor((tick / DAY_TICKS) * 720);
  return `${String(6 + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function flash(words) {
  el('flash').textContent = words;
  flashUntil = performance.now() + 1500;
}

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

let audio = null;
let sizzle = null;
let isMuted = false;

function startSound() {
  if (audio) {
    audio.resume();
    return;
  }
  audio = new AudioContext();
  const noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const source = new AudioBufferSourceNode(audio, { buffer: noise, loop: true });
  const filter = new BiquadFilterNode(audio, { type: 'highpass', frequency: 2600 });
  sizzle = new GainNode(audio, { gain: 0 });
  source.connect(filter).connect(sizzle).connect(audio.destination);
  source.start();
}

function tone(from, to, seconds, volume, type, delay = 0) {
  if (!audio || isMuted) return;
  const start = audio.currentTime + delay;
  const oscillator = new OscillatorNode(audio, { type });
  const gain = new GainNode(audio);
  oscillator.frequency.setValueAtTime(from, start);
  oscillator.frequency.exponentialRampToValueAtTime(to, start + seconds);
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + seconds);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + seconds);
}

function hear(events) {
  if (events & EVENT.LUNGE) tone(260, 520, 0.09, 0.05, 'square');
  if (events & EVENT.BITE) {
    tone(190, 60, 0.2, 0.16, 'sawtooth');
    tone(90, 45, 0.25, 0.2, 'sine');
  }
  if (events & EVENT.SCREAM) {
    tone(900, 1500, 0.16, 0.035, 'triangle', 0.05);
    tone(760, 1200, 0.2, 0.03, 'triangle', 0.1);
  }
  if (events & EVENT.DARING) tone(1050, 1580, 0.14, 0.05, 'square', 0.06);
  if (events & EVENT.NOON) for (let i = 0; i < 4; i++) tone(523, 515, 1.1, 0.09, 'triangle', i * 0.32);
  if (events & EVENT.ASH) tone(400, 30, 1.1, 0.16, 'sawtooth');
  if (events & EVENT.NIGHT) [392, 494, 587, 784].forEach((f, i) => tone(f, f, 0.7, 0.07, 'triangle', i * 0.16));
}

/** The hiss that says how fast the vampire is burning. */
function setSizzle() {
  if (!sizzle) return;
  const isBurning = state === 'play' && !isMuted && core.get(GET.PHASE) === PHASE.DAY;
  const level = isBurning ? (core.get(GET.EXPOSURE) / 1000) * (0.015 + (0.09 * core.get(GET.HEAT)) / 1000) : 0;
  sizzle.gain.setTargetAtTime(level, audio.currentTime, 0.04);
}

// ---------------------------------------------------------------------------
// Keys and gamepads
// ---------------------------------------------------------------------------

addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // Space on the button presses it, as on any page.
  if (KEYS[event.code] && !(event.code === 'Space' && event.target === el('go') && !el('panel').hidden)) {
    held |= KEYS[event.code];
    event.preventDefault();
  }
  if (event.repeat) return;
  if (event.code === 'Enter') {
    confirm();
    event.preventDefault();
  } else if (event.code === 'KeyR' && (state === 'over' || state === 'paused')) play(seed);
  else if (event.code === 'KeyP' || event.code === 'Escape') state === 'paused' ? confirm() : pause();
  else if (event.code === 'KeyM') isMuted = !isMuted;
});
addEventListener('keyup', (event) => { held &= ~(KEYS[event.code] ?? 0); });
addEventListener('blur', pause);
el('go').addEventListener('click', confirm);

/** The buttons the gamepads hold. Start pauses, and the bottom button confirms outside play. */
function readPads() {
  const MENU = 32;
  let now = 0;
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad) continue;
    const [x = 0, y = 0] = pad.axes;
    const isDown = (i) => pad.buttons[i]?.pressed;
    if (y < -0.4 || isDown(12)) now |= BTN.UP;
    if (y > 0.4 || isDown(13)) now |= BTN.DOWN;
    if (x < -0.4 || isDown(14)) now |= BTN.LEFT;
    if (x > 0.4 || isDown(15)) now |= BTN.RIGHT;
    if (isDown(0) || isDown(1) || isDown(2)) now |= BTN.LUNGE;
    if (isDown(9) || (isDown(0) && state !== 'play')) now |= MENU;
  }
  if (now & MENU && !(padHeld & MENU)) state === 'play' ? pause() : confirm();
  padHeld = now;
  return now & ~MENU;
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

function tick(buttons, now) {
  const events = core.step(buttons);
  if (state !== 'play') return;
  hear(events);
  if (events & EVENT.NOON) flash('NOON');
  if (events & EVENT.DARING) flash('BROAD DAYLIGHT');
  // The end can be watched for a moment before the result covers it.
  if (events & (EVENT.ASH | EVENT.NIGHT)) overAt = now + 900;
}

function frame(now) {
  const buttons = held | readPads();
  if (state === 'play' || state === 'over') {
    due += Math.min(now - lastFrame, 100);
    for (; due >= TICK_MS; due -= TICK_MS) tick(state === 'play' ? buttons : 0, now);
  }
  lastFrame = now;
  if (overAt && now > overAt) {
    overAt = 0;
    showResult();
  }
  setSizzle();
  canvas.putImageData(core.picture(), 0, 0);
  const chain = core.get(GET.CHAIN);
  el('chain').textContent = chain > 1 ? `x${chain}` : '';
  el('chain').classList.toggle('waits', core.get(GET.HIDE) > 0);
  el('hour').textContent = hourOf(core.get(GET.TICK));
  el('score').textContent = core.get(GET.SCORE);
  if (now > flashUntil) el('flash').textContent = '';
  requestAnimationFrame(frame);
}

try {
  core = await loadCore();
  newDay(seed);
  // For the browser test and for trying things in the console.
  window.__noon = { get: core.get, GET, play, state: () => state };
  requestAnimationFrame(frame);
} catch (error) {
  showPanel('IT DID NOT START', [String(error), 'Serve this folder over HTTP and reload the page.'], 'Reload');
  el('go').addEventListener('click', () => location.reload());
}
