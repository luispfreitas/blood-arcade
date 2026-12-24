#!/usr/bin/env node
// The parts of the page that need no browser: layout, stick, gamepads, pacing and the buffer in front of the speakers.
// Usage: node scripts/page-test.mjs   (no npm dependencies)
import { AudioFifo, SOURCE_RATE } from '../web/audio-fifo.js';
import { FramePacer } from '../web/frame-pacer.js';
import { Gamepads, PAD } from '../web/gamepad.js';
import { layOut } from '../web/layout.js';
import { BTN, Stick } from '../web/steer.js';

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// ── Layout ─────────────────────────────────────────────────────────────────
{
  const wrong = [];
  for (let w = 320; w <= 1400; w += 7) {
    for (let h = 230; h <= 1100; h += 7) {
      for (const dpr of [1, 1.5, 2, 2.625, 3]) {
        const at = layOut(w, h, true, dpr);
        const [right, bottom] = [w - at.left - at.width, h - at.top - at.height];
        const hasRoom = at.place === 'beside' ? Math.min(at.left, right) >= 103 : at.place === 'below' && bottom >= 207;
        const isInside = at.left >= 0 && at.top >= 0 && right >= -0.5 && bottom >= -0.5;
        if (!hasRoom || !isInside || Math.abs(at.width / at.height - 16 / 9) > 0.001) wrong.push([w, h, dpr]);
      }
    }
  }
  check('by touch the thumbs always have their room and the picture is whole', !wrong.length, wrong.slice(0, 3).join(' | '));
  const [desk, tall, sharp] = [layOut(1280, 720, false, 1), layOut(700, 900, false, 1), layOut(1040, 640, false, 1)];
  check('without touch the picture fills the page', desk.width === 1280 && tall.width === 700 && desk.place === 'alone');
  check('it keeps to whole pixels where that costs little', sharp.width === 1024);
}

// ── Stick ──────────────────────────────────────────────────────────────────
{
  const { UP, DOWN, LEFT, RIGHT } = BTN;
  const ways = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];
  const at = (stick, degrees, far = 1) => stick.steer(far * Math.cos((degrees * Math.PI) / 180), far * Math.sin((degrees * Math.PI) / 180));
  check('a stick goes eight ways', ways.every((way, i) => at(new Stick(), i * 45) === way));
  check('a worn stick at rest does nothing', at(new Stick(), 30, 0.2) === 0);
  const stick = new Stick();
  const first = at(stick, 0);
  check('it does not flicker on a border', [22, 24, 21, 25, 23].every((d) => at(stick, d) === first) && at(stick, 40) !== first);
  check('it lets go in the middle', at(stick, 40, 0.1) === 0);
}

// ── Gamepads ───────────────────────────────────────────────────────────────
{
  const pad = (pressed = [], axes = [0, 0], more = {}) => ({
    id: 'a', index: 0, connected: true, mapping: 'standard', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), ...more,
  });
  let pads = new Gamepads();
  pads.read([pad()]);
  let look = pads.read([pad([PAD.BOTTOM])]);
  check('the bottom button leaps', look.held === BTN.LUNGE && look.fresh.has(PAD.BOTTOM) && look.isUsed);
  look = pads.read([pad([PAD.BOTTOM])]);
  check('a held button is fresh once', look.held === BTN.LUNGE && !look.fresh.size);
  look = pads.read([pad([12], [1, 0])]);
  check('the d-pad and the stick add up', look.held === (BTN.UP | BTN.RIGHT));
  pads.release();
  look = pads.read([pad([PAD.BOTTOM], [1, 0])]);
  check('what was held while away does not count', look.held === 0 && !look.fresh.size);
  pads.read([pad()]);
  look = pads.read([pad([PAD.BOTTOM], [1, 0])]);
  check('and counts again once it was let go', look.held === (BTN.LUNGE | BTN.RIGHT));
  check('a pad that goes away is noticed', pads.read([null]).isLost && !pads.isConnected);
  pads = new Gamepads();
  pads.read([pad([], [0, 0], { mapping: '' })]);
  look = pads.read([pad([3], [1, 0], { mapping: '' })]);
  check('an unknown pad does not play', look.held === 0 && pads.isUnknown);
}

