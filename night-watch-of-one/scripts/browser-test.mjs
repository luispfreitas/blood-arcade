#!/usr/bin/env node
// Plays the page in headless Chromium: keyboard, touch, a gamepad, links, leaving, and as a cartridge. Its parts run
// three at a time and take well under a minute.
// Usage: node scripts/browser-test.mjs [folder for pictures]   (needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { GET, PHASE, MODE, PLAYERS } from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PICTURES = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
if (PICTURES) fs.mkdirSync(PICTURES, { recursive: true });

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of ['playwright', '/usr/lib/node_modules/@playwright/cli/node_modules/playwright']) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error('Playwright not found');
}

/* A page like the arcade's, for the cartridge. */
const HOST = `<!DOCTYPE html><title>Arcade</title><link rel="icon" href="data:,"><style>body{margin:0;height:100vh;display:flex}#s{flex:1;display:flex}</style><div id="s"></div>
<script>window.Arcade={carts:{}};window.escapes=0;addEventListener('keydown',(e)=>{if(e.key==='Escape')escapes++})</script><script src="/site-adapter.js"></script>
<script>window.takeOut=Arcade.carts['night-watch-of-one'].mount(document.getElementById('s'))</script>`;

const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname;
  if (name === '/host') return response.writeHead(200, { 'content-type': 'text/html' }).end(HOST);
  const file = path.join(ROOT, 'web', path.normalize(name).replace(/\/$/, '/index.html'));
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await loadPlaywright().chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=user-gesture-required'],
});

