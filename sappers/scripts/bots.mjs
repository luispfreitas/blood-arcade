#!/usr/bin/env node
// Matches between computer players: who wins, how long rounds last and what hits.
// Usage: node scripts/bots.mjs [matches=60] [easy:easy,normal:easy,...]     Env: JOBS=worker threads, 3 at most; FIRST=first seed, 1
// Players: easy, normal, hard, best (from the core), hider, masher, statue (from scripts/player.mjs)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { load, CAUSES } from './core.mjs';
import { playMatch } from './player.mjs';

const PAIRS = ['easy:easy', 'normal:normal', 'hard:hard', 'normal:easy', 'easy:normal', 'hard:normal', 'normal:hard',
  'normal:hider', 'normal:masher', 'easy:masher', 'hider:hider'];

if (isMainThread) {
  const matches = Number(process.argv[2] ?? 60);
  const first = Number(process.env.FIRST ?? 1);
  const pairs = process.argv[3]?.split(',') ?? PAIRS;
  const work = pairs.flatMap((pair) => Array.from({ length: matches }, (_, i) => ({ pair, seed: first + i })));
  const results = await playAll(work, Math.min(3, Number(process.env.JOBS) || 3));
  for (const pair of pairs) report(pair, results.filter((r) => r.names.join(':') === pair));
} else {
  const core = load();
  parentPort.on('message', ({ seed, pair }) => parentPort.postMessage(playMatch(core, seed, pair.split(':'))));
}

function playAll(matches, jobs) {
  const results = [];
  const work = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => {
      const match = matches.shift();
      if (match) worker.postMessage(match);
      else worker.terminate().then(resolve);
    };
    worker.on('message', (result) => { results.push(result); next(); });
    worker.on('error', reject);
    next();
  });
  return Promise.all(Array.from({ length: jobs }, work)).then(() => results);
}

function report(pair, matches) {
  const rounds = matches.flatMap((m) => m.rounds);
  const count = (list, is) => list.filter(is).length;
  const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))] ?? 0;
  const seconds = rounds.map((r) => r.seconds);
  const taken = [0, 1].map((who) => count(rounds, (r) => r.taken?.[who]));
  const blows = CAUSES.map((cause, i) => `${cause} ${matches.reduce((a, m) => a + m.blows[i] + m.blows[i + 4], 0)}`);
  const byRound = (pick) => Array.from({ length: 9 }, (_, n) => matches.map((m) => m.rounds[n]).filter(Boolean).map(pick)).filter((l) => l.length > 2);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const edge = (taken[0] - taken[1]) / Math.sqrt(Math.max(1, taken[0] + taken[1]));
  console.log(`\n${pair}: matches ${count(matches, (m) => m.wins[0] > m.wins[1])}-${count(matches, (m) => m.wins[1] > m.wins[0])}`
    + `, rounds ${taken.join('-')} (${edge.toFixed(1)} sigma), nobody ${rounds.length - taken[0] - taken[1]}`
    + `, ${count(matches, (m) => !m.isOver)} unfinished`);
  console.log(`  seconds a round  10% ${at(seconds, 0.1).toFixed(1)}  half ${at(seconds, 0.5).toFixed(1)}  90% ${at(seconds, 0.9).toFixed(1)}  most ${at(seconds, 1).toFixed(1)}`
    + `   half by round ${byRound((r) => r.seconds).map((l) => at(l, 0.5).toFixed(0)).join(' ')}`);
  console.log(`  open %           ${byRound((r) => r.open).map((l) => (mean(l) * 100).toFixed(0)).join(' ')}   blows  ${blows.join('  ')}  (own shots ${matches.reduce((a, m) => a + m.own, 0)})`);
}
