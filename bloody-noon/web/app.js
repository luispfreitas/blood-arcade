/* Bloody Noon: the page round the wasm core.
 *
 * The core (./bloody-noon.wasm) owns the day: the town, the shadows, the rules, the picture and the sound. This page
 * steps it 60 times a second, copies its picture to the canvas and its sound to the speakers, passes on keys, thumbs
 * and gamepads, and writes the words. Everything it writes names the controls that the player has in hand.
 *
 * ?embed=1 is for an arcade page (see site-adapter.js). Then the sound setting is the arcade's, and Escape goes back
 * to the arcade from everywhere but play, where it pauses.
 */

import { FramePacer } from './frame-pacer.js';
import { Gamepads, PAD } from './gamepad.js';
import { layOut } from './layout.js';
import { Speakers } from './sound.js';
import { BTN, Stick } from './steer.js';

const W = 512;
const H = 288;
const PIXELS = W * H;
const AUDIO_SAMPLES = 1100; // room for one tick of stereo
const DAY_TICKS = 7200;
const CHAIN_TICKS = 420;

const IS_EMBEDDED = new URLSearchParams(location.search).has('embed');
const BEST_KEY = 'lf_arcade_bloody_noon_best';
const LEARNED_KEY = 'lf_arcade_bloody_noon_learned';
// In an arcade page its sound button and M in the game are one setting.
const MUTED_KEY = IS_EMBEDDED ? 'lf_arcade_mute' : 'lf_arcade_bloody_noon_muted';

const KEYS = {
  ArrowUp: BTN.UP, KeyW: BTN.UP, ArrowDown: BTN.DOWN, KeyS: BTN.DOWN,
  ArrowLeft: BTN.LEFT, KeyA: BTN.LEFT, ArrowRight: BTN.RIGHT, KeyD: BTN.RIGHT,
  Space: BTN.LUNGE, KeyJ: BTN.LUNGE, KeyZ: BTN.LUNGE,
};
// What bn_get and bn_step answer: see game/main.blood and the EV_* bits in game/types.blood.
const GET = {
  PHASE: 0, TICK: 1, BLOOD: 2, HEAT: 3, SCORE: 4, CHAIN: 5, BITES: 6, EXPOSURE: 7, X: 8, Y: 9, DRINK: 11, BURNED: 12,
  DARING: 13, HIDE: 14, CHAIN_LEFT: 15, FULL: 16,
};
const PHASE = { DAY: 0, NIGHT: 2 };
const EVENT = { NOON: 8, ASH: 16, NIGHT: 32, DARING: 64 };
const SCREEN = { title: 0, play: 1, paused: 2, over: 3 }; // what bn_sound calls the states

const END_TICKS = 60; // the end can be watched before the result covers it
const HOLD_TICKS = 40; // the result ignores buttons this long
const FLASH_TICKS = 90;
const TITLE_DAY_TICKS = 1800; // the title shows a whole day in half a minute

const el = (id) => document.getElementById(id);
const canvas = el('game').getContext('2d', { alpha: false });
const pacer = new FramePacer();
const pads = new Gamepads();
const speakers = new Speakers();
const coarse = matchMedia('(pointer: coarse), (hover: none)');
const stillness = matchMedia('(prefers-reduced-motion: reduce)');

let core = null;
let state = 'title'; // title, play, paused, over
let stateTicks = 0; // since it began
let seed = Math.floor(Math.random() * 100000);
let hand = coarse.matches ? 'touch' : 'keys'; // what the player used last: keys, pad or touch
let endIn = 0;
let flashLeft = 0;
let isDirty = true; // there is a new picture to show

const keysDown = new Set();
let taps = 0; // buttons pressed since the last tick: a press that is already over still counts for one
let padHeld = 0;
let thumbs = { way: 0, leap: 0 };
let isLeapBlocked = false; // the press that started the day is not a leap

let isAway = false; // the player left this window, tab or frame
let isUsed = false; // they pressed or touched something here, so it is in use even if it never had the focus
let isWatchingPads = true; // once at the start, and for as long as one is connected

