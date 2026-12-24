#!/usr/bin/env node
// How a night goes for made-up players of different skill. They are written in Blood, in game/pilot.blood.
// Usage: node scripts/bots.mjs [valleys=24] [players=0,1,2,3,4]     Env: JOBS=worker threads (3)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { load, GET, PHASE } from './core.mjs';

export const PLAYERS = ['nobody', 'random', 'careless', 'fair', 'good', 'near5', 'big6'];

if (isMainThread) {
  const valleys = Number(process.argv[2] ?? 24);
  const players = (process.argv[3] ?? '0,1,2,3,4').split(',').map(Number);
  const nights = players.flatMap((player) => Array.from({ length: valleys }, (_, i) => ({ player, valley: i + 1 })));
  const results = await playAll(nights, Number(process.env.JOBS) || 3);
  console.log(`${valleys} valleys each; forest, houses (of 9) and people (of 18) are medians, with the worst and best tenth`);
  console.log('player      forest %        houses lost    no house lost  houses that burned  people    points              forest at 1:00, 2:00');
  for (const player of players) report(player, results.filter((r) => r.player === player));
} else {
  const core = load();
  parentPort.on('message', (night) => parentPort.postMessage(playNight(core, night)));
}

function playNight(core, { player, valley }) {
  core.start(valley);
  const forest = [];
  let tick = 0;
  let pulledUp = 0;
  let idle = 0;
  while (core.tick(core.pilot(player)) !== PHASE.RESULT) {
    if (++tick % 3600 === 0) forest.push(core.get(GET.FOREST) / 10);
    if (core.get(GET.PULL_UP) === 1) pulledUp++;
    if (core.get(GET.FIRES) < 20) idle++;
  }
  return {
    player, valley, at: forest, forest: core.get(GET.FOREST) / 10, houses: core.get(GET.HOUSES), people: core.get(GET.PEOPLE),
    points: core.get(GET.POINTS), scarred: core.get(GET.SCARRED), pulledUp, idle: idle / tick,
  };
}

function playAll(nights, jobs) {
  const results = [];
  const work = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => {
      const night = nights.shift();
      if (night) worker.postMessage(night);
      else worker.terminate().then(resolve);
    };
    worker.on('message', (result) => { results.push(result); next(); });
    worker.on('error', reject);
    next();
  });
  return Promise.all(Array.from({ length: jobs }, work)).then(() => results);
}

function report(player, nights) {
  const sorted = (pick) => nights.map(pick).sort((a, b) => a - b);
  const at = (list, share) => list[Math.min(list.length - 1, Math.floor(list.length * share))];
  const spread = (pick, digits = 0) => {
    const all = sorted(pick);
    return `${at(all, 0.5).toFixed(digits)} (${at(all, 0.1).toFixed(digits)}-${at(all, 0.9).toFixed(digits)})`;
  };
  const mean = (pick) => nights.reduce((a, n) => a + pick(n), 0) / nights.length;
  console.log([
    PLAYERS[player].padEnd(10), spread((n) => n.forest).padEnd(15), spread((n) => 9 - n.houses).padEnd(14),
    `${Math.round(mean((n) => (n.houses === 9 ? 100 : 0)))}%`.padEnd(14), spread((n) => n.scarred).padEnd(19), spread((n) => n.people).padEnd(12),
    spread((n) => n.points).padEnd(22), [0, 1].map((k) => `${mean((n) => n.at[k]).toFixed(0)}%`).join(' '),
    ` pull-ups ${mean((n) => n.pulledUp).toFixed(1)} quiet ${(mean((n) => n.idle) * 100).toFixed(0)}%`,
  ].join('  '));
}
