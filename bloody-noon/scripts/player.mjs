// Made-up players. They see the town in 8x8 cells and decide six times a second, which is about what a person does.
//   camper    stays in the shade and bites only who comes close
//   greedy    goes for the nearest person and does not care about the sun
//   bold      like greedy, but goes back into the shade after each bite, so that the next one counts in full
//   careful   weighs the way through the sun against how hungry it is
//   hunter    like careful, but takes risks to keep a chain of bites going, and rests in the shade for it
import { W, H, TOP, PEOPLE, BTN, GET, PERSON, PHASE, MOOD, DAY_TICKS } from './core.mjs';

export const PLAYERS = ['camper', 'greedy', 'bold', 'careful', 'hunter'];
export const SLICES = 12; // an hour of the day each

const CELL = 8;
const GW = W / CELL;
const GH = H / CELL;
const CELLS = GW * GH;
const FAR = 1e9;
const FOOT = [-3, 0, 3];
const DECIDE_EVERY = 10;
const IGNORES_SUN = new Set(['greedy', 'bold']);
const RESTS = new Set(['bold', 'hunter']); // until the next bite counts in full, unless hungry

/** Which cells one can stand in, and which of them the sun reaches. */
function look(core) {
  const free = new Uint8Array(CELLS);
  const sunny = new Uint8Array(CELLS);
  for (let c = 0; c < CELLS; c++) {
    const [x, y] = middle(c);
    let isFree = y - 3 >= TOP;
    let lit = 0;
    for (const j of FOOT) {
      for (const i of FOOT) {
        const k = (y + j) * W + x + i;
        if (core.base[k]) isFree = false;
        if (core.tall[k] === 0 && core.shade[k] <= 0) lit++;
      }
    }
    free[c] = isFree ? 1 : 0;
    sunny[c] = lit > 1 ? 1 : 0;
  }
  return { free, sunny };
}

function middle(cell) {
  return [(cell % GW) * CELL + 4, Math.floor(cell / GW) * CELL + 4];
}

function nearestFree(free, x, y) {
  const cx = Math.min(GW - 1, Math.max(0, Math.floor(x / CELL)));
  const cy = Math.min(GH - 1, Math.max(0, Math.floor(y / CELL)));
  let best = cy * GW + cx;
  if (free[best]) return best;
  let bestDistance = FAR;
  for (let j = Math.max(0, cy - 3); j <= Math.min(GH - 1, cy + 3); j++) {
    for (let i = Math.max(0, cx - 3); i <= Math.min(GW - 1, cx + 3); i++) {
      const d = Math.hypot(i * CELL + 4 - x, j * CELL + 4 - y);
      if (free[j * GW + i] && d < bestDistance) {
        bestDistance = d;
        best = j * GW + i;
      }
    }
  }
  return best;
}

/** The cheapest ways from a cell to everywhere, when a cell in the sun costs `sunCost` more. */
function waysFrom(town, start, sunCost) {
  const cost = new Float32Array(CELLS).fill(FAR);
  const from = new Int32Array(CELLS).fill(-1);
  const queue = Array.from({ length: 4000 }, () => []); // by cost, in quarters
  cost[start] = 0;
  queue[0].push(start);
  for (let q = 0; q < queue.length; q++) {
    for (let n = 0; n < queue[q].length; n++) {
      const u = queue[q][n];
      if (Math.floor(cost[u] * 4) < q) continue;
      const ux = u % GW;
      const uy = Math.floor(u / GW);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = ux + dx;
          const y = uy + dy;
          if ((!dx && !dy) || x < 0 || y < 0 || x >= GW || y >= GH) continue;
          const v = y * GW + x;
          if (!town.free[v]) continue;
          if (dx && dy && (!town.free[uy * GW + x] || !town.free[y * GW + ux])) continue; // no cutting corners
          const total = cost[u] + (dx && dy ? 1.414 : 1) * (1 + (town.sunny[v] ? sunCost : 0));
          if (total >= cost[v] - 1e-4) continue;
          cost[v] = total;
          from[v] = u;
          if (total * 4 < queue.length) queue[Math.floor(total * 4)].push(v);
        }
      }
    }
  }
  return { cost, from };
}

function firstStep(from, to) {
  let u = to;
  while (from[u] >= 0 && from[from[u]] >= 0) u = from[u];
  return u;
}

function buttonsToward(x, y, tx, ty) {
  const d = Math.hypot(tx - x, ty - y);
  if (d < 1) return 0;
  const dx = (tx - x) / d;
  const dy = (ty - y) / d;
  return (dx > 0.38 ? BTN.RIGHT : dx < -0.38 ? BTN.LEFT : 0) | (dy > 0.38 ? BTN.DOWN : dy < -0.38 ? BTN.UP : 0);
}