const saved = {
  read(key) { try { return localStorage.getItem(key); } catch { return null; } },
  write(key, value) { try { localStorage.setItem(key, value); } catch { /* a private window: it lasts until the page closes */ } },
};
let best = Number(saved.read(BEST_KEY)) || 0;
let isMuted = saved.read(MUTED_KEY) === '1';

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
  const [shade, frame, audio] = [alloc(PIXELS * 4), alloc(PIXELS * 4), alloc(AUDIO_SAMPLES * 2)];
  const handle = x.bn_create();
  const pixels = () => new Uint8ClampedArray(x.memory.buffer, frame, PIXELS * 4);
  return {
    get: (what) => x.bn_get(handle, what),
    reset: (town) => x.bn_reset(handle, town, base, PIXELS, mat, PIXELS),
    step: (buttons) => x.bn_step(handle, buttons, base, PIXELS, tall, PIXELS, shade, PIXELS),
    idle: (tick) => x.bn_idle(handle, tick, base, PIXELS, tall, PIXELS, shade, PIXELS),
    reduceMotion: (on) => x.bn_set_reduced_motion(handle, on ? 1 : 0),
    /** A copy of the next tick of sound. */
    sound: (screen) => new Int16Array(x.memory.buffer, audio, x.bn_sound(handle, screen, audio, AUDIO_SAMPLES) * 2).slice(),
    picture() {
      x.bn_draw(handle, tall, PIXELS, mat, PIXELS, shade, PIXELS, frame, PIXELS);
      return new ImageData(pixels(), W, H);
    },
    icon(which) {
      x.bn_icon(which, frame, PIXELS);
      const small = Object.assign(document.createElement('canvas'), { width: 20, height: 16, ariaHidden: 'true' });
      small.getContext('2d').putImageData(new ImageData(pixels(), W, H), 0, 0);
      return small;
    },
  };
}

// ---------------------------------------------------------------------------
// Words for what the player has in hand
// ---------------------------------------------------------------------------

const MOVE = { keys: 'Arrows or WASD', pad: 'Left stick or d-pad', touch: 'Left thumb' };
const LEAP = { keys: 'Space', pad: 'Bottom button', touch: 'LEAP' };

/** Puts `**bold**` text into an element. */
function write(element, text) {
  element.replaceChildren(...text.split('**').map((part, i) => (i % 2 ? Object.assign(document.createElement('b'), { textContent: part }) : part)));
  return element;
}

const line = (text, className = '') => write(Object.assign(document.createElement('p'), { className }), text);

function rules() {
  const list = document.createElement('ul');
  for (const [icon, text] of [
    [0, '**Shade is safe.** The sun burns, slowly at first. Hunger never stops.'],
    [1, '**Bite people.** It feeds you and cools you down, even in the sun.'],
    [2, '**Then hide** until your white cloak is red again, or the next bite is worth little.'],
  ]) {
    const item = document.createElement('li');
    item.append(core.icon(icon), write(document.createElement('span'), text));
    list.append(item);
  }
  return list;
}

