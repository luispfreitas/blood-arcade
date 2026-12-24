// Plays matches for the tests: the computer players from the core, and three simple ones made here.
//   hider     digs into the wall away from the rival and comes out only for the magma
//   masher    presses anything
//   statue    does nothing
//   novice    what a first match may look like: walks and digs towards the rival, throws bombs roughly that way, often
//             the wrong one, hooks now and then, and notices things half a second late
import { W, BTN, GET, MINER, PHASE, LEVELS } from './core.mjs';

export const SIMPLE = ['hider', 'masher', 'statue', 'novice'];

/** A small random number generator, so that a match can be played again. */
function dice(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

function makeSimple(name, who, seed) {
  const roll = dice(seed * 2 + who);
  const away = who === 0 ? BTN.LEFT : BTN.RIGHT;
  let held = 0;
  let left = 0;
  let throwIn = 60;
  let last = 0;
  return (core) => {
    const tick = core.get(GET.TICKS);
    if (name === 'statue') return 0;
    if (name === 'hider') {
      const y = core.miner(who, MINER.Y) / 16;
      const isHot = core.get(GET.MAGMA) - y < 45;
      const swing = tick % 60 < 55 ? BTN.FIRE : 0; // a new press now and then
      if (isHot) return (tick % 120 < 60 ? away : 0) | BTN.UP | swing | (tick % 24 < 12 ? BTN.HOP : 0);
      return tick < 200 ? away | swing : 0;
    }
    if (name === 'novice') return novice(core);
    if (left-- <= 0) {
      held = [0, BTN.UP, BTN.DOWN][roll(3)] | [BTN.LEFT, BTN.RIGHT, 0][roll(3)] | (roll(2) ? BTN.HOP : 0) | (roll(2) ? BTN.FIRE : 0);
      left = 3 + roll(28);
    }
    return held;
  };

  function novice(core) {
    const at = (side, what) => core.miner(side, what) / 16;
    const dx = at(1 - who, MINER.X) - at(who, MINER.X);
    const dy = at(1 - who, MINER.Y) - at(who, MINER.Y);
    if (left-- <= 0) {
      left = 24 + roll(24);
      const isHot = core.get(GET.MAGMA) - at(who, MINER.Y) < 50;
      const isStuck = Math.abs(at(who, MINER.X) - last) < 6;
      last = at(who, MINER.X);
      const side = (dx > 0) === (roll(100) < 85) ? BTN.RIGHT : BTN.LEFT;
      held = Math.abs(dx) < 50 && Math.abs(dy) < 40 ? 0 : side;
      if (isStuck) held |= [BTN.HOP, BTN.FIRE, BTN.HOP | BTN.UP][roll(3)];
      if (isHot || (dy < -30 && roll(2))) held |= BTN.HOP | BTN.UP;
    }
    if (throwIn-- <= 0) {
      if (throwIn > -4) return (dx > 0 ? BTN.RIGHT : BTN.LEFT) | [0, 0, BTN.UP, dy > 20 ? BTN.DOWN : BTN.UP][roll(4)] | (throwIn === -1 ? BTN.FIRE : 0);
      throwIn = 60 + roll(70);
    }
    return left % 40 === 0 ? held & ~BTN.HOP : held;
  }
}

/** Plays one match. `names` are levels or simple players; `onTick(core)` is called after every tick. */
export function playMatch(core, seed, names, onTick = () => {}) {
  const levels = names.map((name) => (LEVELS.includes(name) ? LEVELS.indexOf(name) : undefined));
  const hands = names.map((name, who) => (SIMPLE.includes(name) ? makeSimple(name, who, seed) : () => 0));
  const rounds = [];
  core.start(seed, levels);
  let phase = core.get(GET.PHASE);
  let ticks = 0;
  while (phase !== PHASE.RESULT && ticks < 60 * 60 * 10) {
    core.step(hands[0](core) | (hands[1](core) << 8));
    ticks++;
    onTick(core);
    const now = core.get(GET.PHASE);
    if (now === phase) continue;
    if (now === PHASE.PLAY) rounds.push({ open: openShare(core), seconds: 0, deaths: [], wins: [0, 0] });
    if (now === PHASE.OVER) rounds.at(-1).seconds = core.get(GET.TICKS) / 60;
    if (phase === PHASE.OVER) rounds.at(-1).score = [core.get(GET.WINS), core.get(GET.WINS + 1)];
    if (phase === PHASE.OVER && rounds.length) {
      const before = rounds.at(-2)?.score ?? [0, 0];
      rounds.at(-1).taken = [0, 1].map((who) => rounds.at(-1).score[who] - before[who]);
    }
    phase = now;
  }
  const blows = Array.from({ length: 8 }, (_, i) => core.get(GET.BLOWS + i));
  const own = core.get(GET.OWN) + core.get(GET.OWN + 1);
  return { seed, names, rounds, blows, own, ticks, isOver: phase === PHASE.RESULT, wins: [core.get(GET.WINS), core.get(GET.WINS + 1)] };
}

/** How much of the cavern below the score strip is air. */
function openShare(core) {
  let air = 0;
  for (let i = W * 18; i < core.cells.length; i++) if ((core.cells[i] & 7) === 0) air++;
  return air / (core.cells.length - W * 18);
}