/** The person that costs least to reach. Runners get away, and drinking in the sun hurts. */
function pickPrey(core, player, town, ways, sunCost) {
  const tick = core.get(GET.TICK);
  const isNoonish = tick > DAY_TICKS / 3 && tick < (DAY_TICKS * 2) / 3;
  let prey = null;
  for (let i = 0; i < PEOPLE; i++) {
    const mood = core.person(i, PERSON.MOOD);
    if (mood === MOOD.AWAY || mood === MOOD.BITTEN) continue;
    const x = core.person(i, PERSON.X) / 16;
    const y = core.person(i, PERSON.Y) / 16;
    const cell = nearestFree(town.free, x, y);
    let cost = ways.cost[cell] + (mood === MOOD.FLEE ? 14 : 0);
    if (!IGNORES_SUN.has(player) && town.sunny[cell]) cost += sunCost * 1.5;
    if (player === 'careful' && isNoonish && core.person(i, PERSON.PARASOL)) cost += 15; // worth more as shade
    if (cost < (prey?.cost ?? FAR)) prey = { x, y, cell, cost };
  }
  return prey;
}

function isWorthIt(core, player, town, prey, x, y) {
  const blood = core.get(GET.BLOOD);
  switch (player) {
    case 'greedy':
    case 'bold': return true;
    case 'camper': return Math.hypot(prey.x - x, prey.y - y) < 48 && !town.sunny[prey.cell];
    case 'careful': return prey.cost < (blood > 850 ? 14 : blood > 600 ? 34 : blood > 350 ? 70 : FAR);
    default: return prey.cost < Math.max(14, blood > 300 ? (core.get(GET.CHAIN) ? 46 : 30) : 70);
  }
}

/** The nearest shade, away from its edges when there is a choice. */
function nearestShade(town, ways) {
  let best = -1;
  let bestCost = FAR;
  for (let c = 0; c < CELLS; c++) {
    if (!town.free[c] || town.sunny[c] || ways.cost[c] >= bestCost) continue;
    let edge = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (town.sunny[c + j * GW + i]) edge++;
    const cost = ways.cost[c] + edge * 0.4;
    if (cost < bestCost) {
      bestCost = cost;
      best = c;
    }
  }
  return best;
}

function decide(core, player, town) {
  const x = core.get(GET.X) / 16;
  const y = core.get(GET.Y) / 16;
  const blood = core.get(GET.BLOOD);
  const sunCost = IGNORES_SUN.has(player) ? 0 : player === 'camper' ? 40 : blood > 700 ? 9 : blood > 400 ? 5 : 2.5;
  const here = nearestFree(town.free, x, y);
  const ways = waysFrom(town, here, sunCost);
  const goTo = (cell) => buttonsToward(x, y, ...middle(firstStep(ways.from, cell)));
  const prey = pickPrey(core, player, town, ways, sunCost);
  const mustRest = RESTS.has(player) && core.get(GET.HIDE) > 0 && blood > 250;
  if (!mustRest && prey && isWorthIt(core, player, town, prey, x, y)) {
    const isNear = Math.hypot(prey.x - x, prey.y - y) < 44 && core.get(GET.REST) === 0;
    return isNear ? buttonsToward(x, y, prey.x, prey.y) | BTN.LUNGE : goTo(prey.cell);
  }
  const shade = nearestShade(town, ways);
  return shade >= 0 && shade !== here ? goTo(shade) : 0;
}

/** Plays one day. `onTick(tick)` is called after every tick. */
export function playDay(core, seed, player, onTick = () => {}) {
  const slices = Array.from({ length: SLICES }, () => ({ ticks: 0, blood: 0, bites: 0, still: 0, sun: 0, looks: 0, shade: 0 }));
  core.reset(seed);
  core.step(0);
  let buttons = 0;
  let bites = 0;
  while (core.get(GET.PHASE) === PHASE.DAY) {
    const tick = core.get(GET.TICK);
    const slice = slices[Math.min(SLICES - 1, Math.floor((tick * SLICES) / DAY_TICKS))];
    if (tick % DECIDE_EVERY === 1) {
      const town = look(core);
      const free = town.free.reduce((a, v) => a + v, 0);
      slice.looks++;
      slice.shade += town.free.reduce((a, v, c) => a + (v && !town.sunny[c] ? 1 : 0), 0) / free;
      buttons = decide(core, player, town);
    } else {
      buttons &= ~BTN.LUNGE;
    }
    slice.ticks++;
    slice.blood += core.get(GET.BLOOD);
    core.step(buttons);
    onTick(tick);
    if (!(buttons & 15) && !core.get(GET.DRINK)) slice.still++;
    if (core.get(GET.EXPOSURE) > 150) slice.sun++;
    slice.bites += core.get(GET.BITES) - bites;
    bites = core.get(GET.BITES);
  }
  return {
    player, seed, slices, bites,
    end: core.get(GET.TICK) / DAY_TICKS,
    isAlive: core.get(GET.PHASE) === PHASE.NIGHT,
    isBurned: core.get(GET.BURNED) === 1,
    score: core.get(GET.SCORE),
    daring: core.get(GET.DARING),
  };
}