const controls = () => line(`Move: **${MOVE[hand]}** · Leap and bite: **${LEAP[hand]}**`);
const points = (n) => n.toLocaleString('en-US');
const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the title, the pause and the result say. */
const PANELS = {
  title: () => ({
    title: 'BLOODY NOON',
    text: [line('You are a vampire. It is morning. Last until sunset.'), rules(), controls()],
    go: 'Start',
    foot: [best ? `Best: **${points(best)}**` : '', hand === 'touch' && document.documentElement.dataset.place === 'below' ? 'The picture is larger with the phone on its side.' : ''],
  }),
  paused: () => ({
    title: 'PAUSED',
    text: [line(`It is ${hourOf(core.get(GET.TICK))} and the sun waits. You have ${points(core.get(GET.SCORE))} points.`), controls()],
    go: 'Go on',
    again: 'Start this town again',
    foot: [],
  }),
  over: () => {
    const [score, bites, full, daring] = [GET.SCORE, GET.BITES, GET.FULL, GET.DARING].map(core.get);
    const isAlive = core.get(GET.PHASE) === PHASE.NIGHT;
    const time = hourOf(core.get(GET.TICK));
    const end = isAlive ? 'You saw the sun go down. Points doubled.' : core.get(GET.BURNED) ? `The sun got you at ${time}.` : `You starved at ${time}.`;
    return {
      title: isAlive ? 'SUNSET!' : 'ASH',
      text: [
        line(end),
        line(`${points(score)} points`, 'big'),
        line(bites ? `${counted(bites, 'bite')}, ${full} with a red cloak, ${daring} in broad daylight.` : 'You bit nobody.'),
        ...(isNewBest ? [line('Your best day yet!', 'best')] : best ? [line(`Best: ${points(best)}`)] : []),
        ...(bites > 3 && full * 2 < bites ? [line('Most of your bites were in a **white cloak**. Hide until it is red: a bite is worth far more then.')] : []),
      ],
      go: 'New town',
      again: 'Same town again',
      foot: [],
    };
  },
};
const PRESS = { go: { keys: 'Enter', pad: 'bottom button' }, again: { keys: 'R', pad: 'left button' }, sound: { keys: 'M' } };

function button(name, text) {
  const press = PRESS[name][hand];
  el(name).textContent = press ? `${text} (${press})` : text;
  el(name).hidden = !text;
}

function showPanel() {
  el('panel').hidden = state === 'play';
  if (state === 'play') return;
  const { title, text, go, again = '', foot } = PANELS[state]();
  el('title').textContent = title;
  // The first O of NOON is the sun, and a day that ends well is written in its colour.
  if (state === 'title') el('title').innerHTML = 'BLOODY N<i>O</i>ON';
  el('title').classList.toggle('sunny', title === 'SUNSET!');
  el('text').replaceChildren(...text);
  button('go', go);
  button('again', again);
  if (IS_EMBEDDED && hand === 'keys') foot.push('Esc: back to the cartridges');
  const lines = foot.filter(Boolean);
  write(el('foot'), lines.join(' · '));
  el('foot').hidden = !lines.length;
  showSound();
}

// ---------------------------------------------------------------------------
// Title, play, pause and result
// ---------------------------------------------------------------------------

let isNewBest = false;

function enter(next) {
  state = next;
  stateTicks = 0;
  isDirty = true;
  thumbs = { way: 0, leap: 0 };
  taps = 0;
  isLeapBlocked = true;
  document.documentElement.dataset.state = state;
  showPanel();
}

function play(town) {
  seed = town;
  endIn = 0;
  core.reset(seed);
  core.step(0); // casts the first shadows
  el('flash').textContent = '';
  flashLeft = 0;
  hint = from = null;
  walked = 0;
  enter('play');
}

function pause() {
  if (state !== 'play' || endIn) return;
  letGo();
  enter('paused');
}

/** The result is new, and what the player presses now was meant for the day. */
const isStillLeaping = () => state === 'over' && stateTicks < HOLD_TICKS;

/** The large button: start, go on or a new town. */
function goOn() {
  if (!core || isStillLeaping()) return;
  if (state === 'title') play(seed);
  else if (state === 'over') play(seed + 1);
  else if (state === 'paused') enter('play');
}

function playAgain() {
  if (state === 'paused' || (state === 'over' && !isStillLeaping())) play(seed);
}

/** Escape pauses, and once more goes back to the cartridges. On a page of its own there is nowhere to go. */
function escape() {
  if (state === 'play') pause();
  else if (IS_EMBEDDED) parent.postMessage({ type: 'arcade:eject' }, '*');
  else if (state === 'paused') goOn();
}

function showResult() {
  const score = core.get(GET.SCORE);
  isNewBest = score > best;
  if (isNewBest) {
    best = score;
    saved.write(BEST_KEY, String(score));
  }
  enter('over');
}

