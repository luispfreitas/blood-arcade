#!/usr/bin/env node
// The wasm core on its own: no imports, the same input gives the same game, steady memory, sound, and time per tick.
// Usage: node scripts/smoke.mjs   (no npm dependencies)
import crypto from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { BEAT, BTN, COURT, GET, Game, PIXELS, PLAYERS, SCREEN, load } from './core.mjs';

/** The parts do not depend on each other, so three of them run at a time. */
const PARTS = { same, against, small, wild };

if (isMainThread) {
  const queue = [['same', 0], ['against', 0], ['against', 4], ['wild', 0], ['small', 0]];
  let failures = 0;
  await Promise.all([1, 2, 3].map(async () => {
    while (queue.length) {
      const worker = new Worker(new URL(import.meta.url), { workerData: queue.shift() });
      const told = await new Promise((resolve, reject) => {
        worker.on('message', resolve);
        worker.on('error', reject);
      });
      console.log(told.lines.join('\n'));
      failures += told.failures;
    }
  }));
  process.exit(failures ? 1 : 0);
}

let failures = 0;
const lines = [];
function check(name, isOk, note = '') {
  lines.push(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

const [part, first] = workerData;
PARTS[part](first);
parentPort.postMessage({ failures, lines });

/** Plays a match with taps and sums up every 40th picture and all of the sound. */
function sumOf(seed, foe, player) {
  const game = new Game(seed);
  const pictures = crypto.createHash('sha256');
  const sounds = crypto.createHash('sha256');
  let ticks = 0;
  game.onSound = (samples) => {
    sounds.update(samples);
    if (ticks++ % 40 === 0) pictures.update(new Uint8Array(game.x.memory.buffer, game.frameAt, PIXELS * 4));
  };
  game.x.bc_start(game.handle, foe);
  const margin = game.playOut(player);
  return { margin, ticks, sum: pictures.digest('hex') + sounds.digest('hex') };
}

/** The same input gives the same game. */
function same() {
  const [one, same, other] = [sumOf(1, 2, PLAYERS.casual), sumOf(1, 2, PLAYERS.casual), sumOf(2, 2, PLAYERS.casual)];
  check('the same seed and the same taps give the same pictures and sound', one.sum === same.sum && one.ticks === same.ticks, `${one.ticks} ticks`);
  check('another seed gives another match', one.sum !== other.sum);

  const odd = new Game(1);
  odd.x.bc_step(odd.handle, 0, -1, -1, 0, odd.frameAt, PIXELS - 1, odd.soundAt, 2048);
  check('a buffer of the wrong size advances nothing', odd.get(GET.TICK) === 0);
}

/** Memory and time, against four of the court. */
function against(first) {
  const core = load();
  const game = new Game(5, core);
  game.wait(60);
  const bytes = core.memory.buffer.byteLength;
  const rows = [];
  for (let foe = first; foe < first + 4; foe++) {
    const times = { thinking: [], rest: [] };
    game.x.bc_start(game.handle, foe);
    const step = game.step;
    game.step = function timed(...args) {
      const isThinking = this.get(GET.BEAT) === BEAT.MULLING;
      const start = performance.now();
      const frames = step.apply(this, args);
      times[isThinking ? 'thinking' : 'rest'].push(performance.now() - start);
      return frames;
    };
    game.playOut(PLAYERS.careful);
    while (game.get(GET.JUDGING)) game.step();
    delete game.step;
    const at = (all, share) => all.sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * share))];
    rows.push({ foe: COURT[foe], half: at(times.thinking, 0.5), most: at(times.thinking, 0.99), worst: at(times.thinking, 1), rest: at(times.rest, 0.99) });
  }
  check('memory does not grow through four matches', core.memory.buffer.byteLength === bytes, `${bytes / 65536} pages`);
  for (const r of rows) {
    lines.push(`INFO  ${r.foe.padEnd(14)} thinking: half the ticks under ${r.half.toFixed(2)} ms, 99% under ${r.most.toFixed(2)}, worst ${r.worst.toFixed(2)}; other ticks: 99% under ${r.rest.toFixed(2)}`);
  }
  const most = Math.max(...rows.map((r) => r.most));
  check(`${COURT[first]} to ${COURT[first + 3]}: 99% of the ticks take less than a third of their time`, most < 5.6, `${most.toFixed(2)} of 16.67 ms`);
}

