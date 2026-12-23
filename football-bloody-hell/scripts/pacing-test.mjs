// Pacing test for web/frame-pacer.js: feeds it the frame times of steady displays, with timer jitter and
// coarse timers, and checks that the game steps fall evenly and at the right speed. Plain Node, no
// dependencies. scripts/audio-test.mjs checks that the sound keeps up with the same pacer.
//
// Usage: node scripts/pacing-test.mjs

import { FramePacer } from '../web/frame-pacer.js';

const SECONDS = 60;
const SETTLE = 3; // the pattern may still move along by a frame while the pacer finds its place
const LONG = 10; // patterns this long leave a 1 ms timer no room for error, so they may also be uneven until then
const PHASES = 25; // each case runs from this many different moments within a display frame
const MAX_DRIFT = 0.002; // audio-fifo.js follows 0.3%, and the device clock needs some of that

/* repeat: after how many frames the pattern of steps starts over on such a display. */
const DISPLAYS = [
  { hz: 30, repeat: 1 },
  { hz: 50, repeat: 5 },
  { hz: 59.94, repeat: 1 },
  { hz: 60, repeat: 1 },
  { hz: 75, repeat: 5 },
  { hz: 90, repeat: 3 },
  { hz: 119.88, repeat: 2 },
  { hz: 120, repeat: 2 },
  { hz: 144, repeat: 12 },
  { hz: 165, repeat: 11 },
  { hz: 240, repeat: 4 },
];
const TIMERS = [
  ['0.05 ms jitter', { jitter: 0.05 }],
  ['1 ms timer', { jitter: 0.05, round: 1 }],
];

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

function play(hz, { jitter, round = 0 }) {
  const pacer = new FramePacer();
  const start = 1000 + random() * 1000;
  const steps = [];
  for (let i = 0; i <= hz * SECONDS; i++) {
    const now = start + (i * 1000) / hz + (random() - 0.5) * 2 * jitter;
    steps.push(pacer.steps(round ? Math.round(now / round) * round : now));
  }
  return steps.slice(1); // the first frame only sets the clock
}

/** Frames that run more or fewer steps than an even spread allows, over any stretch of up to `repeat` frames. */
function countUneven(steps, hz, repeat) {
  const perFrame = 60 / Math.round(hz);
  let uneven = 0;
  for (let length = 1; length <= repeat; length++) {
    const low = Math.floor(length * perFrame + 1e-9);
    const high = Math.ceil(length * perFrame - 1e-9);
    let sum = 0;
    for (let i = 0; i < steps.length; i++) {
      sum += steps[i] - (i >= length ? steps[i - length] : 0);
      if (i >= length - 1 && (sum < low || sum > high)) uneven++;
    }
  }
  return uneven;
}

let failed = 0;
function report(ok, name, detail) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(28)} ${detail}`);
}

for (const { hz, repeat } of DISPLAYS) {
  for (const [timer, options] of TIMERS) {
    let uneven = 0;
    let changed = 0;
    let drift = 0;
    for (let phase = 0; phase < PHASES; phase++) {
      const steps = play(hz, options);
      const settled = Math.round(hz * SETTLE);
      uneven += countUneven(repeat < LONG ? steps : steps.slice(settled), hz, repeat);
      for (let i = settled + repeat; i < steps.length; i++) if (steps[i] !== steps[i - repeat]) changed++;
      const speed = steps.reduce((sum, n) => sum + n, 0) / ((steps.length * 60) / hz);
      drift = Math.max(drift, Math.abs(speed - 1));
    }
    report(
      uneven === 0 && changed === 0 && drift <= MAX_DRIFT,
      `${hz} Hz, ${timer}`,
      `uneven=${uneven} pattern changes=${changed} speed within ${(drift * 100).toFixed(2)}%`,
    );
  }
}

// Displays that are not steady: no pattern to keep, but the game must stay with real time.
const UNSTEADY = [
  ['60 Hz, 2% missed frames', () => (random() < 0.02 ? 2000 : 1000) / 60],
  ['60 to 120 Hz every 5 s', (time) => 1000 / (Math.floor(time / 5000) % 2 ? 120 : 60)],
  ['variable, 48 to 144 Hz', (time) => 1000 / (96 + 48 * Math.sin(time / 2000))],
];
for (const [name, frameLength] of UNSTEADY) {
  const pacer = new FramePacer();
  pacer.steps(0);
  let furthest = 0;
  for (let time = 0, done = 0; time < SECONDS * 1000; ) {
    time += frameLength(time);
    done += pacer.steps(Math.round(time));
    furthest = Math.max(furthest, Math.abs(done - (time * 60) / 1000));
  }
  report(furthest < 6, name, `never more than ${furthest.toFixed(1)} steps from real time`);
}

// A stall catches up at most five steps, then play goes on at one step per frame.
for (const [name, stall, most] of [['one missed frame', 1000 / 60, 2], ['a 100 ms stall', 100, 5], ['a 10 s stall', 10000, 5]]) {
  const pacer = new FramePacer();
  let now = 1000;
  const frame = (dt) => pacer.steps((now += dt));
  for (let i = 0; i < 300; i++) frame(1000 / 60);
  const caughtUp = frame(1000 / 60 + stall);
  const after = Array.from({ length: 300 }, () => frame(1000 / 60));
  report(caughtUp === most && after.every((n) => n === 1), name, `${caughtUp} steps at once, then ${Math.min(...after)}-${Math.max(...after)} per frame`);
}

// Returning to the tab: the page restarts the pacer, and the time away is forgotten.
const pacer = new FramePacer();
pacer.steps(1000);
pacer.steps(1017);
pacer.restart();
const back = pacer.steps(60000);
report(back === 0, 'back from a hidden tab', `${back} steps in the first frame`);

console.log(`PACING TEST RESULT: ${failed ? 'FAIL' : 'PASS'}`);
process.exitCode = failed ? 1 : 0;
