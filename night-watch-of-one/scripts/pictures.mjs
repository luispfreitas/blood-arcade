#!/usr/bin/env node
// Writes pictures of the real game, played by a made-up player, to look at.
// Usage: node scripts/pictures.mjs <folder> [night=9000] [player=steady] [scale=2]
import fs from 'node:fs';
import path from 'node:path';
import { load, playOn, press, png, W, H, BTN, GET, PHASE } from './core.mjs';

const [folder, night = '9000', player = 'steady', scale = '2'] = process.argv.slice(2);
if (!folder) {
  console.error('usage: node scripts/pictures.mjs <folder> [night] [player] [scale]');
  process.exit(1);
}
fs.mkdirSync(folder, { recursive: true });
const core = load();
const save = (name) => fs.writeFileSync(path.join(folder, `${name}.png`), png(core.draw(), W, H, Number(scale)));
const at = (phase, since = 0) => (c) => c.get(GET.PHASE) === phase && c.get(GET.SINCE) >= since;

// The date of the night, through the calendar that the core uses.
const date = new Date(Date.UTC(2000, 0, 1 + Number(night)));
core.x.nwo_set_date(core.handle, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
core.x.nwo_set_learned(core.handle, 1);
playOn(core, player, at(PHASE.TITLE, 700));
save('title');
press(core, BTN.STRIKE);
for (let watch = 0; watch < 6 && core.get(GET.PHASE) !== PHASE.RESULT; watch++) {
  const inWatch = (tick) => (c) => c.get(GET.WATCH) === watch && c.get(GET.PHASE) === PHASE.WATCH && c.get(GET.TICK) >= tick;
  playOn(core, player, (c) => c.get(GET.WATCH) === watch && at(PHASE.READY, 40)(c));
  save(`${watch + 1}-ready`);
  for (const tick of [480, 960, 1440, 1640]) {
    playOn(core, player, inWatch(tick));
    save(`${watch + 1}-${tick}`);
  }
  playOn(core, player, (c) => [PHASE.LOST, PHASE.DAWN].includes(c.get(GET.PHASE)) && c.get(GET.SINCE) > 60);
  save(`${watch + 1}-end`);
  playOn(core, player, (c) => [PHASE.REWIND, PHASE.RESULT].includes(c.get(GET.PHASE)) && c.get(GET.SINCE) > 60);
  save(`${watch + 1}-after`);
}
console.log(`night ${night}: score ${core.get(GET.SCORE)}, ${core.get(GET.COUNT)} watches`);
console.log(`replay link ${core.link(false).length} letters, relay link ${core.link(true).length}`);

// The other screens: pause, the lesson and what a link opens.
const replay = core.link(false);
const relay = core.link(true);
const other = load();
other.x.nwo_set_date(other.handle, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
other.x.nwo_set_learned(other.handle, 1); // or the title would begin on the lesson
const show = (name) => fs.writeFileSync(path.join(folder, `${name}.png`), png(other.draw(), W, H, Number(scale)));
for (const [name, text] of [['welcome-replay', replay], ['welcome-relay', relay]]) {
  if (other.open(text) !== 1) throw new Error(`${name}: the link was refused`);
  show(name);
}
press(other, BTN.STRIKE);
playOn(other, player, (c) => c.get(GET.PHASE) === PHASE.WATCH && c.get(GET.TICK) > 700);
show('relay-700');
press(other, BTN.BACK);
show('paused');
other.open(`${replay.slice(0, -9)}AAAAAAAAA`);
show('link-broken');
for (let i = 0; i < 20; i++) other.step(0);
press(other, BTN.DOWN);
show('title-learn');
press(other, BTN.STRIKE);
playOn(other, player, at(PHASE.READY, 40));
show('lesson-1-ready');
for (const watch of [0, 1]) {
  for (const tick of [20, 250, 500, 700, 900]) {
    playOn(other, tick === 20 ? 'idler' : player, (c) => c.get(GET.WATCH) === watch && c.get(GET.PHASE) === PHASE.WATCH && c.get(GET.TICK) >= tick);
    show(`lesson-${watch + 1}-${tick}`);
  }
}
playOn(other, player, at(PHASE.RESULT, 60));
show('lesson-over');
