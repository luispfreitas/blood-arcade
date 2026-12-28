#!/usr/bin/env node
// How far made-up players get, watch by watch. Runs on three threads, one player each.
// Usage: node scripts/bots.mjs [nights=60] [careless,camper,masher,novice,steady,expert]
// Env:   SHORT=1 prints less, FROM=1000 begins with another night, THREADS=1 runs one player at a time
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { load, WATCHES, WATCH_TICKS, BLOOD_MAX, PLAYERS } from './core.mjs';

const THREADS = Number(process.env.THREADS ?? 3);
const FROM = Number(process.env.FROM ?? 1);
const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const sum = (list) => list.reduce((a, b) => a + b, 0);

function measure(player, nights) {
  const core = load();
  const rows = Array.from({ length: WATCHES }, () => ({ stopped: [], alone: [], blood: [], own: [], echo: [], kept: [], falls: [], ownFalls: [] }));
  const heldWith = Array(WATCHES + 1).fill(0);
  for (let night = FROM; night < FROM + nights; night++) {
    let first = 0;
    const once = []; // what each self killed when it was the player
    for (let watch = 0; watch < WATCHES; watch++) {
      const row = rows[watch];
      // First the earlier selves without a player. The player's watch then takes its place on the tape.
      if (watch) row.alone.push(core.fight(night, watch, 'idler', 0).stopped / 60);
      const r = core.fight(night, watch, player, night * 100 + watch);
      if (r.leftOut) throw new Error(`night ${night}: ${r.leftOut} creatures had no room`);
      row.stopped.push(r.stopped / 60);
      row.blood.push((r.blood / BLOOD_MAX) * 100);
      row.own.push(r.kills[watch]);
      if (watch) {
        const echoes = r.kills.slice(0, watch);
        row.echo.push(mean(echoes));
        row.kept.push(sum(echoes) / Math.max(1, sum(once)));
      }
      once.push(r.kills[watch]);
      row.falls.push(sum(r.falls.slice(0, watch)));
      row.ownFalls.push(r.falls[watch]);
      if (r.blood > 0 && !first) first = watch + 1;
    }
    heldWith[first]++;
  }
  const lines = [`\n${player}: holds ${nights - heldWith[0]} of ${nights} nights; first with ${heldWith.slice(1).map((n, i) => `${i + 1}: ${n}`).join(', ')}`];
  const line = (name, key, digits = 1) =>
    lines.push(`  ${name.padEnd(26)}${rows.map((r) => (r[key].length ? mean(r[key]).toFixed(digits) : '-').padStart(7)).join('')}`);
  line('heart beats until, s', 'stopped');
  if (!process.env.SHORT) {
    line('the same, nobody playing', 'alone');
    line('blood left, %', 'blood');
    line('kills, player', 'own');
    line('kills, each earlier self', 'echo');
    line('kills they repeat', 'kept', 2);
    line('falls, player', 'ownFalls');
    line('falls, earlier selves', 'falls');
  }
  return lines.join('\n');
}

if (isMainThread) {
  const nights = Number(process.argv[2] ?? 60);
  const players = process.argv[3]?.split(',') ?? PLAYERS.filter((p) => p !== 'idler');
  const said = Array(players.length);
  let next = 0;
  const work = async () => {
    while (next < players.length) {
      const i = next++;
      said[i] = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { player: players[i], nights } });
        worker.once('message', resolve);
        worker.once('error', reject);
      });
    }
  };
  await Promise.all(Array.from({ length: THREADS }, work));
  console.log(said.join('\n'));
} else {
  parentPort.postMessage(measure(workerData.player, workerData.nights));
}
