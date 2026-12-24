#!/usr/bin/env node
// How far made-up players get, watch by watch.
// Usage: node scripts/bots.mjs [nights=60] [careless,camper,novice,steady,expert]
import { load, WATCHES, WATCH_TICKS, BLOOD_MAX, PLAYERS } from './core.mjs';

const nights = Number(process.argv[2] ?? 60);
const players = process.argv[3]?.split(',') ?? PLAYERS.filter((p) => p !== 'idler');
const core = load();
const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);

for (const player of players) {
  const rows = Array.from({ length: WATCHES }, () => ({ stopped: [], blood: [], held: 0, own: [], echo: [], kept: [], falls: [], ownFalls: [] }));
  const alone = Array.from({ length: WATCHES }, () => []); // the earlier selves without a player
  const heldWith = Array(WATCHES + 1).fill(0);
  for (let night = 1; night <= nights; night++) {
    let first = 0;
    const once = []; // what each self killed when it was the player
    for (let watch = 0; watch < WATCHES; watch++) {
      const r = core.fight(night, watch, player, night * 100 + watch);
      if (r.lost) throw new Error(`night ${night}: ${r.lost} creatures had no room`);
      const row = rows[watch];
      row.stopped.push(r.stopped / 60);
      row.blood.push((r.blood / BLOOD_MAX) * 100);
      row.own.push(r.kills[watch]);
      once.push(r.kills[watch]);
      if (watch) {
        row.echo.push(mean(r.kills.slice(0, watch)));
        row.kept.push(r.kills.slice(0, watch).reduce((a, b) => a + b, 0) / Math.max(1, once.slice(0, watch).reduce((a, b) => a + b, 0)));
      }
      row.falls.push(r.falls.slice(0, watch).reduce((a, b) => a + b, 0));
      row.ownFalls.push(r.falls[watch]);
      if (r.stopped === WATCH_TICKS && r.blood > 0 && !first) first = watch + 1;
    }
    heldWith[first]++;
    for (let selves = 1; selves < WATCHES; selves++) {
      for (let watch = 0; watch < selves; watch++) core.fight(night, watch, player, night * 100 + watch);
      alone[selves].push(core.fight(night, selves, 'idler', 0).stopped / 60);
    }
  }
  console.log(`\n${player}: holds ${nights - heldWith[0]} of ${nights} nights; first with ${heldWith.slice(1).map((n, i) => `${i + 1}: ${n}`).join(', ')}`);
  const line = (name, pick, digits = 1) => console.log(`  ${name.padEnd(26)}${rows.map((r) => (pick(r).length ? mean(pick(r)).toFixed(digits) : '-').padStart(7)).join('')}`);
  if (process.env.SHORT) { line('blood left, %', (r) => r.blood, 0); continue; }
  line('heart beats until, s', (r) => r.stopped);
  console.log(`  ${'the same, nobody playing'.padEnd(26)}${alone.map((list) => (list.length ? mean(list).toFixed(1) : '-').padStart(7)).join('')}`);
  line('blood left, %', (r) => r.blood);
  line('kills, player', (r) => r.own);
  line('kills, each earlier self', (r) => r.echo);
  line('kills they repeat', (r) => r.kept, 2);
  line('falls, player', (r) => r.ownFalls);
  line('falls, earlier selves', (r) => r.falls);
}