/** Everything a part needs: a fresh browser profile, its checks, and helpers that talk to the page. */
async function run(name, options, part) {
  const lines = [];
  const problems = [];
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], ...options });
  const check = (what, isOk, note = '') => lines.push([isOk, `${name}: ${what}`, note]);
  const watch = (page) => {
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(String(e)));
    page.on('request', (r) => !r.url().startsWith(origin) && !r.url().startsWith('data:') && problems.push(`outside: ${r.url()}`));
    return page;
  };
  const open = async (address = '/') => {
    const page = watch(await context.newPage());
    await page.goto(origin + address);
    await page.waitForFunction(() => window.nightWatch?.ready || window.nightWatch?.error);
    return page;
  };
  const get = (page, what) => page.evaluate((n) => window.nightWatch.get(n), GET[what]);
  /** Runs the core ahead, with a made-up player at the buttons in every watch, until a phase begins. */
  const runTo = (page, phase, player = 'steady', tick = 0) => page.evaluate(([to, id, from]) => {
    const { exports: x, handle } = window.nightWatch.core();
    const audio = x.blood_alloc(4096, 16);
    for (let i = 0; i < 40000; i++) {
      if (x.nwo_get(handle, 0) === to && x.nwo_get(handle, 13) >= from) return true;
      x.nwo_step(handle, x.nwo_get(handle, 0) === 2 ? x.nwo_think(handle, id) : 0, audio, 2048);
    }
    return false;
  }, [phase, PLAYERS.indexOf(player), tick]);
  const until = (page, what, value) => page.waitForFunction(([n, v]) => window.nightWatch.get(n) === v, [GET[what], value], { timeout: 8000 });
  const picture = async (page, file) => {
    if (!PICTURES) return;
    await page.waitForTimeout(60);
    await page.screenshot({ path: path.join(PICTURES, `${file}.png`) });
  };
  try {
    await part({ context, check, watch, open, get, runTo, until, picture });
  } catch (err) {
    check('runs to its end', false, String(err).split('\n')[0]);
  }
  check('no errors and nothing from outside', problems.length === 0, problems.join(' | '));
  await context.close();
  return lines;
}

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PARTS = [
  () => run('keyboard', DESKTOP, async ({ check, open, get, until, runTo, picture }) => {
    const page = await open();
    await picture(page, 'desktop-title');
    check('the title waits, with the cursor on the lesson for a newcomer', (await get(page, 'PHASE')) === PHASE.TITLE && (await get(page, 'MENU')) === 1);
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await until(page, 'MODE', MODE.LESSON);
    await page.keyboard.press('Enter');
    await until(page, 'PHASE', PHASE.WATCH);
    const start = await page.evaluate(() => [window.nightWatch.get(13), performance.now()]);
    await page.waitForTimeout(1500);
    const end = await page.evaluate(() => [window.nightWatch.get(13), performance.now()]);
    const rate = ((end[0] - start[0]) / (end[1] - start[1])) * 1000;
    check('it runs at 60 ticks a second', rate > 56 && rate < 64, rate.toFixed(1));

    await page.keyboard.press('Escape');
    await until(page, 'PHASE', PHASE.PAUSED);
    const tick = await get(page, 'TICK');
    await page.waitForTimeout(200);
    check('Escape pauses', (await get(page, 'TICK')) === tick);
    await picture(page, 'desktop-pause');
    await page.keyboard.press('Escape');
    await until(page, 'PHASE', PHASE.WATCH);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    check('leaving the window pauses at once', (await get(page, 'PHASE')) === PHASE.PAUSED);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check('the Escape that brings the player back does not end the pause', (await get(page, 'PHASE')) === PHASE.PAUSED);
    await page.keyboard.press('Space');
    await until(page, 'PHASE', PHASE.WATCH);
    check('Space goes on', true);

    check('sound starts with the first key', await page.evaluate(() => navigator.userActivation.hasBeenActive));
    await page.keyboard.press('KeyM');
    check('M mutes and is remembered', (await page.evaluate(() => localStorage.getItem('lf_arcade_night_watch_of_one_muted'))) === '1' && (await page.locator('#btn-sound').textContent()) === 'Sound off');
    await runTo(page, PHASE.RESULT);
    await page.waitForTimeout(100);
    check('the lesson is remembered', (await page.evaluate(() => localStorage.getItem('lf_arcade_night_watch_of_one_learned'))) === '1');
    await page.reload();
    await page.waitForFunction(() => window.nightWatch?.ready);
    check('after a reload the cursor is on tonight', (await get(page, 'MENU')) === 0);
    check('and the sound is still off', (await page.locator('#btn-sound').textContent()) === 'Sound off');
  }),

  () => run('links', DESKTOP, async ({ check, open, get, until, runTo, picture }) => {
    const page = await open();
    await page.evaluate(() => localStorage.setItem('lf_arcade_night_watch_of_one_learned', '1'));
    await page.reload();
    await page.waitForFunction(() => window.nightWatch?.ready);
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await until(page, 'PHASE', PHASE.READY);
    check('there is no link before there is a night', await page.locator('#links').isHidden());
    await runTo(page, PHASE.WATCH, 'novice', 1400);
    await runTo(page, PHASE.RESULT, 'novice');
    await until(page, 'PHASE', PHASE.RESULT);
    await page.waitForTimeout(1200);
    await picture(page, 'desktop-result');
    const [night, score, count] = [await get(page, 'NIGHT'), await get(page, 'SCORE'), await get(page, 'COUNT')];
    const best = await page.evaluate(() => JSON.parse(localStorage.getItem('lf_arcade_night_watch_of_one_nights')));
    check('the best score is kept for its night', best[night] === score, JSON.stringify(best));

    await page.locator('#btn-replay').click();
    const replay = await page.evaluate(() => navigator.clipboard.readText());
    check('the button copies a replay link', replay.startsWith(`${origin}/#replay=`) && (await page.locator('#said').textContent()).includes('copied'), `${replay.length} letters`);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(150);
    const relay = await page.evaluate(() => navigator.clipboard.readText());
    check('R copies a relay link', relay.startsWith(`${origin}/#relay=`), `${relay.length} letters`);

    const viewer = await open(replay.slice(origin.length));
    check('a replay link opens the same night', (await get(viewer, 'PHASE')) === PHASE.WELCOME && (await get(viewer, 'NIGHT')) === night && (await get(viewer, 'SCORE')) === score && (await get(viewer, 'COUNT')) === count);
    await viewer.waitForTimeout(100);
    await viewer.keyboard.press('Space');
    await until(viewer, 'PHASE', PHASE.WATCH);
    await runTo(viewer, PHASE.WATCH, 'idler', 900);
    await picture(viewer, 'desktop-replay');
    await runTo(viewer, PHASE.RESULT, 'idler');
    check('and shows it to its end', (await get(viewer, 'SCORE')) === score && (await get(viewer, 'IS_BEST')) === 0);

    const friend = await open(relay.slice(origin.length));
    await picture(friend, 'desktop-relay');
    await friend.waitForTimeout(100);
    await friend.keyboard.press('Space');
    await until(friend, 'PHASE', PHASE.READY);
    check('a relay link begins with the fourth watch', (await get(friend, 'WATCH')) === 3 && (await get(friend, 'MODE')) === MODE.RELAY);

    await viewer.evaluate(() => { location.hash = 'replay=AQAAnonsense'; });
    await until(viewer, 'PHASE', PHASE.TITLE);
    await picture(viewer, 'desktop-broken-link');
    check('a damaged link leads to the title', true);
    const plain = await open('/#help');
    check('any other address is just the game', (await get(plain, 'PHASE')) === PHASE.TITLE);
  }),

  () => run('gamepad', DESKTOP, async ({ check, open, get, until, picture }) => {
    const page = await open();
    await page.evaluate(() => {
      window.pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
      navigator.getGamepads = () => [window.pad];
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    const press = async (button) => {
      await page.evaluate((b) => { window.pad.buttons[b].pressed = true; }, button);
      await page.waitForTimeout(60);
      await page.evaluate((b) => { window.pad.buttons[b].pressed = false; }, button);
      await page.waitForTimeout(60);
    };
    await page.waitForTimeout(250);
    await press(0);
    check('the bottom button confirms', (await get(page, 'PHASE')) === PHASE.READY);
    await until(page, 'PHASE', PHASE.WATCH);
    await picture(page, 'desktop-gamepad');
    await press(9);
    check('Start pauses', (await get(page, 'PHASE')) === PHASE.PAUSED);
    await press(9);
    await until(page, 'PHASE', PHASE.WATCH);
    await page.evaluate(() => { navigator.getGamepads = () => []; });
    await until(page, 'PHASE', PHASE.PAUSED);
    check('a pad that drops out pauses', true);
  }),

  () => run('cartridge', { viewport: { width: 1000, height: 600 } }, async ({ context, check, watch, picture }) => {
    const page = watch(await context.newPage());
    await page.goto(`${origin}/host`);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForFunction(() => window.nightWatch?.ready);
    const box = await page.locator('iframe').boundingBox();
    const canvas = await frame.locator('#game').boundingBox();
    await picture(page, 'cartridge');
    check('the picture fills the frame', Math.abs(box.width / box.height - 16 / 9) < 0.02 && canvas.width >= box.width * 0.9, `${Math.round(canvas.width)} of ${Math.round(box.width)}`);
    check('the page round it is gone', await frame.locator('.help').isHidden());
    await frame.waitForTimeout(250);
    await page.keyboard.press('Space');
    await frame.waitForFunction(() => window.nightWatch.get(0) === 1);
    check('keys reach it without a click', true);
    await page.keyboard.press('Escape');
    await frame.waitForFunction(() => window.nightWatch.get(0) === 7);
    check('Escape pauses', (await page.evaluate(() => window.escapes)) === 0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.escapes === 1);
    check('Escape on the pause screen leads out', true);
    await page.evaluate(() => { localStorage.setItem('lf_arcade_mute', '1'); });
    await frame.waitForFunction(() => document.getElementById('btn-sound').textContent === 'Sound off');
    check('the arcade mutes it', true);
    await page.evaluate(() => window.takeOut());
    check('it can be taken out', (await page.locator('iframe').count()) === 0);
  }),

  () => run('reduced motion', { ...DESKTOP, reducedMotion: 'reduce' }, async ({ check, open, until, runTo }) => {
    const page = await open();
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await until(page, 'PHASE', PHASE.READY);
    await runTo(page, PHASE.WATCH);
    // With nothing on the ground yet, the heart is all that could move: two pictures half a beat apart are the same.
    const heart = () => page.evaluate(() => {
      const c = document.getElementById('game').getContext('2d');
      return [...c.getImageData(172, 70, 40, 32).data].join();
    });
    const [a, b] = [await heart(), (await page.waitForTimeout(350), await heart())];
    check('the heart does not pulse', a === b);
  }),
];

const PHONES = [
  ['phone-upright', 390, 844, 3], ['small-phone-upright', 320, 568, 2], ['phone-sideways', 844, 390, 3],
  ['small-phone-sideways', 667, 375, 2], ['smallest-phone-sideways', 568, 320, 2], ['tablet-upright', 820, 1180, 2],
];
for (const [name, width, height, deviceScaleFactor] of PHONES) {
  PARTS.push(() => run(name, { viewport: { width, height }, deviceScaleFactor, hasTouch: true, isMobile: true }, async ({ context, check, open, get, until, runTo, picture }) => {
    const page = await open();
    await picture(page, `${name}-title`);
    const boxes = await page.evaluate(() => Object.fromEntries(['#screen', '#dpad', '.t-strike', '.t-dash', '.t-system', '.t-start'].map((s) => {
      const b = document.querySelector(s).getBoundingClientRect();
      return [s, [b.left, b.top, b.right, b.bottom]];
    })));
    const all = Object.entries(boxes);
    check('everything is on the screen', all.every(([, [l, t, r, b]]) => l >= -0.5 && t >= -0.5 && r <= width + 0.5 && b <= height + 0.5));
    const cross = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
    const place = await page.evaluate(() => document.documentElement.dataset.pad);
    const [isOver, isBeside] = [place === 'over', place === 'beside']; // there the controls may cover the lower corners
    // STRIKE and DASH are round, so their boxes may touch corners.
    const clashes = all.flatMap(([a, x], i) => all.slice(i + 1).filter(([, y]) => cross(x, y)).map(([b]) => `${a}${b}`))
      .filter((pair) => pair !== '.t-strike.t-dash' && !(isOver && pair.startsWith('#screen')) && !(isBeside && /^#screen(#dpad|.t-strike|.t-dash)$/.test(pair)));
    check('nothing covers anything else', clashes.length === 0, clashes.join(' '));

    const touch = await context.newCDPSession(page);
    const at = (s, dx = 0.5, dy = 0.5) => ({ x: boxes[s][0] + (boxes[s][2] - boxes[s][0]) * dx, y: boxes[s][1] + (boxes[s][3] - boxes[s][1]) * dy });
    const down = (...points) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points.map((p, id) => ({ ...p, id })) });
    const up = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const tap = async (s, dx) => { await down(at(s, dx)); await page.waitForTimeout(50); await up(); };
    await page.waitForTimeout(250);
    await tap('.t-strike');
    await until(page, 'PHASE', PHASE.READY);
    await tap('.t-start');
    await until(page, 'PHASE', PHASE.WATCH);
    await runTo(page, PHASE.WATCH, 'idler', 120);
    await down(at('#dpad', 0.95, 0.5), at('.t-strike'));
    await page.waitForTimeout(120);
    check('d-pad and STRIKE work together', await page.evaluate(() => document.querySelector('.a-right').classList.contains('is-down') && document.querySelector('.t-strike').classList.contains('is-down')));
    await picture(page, `${name}-lesson`);
    await up();
    await page.waitForTimeout(60);
    check('letting go lets go', await page.evaluate(() => document.querySelectorAll('.is-down').length === 0));
    await runTo(page, PHASE.RESULT);
    await until(page, 'PHASE', PHASE.RESULT);
    await page.waitForTimeout(900);
    await tap('.t-strike'); // to tonight
    await until(page, 'PHASE', PHASE.READY);
    for (let watch = 0; watch < 3; watch++) await runTo(page, PHASE.REWIND, 'novice').then(() => runTo(page, PHASE.WATCH, 'novice', 5));
    await runTo(page, PHASE.WATCH, 'novice', 1000);
    await picture(page, `${name}-watch`);
    await tap('.t-system', 0.15);
    await runTo(page, PHASE.RESULT, 'novice');
    if ((await get(page, 'PHASE')) !== PHASE.RESULT) { // the tap has paused it
      await tap('.t-strike');
      await until(page, 'PHASE', PHASE.WATCH);
      await runTo(page, PHASE.RESULT, 'novice');
    }
    await page.waitForTimeout(1200);
    await picture(page, `${name}-result`);
    check('the link buttons are there', await page.locator('#btn-replay').isVisible());
  }));
}

let failures = 0;
const queue = [...PARTS];
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) {
    for (const [isOk, name, note] of await queue.shift()()) {
      console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
      if (!isOk) failures++;
    }
  }
}));
await browser.close();
server.close();
process.exit(failures ? 1 : 0);
