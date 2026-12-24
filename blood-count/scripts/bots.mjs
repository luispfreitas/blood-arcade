#!/usr/bin/env node
// Lets the court play itself and made-up players, and prints four tables for README.md.
// Usage: node scripts/bots.mjs [ladder|court|habits|knowing ...] [--games=N] [--who=6,7]   (no npm dependencies)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { load, COURT, HALL, PLAYERS, mind } from './core.mjs';

const WORKERS = 3;
const GAMES = { ladder: 200, court: 40, habits: 60, knowing: 60 };
const players = Object.entries(PLAYERS);

/** What a cell is made of. Each side moves first in half of the matches, where that is fair to ask. */
const CELLS = {
  // How often a made-up player beats a courtier in its own room. The player moves first, as in the game.
  ladder(core, [who, player], games) {
    let wins = 0;
    for (let seed = 1; seed <= games; seed++) wins += core.duel(players[player][1], core.mindOf(who), core.roomOf(who), seed).margin > 0;
    return percent(wins / games);
  },
  // How often one courtier beats another in the hall.
  court(core, [who, other], games) {
    if (who === other) return '';
    let wins = 0;
    for (let seed = 1; seed <= games; seed++) {
      const isFirst = seed % 2;
      const { margin } = core.duel(core.mindOf(isFirst ? who : other), core.mindOf(isFirst ? other : who), HALL, seed);
      wins += margin === 0 ? 0.5 : (margin > 0) === !!isFirst;
    }
    return percent(wins / games);
  },
  // How each courtier plays against the careful player, whatever the result.
  habits(core, [who, what], games) {
    const sum = Array(7).fill(0);
    let most = 0;
    for (let seed = 1; seed <= games; seed++) {
      const { told } = core.duel(PLAYERS.careful, core.mindOf(who), core.roomOf(who), seed);
      told.forEach((n, i) => { sum[i] += n; });
      most = Math.max(most, told[6] / told[0]);
    }
    const [moves, jumps, biting, left, answers, turned, seen] = sum;
    return [percent(jumps / moves), percent(biting / moves), (turned / moves).toFixed(1), percent(left / moves), percent(answers / moves), Math.round(seen / moves).toLocaleString('en')][what];
  },
  // Two players who look equally far, one move further than the courtier; one of them knows how it will answer. Seeing
  // less far than the courtier would spoil the comparison: its answers would look like mistakes.
  knowing(core, [who, knows], games) {
    const foe = core.mindOf(who);
    const room = core.roomOf(who);
    const depth = Math.max(3, Number((foe >> 8n) & 255n) + (who === 7 ? 0 : 1));
    let wins = 0;
    for (let seed = 1; seed <= games; seed++) {
      wins += (knows ? core.duelRead(mind(depth - 1, 20), foe, room, seed) : core.duel(mind(depth, 20), foe, room, seed).margin) > 0;
    }
    return percent(wins / games);
  },
};
const COLUMNS = {
  ladder: players.map(([name]) => name),
  court: COURT.map((name) => name.split(' ').pop()),
  habits: ['jumps', 'bites', 'per move', 'left side', 'answers', 'positions'],
  knowing: ['does not know', 'knows'],
};
const percent = (share) => `${Math.round(share * 100)}%`;

if (isMainThread) {
  const args = process.argv.slice(2);
  const games = Number(args.find((a) => a.startsWith('--games='))?.slice(8)) || 0;
  const rows = args.find((a) => a.startsWith('--who='))?.slice(6).split(',').map(Number) ?? COURT.map((_, who) => who);
  const tables = args.filter((a) => a in CELLS);
  for (const table of tables.length ? tables : Object.keys(CELLS)) {
    const jobs = rows.flatMap((who) => COLUMNS[table].map((_, column) => [who, column])).reverse(); // the slow ones first
    const cells = COURT.map(() => []);
    const next = new Int32Array(new SharedArrayBuffer(4));
    const start = performance.now();
    await Promise.all(Array.from({ length: WORKERS }, () => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { table, jobs, next, games: games || GAMES[table] } });
      worker.on('message', ([[who, column], cell]) => { cells[who][column] = cell; });
      worker.on('error', reject).on('exit', resolve);
    })));
    console.log(`\n${table}, ${games || GAMES[table]} matches a cell, ${((performance.now() - start) / 1000).toFixed(0)} s`);
    console.log(`| ${''.padEnd(14)} | ${COLUMNS[table].join(' | ')} |`);
    console.log(`|---${'|---'.repeat(COLUMNS[table].length)}|`);
    rows.forEach((who) => console.log(`| ${COURT[who].padEnd(14)} | ${cells[who].join(' | ')} |`));
  }
} else {
  const { table, jobs, next, games } = workerData;
  const core = load();
  for (let i = Atomics.add(next, 0, 1); i < jobs.length; i = Atomics.add(next, 0, 1)) {
    parentPort.postMessage([jobs[i], CELLS[table](core, jobs[i], games)]);
  }
}
