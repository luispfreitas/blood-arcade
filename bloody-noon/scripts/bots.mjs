#!/usr/bin/env node
// How a day goes for different kinds of player, hour by hour.
// Usage: node scripts/bots.mjs [towns=48] [camper,greedy,bold,careful,hunter]     Env: JOBS=worker threads
import os from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { load } from './core.mjs';
import { PLAYERS, SLICES, playDay } from './player.mjs';

if (isMainThread) {
  const towns = Number(process.argv[2] ?? 48);
  const players = process.argv[3]?.split(',') ?? PLAYERS;
  const days = players.flatMap((player) => Array.from({ length: towns }, (_, i) => ({ player, seed: i + 1 })));
  const results = await playAll(days, Number(process.env.JOBS) || Math.max(1, os.availableParallelism() - 2));
  for (const player of players) report(player, results.filter((r) => r.player === player));
} else {
  const core = load();
  parentPort.on('message', ({ seed, player }) => parentPort.postMessage(playDay(core, seed, player)));
}

function playAll(days, jobs) {
  const results = [];
  const work = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => {
      const day = days.shift();
      if (day) worker.postMessage(day);
      else worker.terminate().then(resolve);
    };
    worker.on('message', (result) => { results.push(result); next(); });
    worker.on('error', reject);
    next();
  });
  return Promise.all(Array.from({ length: jobs }, work)).then(() => results);
}

function report(player, days) {
  const hours = Array.from({ length: SLICES }, (_, i) => i);
  const median = (pick) => days.map(pick).sort((a, b) => a - b)[days.length >> 1];
  const sum = (hour, key) => days.reduce((a, d) => a + d.slices[hour][key], 0);
  const share = (key, per, scale) => hours.map((h) => (sum(h, per) ? Math.round((sum(h, key) / sum(h, per)) * scale) : '-'));
  const dead = days.filter((d) => !d.isAlive);
  const row = (name, cells) => console.log(`  ${name.padEnd(12)}${cells.map((v) => String(v).padStart(5)).join('')}`);

  console.log(`\n${player}: ${days.length} towns, sees the sunset in ${Math.round((1 - dead.length / days.length) * 100)}%`
    + ` (${dead.filter((d) => d.isBurned).length} burned, ${dead.filter((d) => !d.isBurned).length} starved).`
    + ` Median ${median((d) => d.score)} points, ${median((d) => d.bites)} bites, ${median((d) => d.daring)} in the sun.`);
  row('hour', hours.map((h) => h + 6));
  row('deaths', hours.map((h) => dead.filter((d) => Math.min(SLICES - 1, Math.floor(d.end * SLICES)) === h).length));
  row('blood %', share('blood', 'ticks', 0.1));
  row('in the sun %', share('sun', 'ticks', 100));
  row('still %', share('still', 'ticks', 100));
  row('s per bite', hours.map((h) => (sum(h, 'bites') ? (sum(h, 'ticks') / 60 / sum(h, 'bites')).toFixed(1) : '-')));
  row('shade %', share('shade', 'looks', 100));
}
