#!/usr/bin/env node
// Writes game/saved_tests.blood: a few nights as links, with what has to come out of them. Run it after raising RULES
// in game/link.blood, never to make a failing test pass.
import fs from 'node:fs';
import { load, playOn, press, BTN, GET, PHASE } from './core.mjs';

const NIGHTS = [
  ['NOVICE', 'novice', 2026, 12, 24, false],
  ['EXPERT', 'expert', 2027, 2, 28, false],
  ['RELAY', 'careless', 2030, 7, 1, true],
];

const parts = NIGHTS.map(([name, player, year, month, day, isRelay]) => {
  const core = load();
  core.x.nwo_set_date(core.handle, year, month, day);
  core.x.nwo_set_learned(core.handle, 1);
  playOn(core, player, (c) => c.get(GET.SINCE) > 10);
  press(core, BTN.STRIKE);
  if (!playOn(core, player, (c) => c.get(GET.PHASE) === PHASE.RESULT)) throw new Error(`${name}: the night did not end`);
  const link = core.link(isRelay);
  const reader = load();
  if (reader.open(link) !== 1) throw new Error(`${name}: the link was refused`);
  const lines = link.match(/.{1,100}/g).map((line) => `    "${line}",`).join('\n');
  const ends = Array.from({ length: reader.get(GET.COUNT) }, (_, i) => reader.get(GET.ENDS + i));
  return { name, lines, count: link.match(/.{1,100}/g).length, ends, score: reader.get(GET.SCORE), hash: reader.sums() };
});

const text = `/// Saved nights, written by \`scripts/save-nights.mjs\`: real links and what has to come out of them.
///
/// If a test here fails, the same buttons lead to another night than before, so every link out there would show
/// something that never happened. Raise RULES in \`link.blood\`, so that old links are refused, and only then run the
/// script again.
namespace night_watch_of_one

priv fn joined(lines: [str]) -> Vec<u8> {
    let all = Vec.with_capacity<u8>(LINK_MOST)
    for line in lines { for i in 0..line.len() { all.push(line.byte(i)) } }
    all
}
${parts.map((p) => `
priv const ${p.name}_LINK: [str; ${p.count}] = [
${p.lines}
]

test "the saved night ${p.name} comes out as it did" {
    let s = new_state()
    assert open_link(mut s, joined(${p.name}_LINK)) == LINK_OPEN
    let stopped: [u32; ${p.ends.length}] = [${p.ends.join(', ')}]
    assert s.count == ${p.ends.length} && s.score() == ${p.score}
    for watch in 0..s.count { assert s.ends[watch].stopped == stopped[watch] }
    assert night_sum(mut s) == ${p.hash}
}
`).join('')}`;
fs.writeFileSync(new URL('../game/saved_tests.blood', import.meta.url), text);
for (const p of parts) console.log(`${p.name}: ${p.ends.length} watches, score ${p.score}, ends ${p.ends.join(' ')}`);