/** The day runs from six to six. */
function hourOf(tick) {
  const minutes = Math.floor((tick / DAY_TICKS) * 720);
  return `${String(6 + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function flash(words) {
  el('flash').textContent = words;
  flashLeft = FLASH_TICKS;
}

// ---------------------------------------------------------------------------
// Hints: each comes up when it is needed, until the player has done it once
// ---------------------------------------------------------------------------

const HINT_TICKS = 100; // the least time to read one
/* The first one that fits is shown. `when`: it is needed now. `done`: they did it; without it, being shown is enough. */
const HINTS = [
  { id: 'sun', when: (g) => g(GET.HEAT) > 250 && g(GET.EXPOSURE) > 300, done: (g) => g(GET.HEAT) === 0, say: () => '**The sun burns.** Get back into the shade.' },
  { id: 'hunger', when: (g) => g(GET.BLOOD) < 260, done: (g) => g(GET.BLOOD) > 400, say: () => '**You are starving.** Bite somebody, quickly.' },
  { id: 'cloak', when: (g) => g(GET.HIDE) > 0 && !g(GET.DRINK), done: (g) => g(GET.HIDE) === 0, say: () => '**White cloak:** wait in the shade until it is red again.' },
  { id: 'noon', when: (g) => g(GET.TICK) > DAY_TICKS * 0.44 && g(GET.TICK) < DAY_TICKS * 0.5, say: () => '**Noon is near.** Shade gets short. Keep behind a house or a parasol.' },
  { id: 'dusk', when: (g) => g(GET.TICK) > DAY_TICKS * 0.85, say: () => '**Hold on:** sunset doubles your points.' },
  { id: 'chain', when: (g) => g(GET.CHAIN) > 1, say: () => '**A chain:** each full bite in a row is worth more.' },
  { id: 'move', when: () => true, done: () => walked > 40, say: () => `**${MOVE[hand]}** to move. Stay in the shade.` },
  { id: 'bite', when: (g) => g(GET.TICK) > 60, done: (g) => g(GET.BITES) > 0, say: () => `Get close to somebody and leap: **${LEAP[hand]}**.` },
];
const learned = new Set((saved.read(LEARNED_KEY) ?? '').split(','));
let hint = null; // the one on the screen
let hintTicks = 0;
let walked = 0; // today, in pixels of the picture
let from = null; // where the vampire was on the last tick

function teach() {
  const here = [core.get(GET.X) / 16, core.get(GET.Y) / 16];
  if (from) walked += Math.hypot(here[0] - from[0], here[1] - from[1]);
  from = here;
  if (hint && ++hintTicks >= HINT_TICKS && (hint.done?.(core.get) ?? hintTicks > HINT_TICKS * 2)) {
    learned.add(hint.id);
    saved.write(LEARNED_KEY, [...learned].filter(Boolean).join());
    hint = null;
  }
  const next = HINTS.find((each) => !learned.has(each.id) && (each === hint || each.when(core.get)));
  if (next && next !== hint && (!hint || HINTS.indexOf(next) < HINTS.indexOf(hint))) {
    hint = next;
    hintTicks = 0;
  }
}

function showHint() {
  const text = state === 'play' && !endIn && hint ? hint.say() : '';
  if (el('hint').dataset.text !== text) {
    el('hint').dataset.text = text;
    write(el('hint'), text);
    el('hint').hidden = !text;
  }
  const y = core.get(GET.Y) / 16;
  if (y > H * 0.6) el('hint').classList.add('high');
  else if (y < H * 0.4) el('hint').classList.remove('high');
}

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

const EAR = '<svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M1 4h2l3-3v10L3 8H1z"/>';
const WAVES = '<path d="M7.5 3.5q2 2.5 0 5M9 2q3.5 4 0 8" fill="none" stroke="currentColor"/></svg>';
const CROSS = '<path d="M8 4l3 4M11 4L8 8" fill="none" stroke="currentColor"/></svg>';

function showSound() {
  // Not every browser takes a button on a gamepad for the gesture that sound needs.
  const words = isMuted ? 'Sound: off' : hand === 'pad' && !speakers.isOpen ? 'Click for sound' : 'Sound: on';
  button('sound', words);
  el('touch-sound').innerHTML = EAR + (isMuted ? CROSS : WAVES);
  el('touch-sound').ariaLabel = words;
  speakers.setQuiet(isMuted || isAway);
}

function setMuted(muted) {
  isMuted = muted;
  showSound();
}

function toggleSound() {
  setMuted(!isMuted);
  saved.write(MUTED_KEY, isMuted ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/** The player used this last, so the screens name it, and the thumbs get room or not. */
function takeUp(what) {
  if (hand === what) return;
  hand = what;
  if (what !== 'touch') thumbs = { way: 0, leap: 0 };
  place();
  if (core) showPanel();
}

function onKeyDown(event) {
  isUsed = true;
  speakers.unlock();
  comeBack();
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const { code } = event;
  // A button that has the focus is pressed with Enter and Space, as on any page.
  if (event.target instanceof HTMLButtonElement && (code === 'Enter' || code === 'NumpadEnter' || code === 'Space')) return;
  const button = KEYS[code];
  const isOurs = button || ['Enter', 'NumpadEnter', 'Escape', 'KeyP', 'KeyR', 'KeyM'].includes(code);
  if (!isOurs) return;
  event.preventDefault();
  if (button) keysDown.add(code);
  if (event.repeat) return;
  takeUp('keys');
  if (state === 'play') taps |= button ?? 0;
  if (code === 'Enter' || code === 'NumpadEnter' || (code === 'Space' && state !== 'play')) goOn();
  else if (code === 'KeyR') playAgain();
  else if (code === 'KeyP') state === 'paused' ? goOn() : pause();
  else if (code === 'Escape') escape();
  else if (code === 'KeyM') toggleSound();
}

// ---------------------------------------------------------------------------
// Thumbs
// ---------------------------------------------------------------------------

const REACH = 40; // how far a thumb goes for all the way, in CSS px
const stick = new Stick();
let steering = null; // the pointer on the left, and where its stick is centred

/* The stick is wherever the left thumb lands, and follows it when it goes further than its reach. */
function steer(event) {
  if (event.pointerId !== steering?.id) return;
  let [dx, dy] = [event.clientX - steering.x, event.clientY - steering.y];
  const far = Math.hypot(dx, dy);
  if (far > REACH) {
    steering.x += dx * (1 - REACH / far);
    steering.y += dy * (1 - REACH / far);
    dx *= REACH / far;
    dy *= REACH / far;
  }
  const way = stick.steer(dx / REACH, dy / REACH);
  thumbs.way = way;
  taps |= way;
  const area = el('steer').getBoundingClientRect();
  const look = { '--x': steering.x - area.left, '--y': steering.y - area.top, '--kx': dx, '--ky': dy };
  for (const [name, value] of Object.entries(look)) el('ring').style.setProperty(name, `${value}px`);
}

function stopSteering() {
  steering = null;
  stick.slice = null;
  thumbs.way = 0;
  el('ring').classList.remove('is-held');
  el('ring').removeAttribute('style');
}

function wireThumbs() {
  const left = el('steer');
  const right = el('leap');
  let leaping = null;
  const capture = (area, event) => { try { area.setPointerCapture(event.pointerId); } catch { /* it is gone already */ } };
  left.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    capture(left, event);
    stopSteering(); // the newest thumb takes over
    steering = { id: event.pointerId, x: event.clientX, y: event.clientY };
    el('ring').classList.add('is-held');
    steer(event);
  });
  left.addEventListener('pointermove', steer);
  right.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    capture(right, event);
    leaping = event.pointerId;
    thumbs.leap = BTN.LUNGE;
    if (state === 'play') taps |= BTN.LUNGE;
    right.classList.add('is-held');
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    left.addEventListener(type, (event) => { if (event.pointerId === steering?.id) stopSteering(); });
    right.addEventListener(type, (event) => {
      if (event.pointerId !== leaping) return;
      leaping = null;
      thumbs.leap = 0;
      right.classList.remove('is-held');
    });
  }
  el('touch').addEventListener('contextmenu', (event) => event.preventDefault());
}

// ---------------------------------------------------------------------------
// Gamepads
// ---------------------------------------------------------------------------

/* Browsers also report pads to a page without the focus, and to a frame while the player is busy elsewhere on its
 * page. So a pad only works while this page has the focus or has been used, and it never counts as coming back. */
function readPads() {
  if (!isWatchingPads) return;
  if (isAway || !(isUsed || document.hasFocus())) {
    pads.release();
    padHeld = 0;
    return;
  }
  let list = [];
  try { list = [...navigator.getGamepads()]; } catch { /* a page may forbid pads in its frames */ }
  const { held, fresh, isUsed: isPressed, isLost } = pads.read(list);
  padHeld = held;
  isWatchingPads = pads.isConnected;
  if (isLost && hand === 'pad') {
    takeUp(coarse.matches ? 'touch' : 'keys');
    pause();
  }
  if (pads.isUnknown) {
    pads.isUnknown = false;
    flash('THIS BROWSER DOES NOT KNOW YOUR GAMEPAD');
  }
  if (!isPressed) return;
  if (navigator.userActivation?.hasBeenActive) speakers.unlock(); // not every browser takes a pad for a gesture
  takeUp('pad');
  if (state === 'play') {
    if (fresh.has(PAD.START)) pause();
    else if ([PAD.BOTTOM, PAD.RIGHT, PAD.LEFT].some((each) => fresh.has(each))) taps |= BTN.LUNGE;
  } else if (fresh.has(PAD.BOTTOM) || fresh.has(PAD.START)) goOn();
  else if (fresh.has(PAD.LEFT)) playAgain();
}

// ---------------------------------------------------------------------------
// Leaving: the day pauses and the page goes quiet
// ---------------------------------------------------------------------------

function letGo() {
  keysDown.clear();
  stopSteering();
  thumbs.leap = 0;
  taps = 0;
}

/* Leaving is losing the focus, not being without it: played by touch in a frame, the page may never have had it. */
function leave() {
  isAway = true;
  letGo();
  pause();
  showSound();
}

function comeBack() {
  if (!isAway) return;
  isAway = false;
  showSound();
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

/** What the core gets this tick. */
function buttons() {
  let now = taps | padHeld | thumbs.way | thumbs.leap;
  for (const code of keysDown) now |= KEYS[code];
  taps = 0;
  if (isLeapBlocked && now & BTN.LUNGE) return now & ~BTN.LUNGE;
  isLeapBlocked = false;
  return now;
}

function tick() {
  stateTicks++;
  if (flashLeft && --flashLeft === 0) el('flash').textContent = '';
  if (state === 'title' && !stillness.matches) core.idle((stateTicks % TITLE_DAY_TICKS) * (DAY_TICKS / TITLE_DAY_TICKS));
  if (state === 'over') core.step(0);
  if (state === 'play') {
    const events = core.step(endIn ? 0 : buttons());
    if (!endIn) teach();
    if (events & EVENT.NOON) flash('NOON');
    if (events & EVENT.DARING) flash('BROAD DAYLIGHT');
    if (events & EVENT.NIGHT) flash('SUNSET: POINTS DOUBLED');
    if (events & (EVENT.ASH | EVENT.NIGHT)) endIn = END_TICKS;
    else if (endIn && --endIn === 0) showResult();
  }
  if (speakers.isOpen) speakers.push(core.sound(SCREEN[state]));
  if (state !== 'paused') isDirty = true;
}

function show() {
  isDirty = false;
  canvas.putImageData(core.picture(), 0, 0);
  const chain = core.get(GET.CHAIN);
  const isDay = state !== 'title';
  el('chain').textContent = isDay && chain > 1 ? `x${chain}` : '';
  el('chain').classList.toggle('waits', core.get(GET.HIDE) > 0);
  el('chain').style.setProperty('--left', (core.get(GET.CHAIN_LEFT) / CHAIN_TICKS).toFixed(2));
  el('hour').textContent = hourOf(core.get(GET.TICK));
  el('score').textContent = isDay ? points(core.get(GET.SCORE)) : '';
  const isBurning = state === 'play' && core.get(GET.PHASE) === PHASE.DAY && core.get(GET.EXPOSURE) > 150;
  el('heat').style.opacity = isBurning ? (0.15 + (0.75 * core.get(GET.HEAT)) / 1000).toFixed(2) : 0;
  showHint();
}

function frame(now) {
  requestAnimationFrame(frame);
  readPads();
  for (let steps = pacer.steps(now); steps > 0; steps--) tick();
  if (isDirty) show();
}

/** Puts the picture and the thumbs in their places. */
function place() {
  const page = el('page');
  const fit = layOut(page.clientWidth, page.clientHeight, hand === 'touch', window.devicePixelRatio || 1);
  const root = document.documentElement;
  const isNew = root.dataset.place !== fit.place;
  root.dataset.place = fit.place;
  root.style.setProperty('--side', `${Math.floor(Math.min(fit.left, page.clientWidth - fit.left - fit.width))}px`);
  root.style.setProperty('--end', `${fit.top + fit.height}px`);
  for (const side of ['left', 'top', 'width', 'height']) el('picture').style[side] = `${fit[side]}px`;
  if (isNew) stopSteering(); // the stick went away from under the thumb
  if (isNew && core) showPanel();
}

function wire() {
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', (event) => { keysDown.delete(event.code); });
  for (const [id, press] of [['go', goOn], ['again', playAgain], ['sound', pressSound], ['touch-sound', pressSound], ['touch-pause', pause]]) {
    el(id).addEventListener('click', (event) => {
      press();
      if (event.detail > 0) el(id).blur(); // gives Enter and Space back to the game
    });
  }
  wireThumbs();

  // Any press here means that the player is back: a touch in a frame does not bring the focus with it.
  let finger = hand;
  addEventListener('pointerdown', (event) => {
    isUsed = true;
    wokeSound = !speakers.isOpen;
    speakers.unlock();
    comeBack();
    finger = event.pointerType === 'mouse' ? 'keys' : 'touch';
    if (state === 'play') takeUp(finger);
  }, { capture: true });
  // Elsewhere only after the click, or the button would move away from under the finger.
  addEventListener('click', (event) => { if (event.detail > 0) takeUp(finger); });
  // A finger only allows sound when it lifts.
  for (const type of ['pointerup', 'touchend']) addEventListener(type, () => speakers.unlock(), { capture: true });
  addEventListener('blur', leave);
  addEventListener('focus', comeBack);
  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => {
    pacer.restart();
    if (document.hidden) leave();
    else if (document.hasFocus()) comeBack();
  });
  addEventListener('gamepadconnected', () => { isWatchingPads = true; });

  // The arcade's sound button. A browser tells every other page and frame of a site when a setting changes.
  addEventListener('storage', (event) => { if (event.key === MUTED_KEY) setMuted(event.newValue === '1'); });
  stillness.addEventListener('change', () => core?.reduceMotion(stillness.matches));
  addEventListener('resize', place);
  new ResizeObserver(place).observe(el('page'));
}

let wokeSound = false; // the last press is what allowed the sound
/** Turns the sound off or on, unless the button just asked for a click and got it. */
function pressSound() {
  if ((wokeSound && hand === 'pad') || isStillLeaping()) return;
  toggleSound();
}

function showError(error) {
  el('title').textContent = 'IT DID NOT START';
  el('text').replaceChildren(line(String(error)), line('Serve this folder over HTTP and reload the page.'));
  for (const id of ['go', 'again', 'sound', 'foot']) el(id).hidden = true;
}

wire();
place();
try {
  core = await loadCore();
  core.reduceMotion(stillness.matches);
  core.reset(seed);
  core.idle(0);
  showPanel();
  // For the browser test and for trying things in the console.
  window.__noon = { get: core.get, GET, play, state: () => state, hand: () => hand, learned, isSoundOpen: () => speakers.isOpen };
  requestAnimationFrame(frame);
} catch (error) {
  showError(error);
}