/** Presses anything anywhere. Blood stops the program at a wrong index or a number that does not fit, so this would show. */
function wild() {
  const game = new Game(3);
  const { random, count } = dice(7);
  const seen = new Set();
  let buttons = 0;
  for (let i = 0; i < 12000; i++) {
    if (i % 3000 === 0) game.x.bc_start(game.handle, i / 1500 + 1);
    if (random() < 0.02) game.set(0, count(2));
    if (random() < 0.3) buttons = random() < 0.5 ? 0 : 1 << count(9);
    if (random() < 0.3) game.pointer = random() < 0.1 ? [-1, -1] : [count(560) - 20, count(560) - 20];
    // Half of the time it hits something.
    if (random() < 0.1) {
      const at = random() < 0.3 ? game.x.bc_button(game.handle, count(8)) : game.x.bc_square(game.handle, count(49));
      if (at) game.tap(at);
    }
    game.step(buttons, random() < 0.2);
    seen.add(game.get(GET.SCREEN));
  }
  check('12,000 ticks of pressing anything do not stop it', game.get(GET.TICK) >= 12000 && seen.size >= 3, `${seen.size} of 5 screens`);
}

/** Random numbers that are the same every time. */
function dice(seed) {
  let x = seed;
  const random = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
  return { random, count: (n) => Math.floor(random() * n) };
}

/** The rules, the sound, what is kept, and playing with the keys alone. */
function small() {
  const counts = [1, 2, 3, 4, 5].map((depth) => Number(load().exports.bc_perft(depth)));
  check('moves from the start match the published counts', counts.join() === '16,256,6460,155888,4752668', counts.join());
  {
    const game = new Game(1);
    let frames = 0;
    let loudest = 0;
    let clipped = 0;
    game.onSound = (samples) => {
      frames += samples.length / 2;
      for (const s of samples) {
        loudest = Math.max(loudest, Math.abs(s));
        if (Math.abs(s) >= 32767) clipped++;
      }
    };
    game.wait(120);
    const waltz = loudest;
    game.x.bc_start(game.handle, 0);
    game.wait(480);
    check('ten seconds make ten seconds of sound', frames === 327680, `${frames} frames`);
    check('the title has music and the courtier a voice', waltz > 500 && loudest > waltz, `peaks ${waltz} and ${loudest}`);
    check('nothing is cut off', clipped === 0);
    game.set(2, 1);
    loudest = 0;
    game.wait(60);
    check('sound off is silence', loudest === 0);
  }
  {
    const game = new Game(9);
    game.x.bc_start(game.handle, 0);
    game.playOut(PLAYERS.sharp);
    const at = game.x.blood_alloc(48, 16) >>> 0;
    game.x.bc_save(game.handle, at, 12);
    const words = [...new Uint32Array(game.x.memory.buffer, at, 12)];
    check('a win is written down', game.get(GET.SCREEN) === SCREEN.RESULT && words[1] === 1 && words[2] === game.get(GET.MARGIN), words.join());
    const next = new Game(9);
    const there = next.x.blood_alloc(48, 16) >>> 0;
    const put = (values) => { new Uint32Array(next.x.memory.buffer, there, 12).set(values); next.x.bc_load(next.handle, there, 12); next.x.bc_save(next.handle, there, 12); return [...new Uint32Array(next.x.memory.buffer, there, 12)]; };
    check('and read again', put(words).join() === words.join());
    check('nonsense is left out', put([1, 255, 7, 999, 4, 4, 4, 4, 4, 4, 0, 1])[1] === 1);
    check('and so is another version', put([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])[1] === 1);
  }

  {
    const game = new Game(4);
    game.press(BTN.OK);
    check('the first Play is the lesson', game.get(GET.LESSON) === 1);
    // The cursor starts in the middle, where the only thrall is: pick it, then step right.
    game.press(BTN.RIGHT);
    for (const button of [BTN.OK, BTN.RIGHT, BTN.OK]) game.press(button);
    game.wait(60);
    check('the arrows and OK get through its first step', game.get(GET.LESSON) === 2);
  }
}
