// Loads the wasm core for the Node scripts and names its numbers.
import fs from 'node:fs';

export const WATCHES = 6;
export const WATCH_TICKS = 1800;
export const BLOOD_MAX = 1800;
export const PLAYERS = ['idler', 'careless', 'camper', 'novice', 'steady', 'expert'];

const WASM = process.env.NWO_WASM ?? new URL('../web/night-watch-of-one.wasm', import.meta.url);

export function load() {
  const x = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASM)), {}).exports;
  x.__wasm_call_ctors?.();
  const handle = x.nwo_create();
  return {
    x,
    handle,
    world: (what) => x.nwo_world(handle, what),
    /** Lets a made-up player fight one watch, after the watches before it. */
    fight(night, watch, player, seed) {
      x.nwo_try(handle, night, watch, PLAYERS.indexOf(player), seed);
      const range = (from, count) => Array.from({ length: count }, (_, i) => x.nwo_world(handle, from + i));
      const packs = x.nwo_world(handle, 5);
      return {
        blood: x.nwo_world(handle, 2),
        stopped: x.nwo_world(handle, 3) || WATCH_TICKS,
        lost: x.nwo_world(handle, 4),
        kills: range(10, watch + 1),
        falls: range(20, watch + 1),
        drunk: range(100, packs),
        counts: range(200, packs),
      };
    },
  };
}