// ── Pacing: a steady speed on any display ──────────────────────────────────
{
  const uneven = [];
  let worst = 0;
  for (const hz of [30, 50, 59.94, 60, 75, 90, 119.88, 120, 144, 165, 240]) {
    for (const round of [0, 1]) {
      for (let run = 0; run < 5; run++) {
        const pacer = new FramePacer();
        const start = 1000 + random() * 1000;
        const steps = Array.from({ length: Math.round(hz * 30) + 1 }, (_, i) => {
          const now = start + (i * 1000) / hz + (random() - 0.5) * 0.1;
          return pacer.steps(round ? Math.round(now) : now);
        }).slice(1);
        const perFrame = 60 / Math.round(hz);
        const isEven = steps.slice(Math.round(hz * 3)).every((n) => n === Math.floor(perFrame + 1e-9) || n === Math.ceil(perFrame - 1e-9));
        if (!isEven) uneven.push(hz);
        worst = Math.max(worst, Math.abs(steps.reduce((sum, n) => sum + n) / (steps.length * 60 / hz) - 1));
      }
    }
  }
  check('the steps fall evenly on displays of 30 to 240 Hz', !uneven.length, uneven.join());
  check('and the day keeps its speed', worst < 0.003, `within ${(worst * 100).toFixed(2)}%`);
  const pacer = new FramePacer();
  for (let i = 0; i < 100; i++) pacer.steps(1000 + (i * 1000) / 60);
  const caughtUp = pacer.steps(12000);
  pacer.restart();
  check('a stall catches up five steps at most, and time away is forgotten', caughtUp === 5 && pacer.steps(90000) === 0);
}

// ── The sound buffer: a pure tone must come out as one ─────────────────────
const TONE = 220;
const SECONDS = 20;
/** leaves: the player is away for 2 of every 6 seconds. */
function playTone({ block = 704, rate = SOURCE_RATE, fps = 60, drift = 0, leaves = false }) {
  const isAway = (time) => leaves && time % 6 > 4;
  const fifo = new AudioFifo(rate);
  const pacer = new FramePacer();
  let [sent, carry, nextFrame] = [0, 0, 0];
  const out = [];
  const waits = [];
  for (let now = 0; now < SECONDS; now += (block / rate) * (1 + drift)) {
    fifo.quiet = isAway(now);
    while (nextFrame <= now) {
      for (let steps = pacer.steps(nextFrame * 1000); steps > 0; steps--) {
        carry += SOURCE_RATE;
        const pairs = Math.floor(carry / 60);
        carry %= 60;
        const samples = new Int16Array(pairs * 2);
        for (let i = 0; i < pairs; i++, sent++) samples[i * 2] = samples[i * 2 + 1] = Math.round(10000 * Math.sin((2 * Math.PI * TONE * sent) / SOURCE_RATE));
        fifo.push(samples);
      }
      nextFrame += Math.max(0.001, 1 / fps + (random() - 0.5) * 0.004);
    }
    if (now > 1 && !fifo.quiet) waits.push((fifo.write - fifo.read) / SOURCE_RATE);
    for (let done = 0; done < block; done += 128) {
      const left = new Float32Array(Math.min(128, block - done));
      fifo.pull(left, new Float32Array(left.length));
      out.push(...left);
    }
  }
  // A clean sine obeys x[n+1] = 2cos(w)x[n] - x[n-1]. Anything else is a click, a gap or a dip.
  const k = 2 * Math.cos((2 * Math.PI * TONE) / rate);
  let [glitches, clean] = [0, Infinity];
  for (let i = rate; i < out.length - 1; i++, clean++) {
    const time = (i / rate) * (1 + drift);
    const isSilent = out[i] === 0 && out[i - 1] === 0;
    const isChanging = isAway(time) !== isAway(time - 0.12);
    if ((isSilent === isAway(time) || isChanging) && Math.abs(out[i + 1] - k * out[i] + out[i - 1]) <= 0.003) continue;
    if (isChanging) continue;
    if (clean > 200) glitches++;
    clean = 0;
  }
  waits.sort((a, b) => a - b);
  return { glitches: glitches + fifo.underruns, wait: Math.round(1000 * waits[waits.length >> 1]) };
}
for (const [name, timing] of [
  ['small blocks', { block: 128 }], ['large blocks', { block: 1408 }], ['a 48 kHz device', { block: 1024, rate: 48000 }],
  ['a 144 Hz display', { fps: 144 }], ['a device clock that is 0.1% off', { drift: -0.001 }], ['a player who comes and goes', { leaves: true }],
]) {
  const { glitches, wait } = playTone(timing);
  check(`the sound is clean with ${name}`, glitches === 0 && wait < 120, `${glitches} glitches, ${wait} ms behind`);
}
process.exit(failures ? 1 : 0);
