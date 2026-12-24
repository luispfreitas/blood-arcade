// Playback test for web/audio-fifo.js: feeds a pure tone through the jitter buffer with realistic
// display and device timing, and counts audible glitches. In some cases the player leaves for 2 of every
// 6 seconds: that time must be silent. Plain Node, no dependencies, no sound.
//
// Usage: node scripts/audio-test.mjs

import { AudioFifo, SOURCE_RATE } from '../web/audio-fifo.js';
import { FramePacer } from '../web/frame-pacer.js';

const TONE = 220;
const SECONDS = 30;
const SETTLE = 1; // the first second includes the initial fade-in
const isAway = (time) => time % 6 > 4;

/**
 * block: frames the device takes at once; fps: display rate; jitter: display timing noise (s);
 * stall/stallEvery: a long display frame, every so many frames; drift: device clock error;
 * leaves: 'window' when the game goes on without the player, 'tab' when it stands still meanwhile.
 */
function play({ block, deviceRate = SOURCE_RATE, fps = 60, jitter = 0.003, stall = 0, stallEvery = 0, drift = 0, leaves = '' }) {
  const fifo = new AudioFifo(deviceRate);
  const pacer = new FramePacer();
  let seed = 1;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;
  let sent = 0;
  let carry = 0;
  const tick = () => {
    carry += SOURCE_RATE;
    const frames = Math.floor(carry / 60);
    carry %= 60;
    const samples = new Int16Array(frames * 2);
    for (let i = 0; i < frames; i++, sent++) {
      samples[i * 2] = samples[i * 2 + 1] = Math.round(10000 * Math.sin((2 * Math.PI * TONE * sent) / SOURCE_RATE));
    }
    fifo.push(samples);
  };

  const out = [];
  const fills = [];
  let nextFrame = 0;
  let count = 0;
  for (let now = 0; now < SECONDS; now += (block / deviceRate) * (1 + drift)) {
    fifo.quiet = leaves !== '' && isAway(now);
    while (nextFrame <= now) {
      if (leaves === 'tab' && isAway(nextFrame)) pacer.restart();
      for (let steps = pacer.steps(nextFrame * 1000); steps > 0; steps--) tick();
      const late = stallEvery && ++count % stallEvery === 0 ? stall : 0;
      nextFrame += Math.max(0.001, 1 / fps + late + random() * 2 * jitter);
    }
    if (now > SETTLE && !fifo.quiet) fills.push((fifo.write - fifo.read) / SOURCE_RATE);
    for (let done = 0; done < block; done += 128) {
      const left = new Float32Array(Math.min(128, block - done));
      fifo.pull(left, new Float32Array(left.length));
      out.push(...left);
    }
  }

  // A clean sine obeys x[n+1] = 2cos(w)x[n] - x[n-1]; anything else is a click, a gap or a dip.
  const k = 2 * Math.cos((2 * Math.PI * TONE) / deviceRate);
  let glitches = 0;
  let quiet = Infinity;
  for (let i = SETTLE * deviceRate; i < out.length - 1; i++, quiet++) {
    const time = (i / deviceRate) * (1 + drift);
    const silent = out[i] === 0 && out[i - 1] === 0;
    const changing = isAway(time) !== isAway(time - 0.12); // fading out, or queueing up to start again
    const wrong = silent !== (leaves !== '' && isAway(time)) && !(leaves && changing);
    if (!wrong && Math.abs(out[i + 1] - k * out[i] + out[i - 1]) <= 0.003) continue;
    if (quiet > 200) glitches++;
    quiet = 0;
  }
  fills.sort((a, b) => a - b);
  return { glitches, underruns: fifo.underruns, latency: Math.round(1000 * fills[fills.length >> 1]) };
}

const CASES = [
  ['128-frame blocks', { block: 128 }, 0],
  ['desktop blocks (1024 at 48 kHz)', { block: 704 }, 0],
  ['large blocks (2048 at 48 kHz)', { block: 1408 }, 0],
  ['48 kHz device', { block: 1024, deviceRate: 48000 }, 0],
  ['144 Hz display', { block: 704, fps: 144, jitter: 0.002 }, 0],
  // The pacer keeps one step per frame here, so the game runs 0.1% slow or fast on top of the device's error.
  ['59.94 Hz, device 0.1% fast', { block: 704, fps: 59.94, jitter: 0, drift: -0.001 }, 0],
  ['60.06 Hz, device 0.1% slow', { block: 704, fps: 60.06, jitter: 0, drift: 0.001 }, 0],
  ['device clock 0.1% fast', { block: 704, drift: -0.001 }, 0],
  ['device clock 0.1% slow', { block: 704, drift: 0.001 }, 0],
  ['40 ms stall every 5 s', { block: 704, stall: 0.04, stallEvery: 300 }, 3],
  ['player leaves the window', { block: 704, leaves: 'window' }, 0],
  ['player hides the tab', { block: 704, leaves: 'tab' }, 0],
];

let failed = 0;
for (const [name, timing, allowedUnderruns] of CASES) {
  const { glitches, underruns, latency } = play(timing);
  const ok = underruns <= allowedUnderruns && glitches <= allowedUnderruns * 2 && latency < 120;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(34)} glitches=${glitches} underruns=${underruns} latency=${latency}ms`);
}
console.log(`AUDIO TEST RESULT: ${failed ? 'FAIL' : 'PASS'}`);
process.exitCode = failed ? 1 : 0;
