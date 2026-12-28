#!/usr/bin/env node
// Draws docs/screenshots/ from the core. The same wasm always draws the same pictures.
// Usage: node scripts/capture.mjs   (no npm dependencies)
import fs from 'node:fs';
import { BEAT, GET, Game, PLAYERS, SCREEN } from './core.mjs';

const FOLDER = new URL('../docs/screenshots/', import.meta.url);
const EVERYONE = [1, 127, 30, 26, 19, 12, 15, 9, 6, 0, 0, 1]; // all but the Count beaten

function save(name, game) {
  fs.writeFileSync(new URL(`${name}.png`, FOLDER), game.shot());
  console.log(`docs/screenshots/${name}.png`);
}

/** Plays some moves against a courtier and stops while it points at its answer. */
function pointing(seed, foe, moves, tall = false) {
  const game = new Game(seed);
  if (tall) game.set(0, 1);
  game.x.bc_start(game.handle, foe);
  for (let i = 0; i < moves; i++) {
    game.untilYours();
    game.move(PLAYERS.sharp);
  }
  while (game.get(GET.BEAT) !== BEAT.POINTING) game.step();
  game.wait(14);
  return game;
}

fs.mkdirSync(FOLDER, { recursive: true });

const title = new Game(1);
title.pointer = [60, 160];
title.wait(130);
save('title', title);

save('match', pointing(4, 4, 11));
save('phone', pointing(6, 6, 9, true));

const court = new Game(1);
court.restore(EVERYONE);
court.step();
court.tapButton(1);
court.pointer = [300, 120];
court.wait(60);
save('court', court);

// The first match of the casual player against Lady Morsel in which a move cost a lot.
for (let seed = 1; seed < 30; seed++) {
  const game = new Game(seed);
  game.x.bc_start(game.handle, 1);
  game.playOut(PLAYERS.casual);
  while (game.get(GET.JUDGING)) game.step();
  if (game.get(GET.SCREEN) !== SCREEN.RESULT || game.get(GET.SLIPS) < 3) continue;
  game.tapButton(1);
  game.pointer = [-1, -1];
  game.wait(110);
  save('review', game);
  break;
}
