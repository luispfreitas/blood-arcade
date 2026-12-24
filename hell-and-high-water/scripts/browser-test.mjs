#!/usr/bin/env node
// Plays the page in headless Chromium: keys, touch, a made-up gamepad, leaving, a whole night, and the arcade page.
// Usage: node scripts/browser-test.mjs [folder for screenshots]
// Needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const SHOTS = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const [TITLE, FLYING, , RESULT, PAUSED] = [0, 1, 2, 3, 4];

// A page like the arcade's: it keeps its games in window.Arcade.carts and mounts one into its stage.
const ARCADE = `<!DOCTYPE html><link rel="icon" href="data:,"><style>html,body{margin:0;height:100%}#stage{height:100%;display:flex}</style><div id="stage"></div>
<script>window.Arcade = { carts: {} }; window.escapes = 0; addEventListener('keydown', (e) => { if (e.key === 'Escape') escapes++; });</script>
<script src="/site-adapter.js"></script><script>window.leave = Arcade.carts['hell-and-high-water'].mount(document.getElementById('stage'));</script>`;

let failures = 0;
function check(name, isOk, note = '') {
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
  if (!isOk) failures++;
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of ['/usr/lib/node_modules/@playwright/cli/node_modules/playwright', 'playwright']) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error('Playwright not found');
}

const server = http.createServer((request, response) => {
  const name = path.normalize(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html');
  if (name === '/arcade.html') return response.writeHead(200, { 'content-type': 'text/html' }).end(ARCADE);
  const file = path.join(WEB, name);
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await loadPlaywright().chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--autoplay-policy=user-gesture-required'],
});

/** Opens the page in a window of its own, with a few ways to look at the game. */
async function open(options = {}, { url = '/', before, kept } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => !/^(data:|blob:)/.test(r.url()) && !r.url().startsWith(origin) && problems.push(`outside: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  if (kept) await context.addInitScript((all) => { for (const [k, v] of Object.entries(all)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, kept);
  if (before) await before(page, context);
  await page.goto(origin + url);
  const target = () => (url === '/' || url.startsWith('/?') ? page.mainFrame() : page.frames()[1]);
  await page.waitForFunction(() => window.__hw || frames[0]?.__hw);
  const get = (what) => target().evaluate((key) => window.__hw.get(key), what);
  return {
    page, problems, context, get, target,
    shot: async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); },
    until: (what, value) => target().waitForFunction(([key, it]) => window.__hw.get(key) === it, [what, value], { timeout: 8000 }),
    hold: async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); },
    done: async (name) => { check(`${name}: no errors, nothing from outside`, problems.length === 0, problems.join(' | ')); await context.close(); },
  };
}

const kept = { lf_arcade_hell_and_high_water_valleys: '{"3":21500}', lf_arcade_hell_and_high_water_valley: '3' };

async function desktop() {
  const g = await open();
  await g.page.waitForTimeout(1500);
  await g.shot('desktop-title');
  check('a new player starts on the lesson', (await g.get('PHASE')) === TITLE && (await g.get('ROW')) === 2);
  check('no sound before a key', (await g.page.evaluate(() => window.__hw.audio())) === 'none');
  await g.page.keyboard.press('Space');
  await g.until('LESSON', 1);
  check('Space starts the lesson', (await g.get('PHASE')) === FLYING);
  await g.page.waitForTimeout(300);
  check('the first key allows sound', (await g.page.evaluate(() => window.__hw.audio())) === 'running');
  await g.shot('desktop-lesson');
  await g.page.keyboard.press('Escape');
  await g.until('PHASE', PAUSED);
  await g.page.keyboard.press('ArrowUp');
  await g.page.keyboard.press('Enter');
  await g.until('PHASE', TITLE);
  check('LEAVE goes back to the title, on FLY', (await g.get('ROW')) === 0);

  await g.hold('ArrowDown', 60);
  await g.hold('ArrowRight', 60);
  await g.until('VALLEY', 2);
  await g.page.keyboard.press('Enter');
  await g.until('PHASE', FLYING);
  const from = [await g.get('X'), await g.get('Y')];
  await g.hold('ArrowRight', 400);
  await g.hold('KeyS', 400);
  const to = [await g.get('X'), await g.get('Y')];
  check('arrows and WASD fly the helicopter', to[0] > from[0] + 5 && to[1] > from[1] + 5, `${from} to ${to}`);

  const start = await g.page.evaluate(() => [window.__hw.get('CLOCK'), performance.now()]);
  await g.page.waitForTimeout(1500);
  const end = await g.page.evaluate(() => [window.__hw.get('CLOCK'), performance.now()]);
  const rate = ((start[0] - end[0]) / (end[1] - start[1])) * 1000;
  check('the night runs at 60 ticks a second', rate > 57 && rate < 63, rate.toFixed(1));

  await g.page.keyboard.press('KeyM');
  await g.until('MUTED', 1);
  await g.page.waitForTimeout(50);
  check('M turns the sound off, and the page keeps it', (await g.page.evaluate(() => localStorage.lf_arcade_hell_and_high_water_muted)) === '1' && (await g.page.locator('#sound').textContent()) === 'Sound off');
  await g.page.locator('#pause').click();
  await g.until('PHASE', PAUSED);
  await g.shot('desktop-pause');
  await g.page.locator('#pause').click();
  await g.until('PHASE', FLYING);
  check('the button pauses and goes on', true);

  await g.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('leaving the window pauses at once', (await g.get('PHASE')) === PAUSED);
  await g.page.keyboard.press('KeyP');
  await g.page.waitForTimeout(80);
  check('the P that comes back does not start the night again', (await g.get('PHASE')) === PAUSED);
  await g.page.keyboard.press('Enter');
  await g.until('PHASE', FLYING);
  await g.page.reload();
  await g.page.waitForFunction(() => window.__hw);
  check('the valley and the sound setting are kept', (await g.get('VALLEY')) === 2 && (await g.get('MUTED')) === 1);
  await g.done('desktop');
}

/** A whole night with a clock that runs as fast as the computer can. */
async function wholeNight() {
  const g = await open({}, { kept: { lf_arcade_hell_and_high_water_valleys: '{"4":100}' }, before: (page) => page.clock.install() });
  const run = (ms) => g.page.clock.runFor(ms);
  await run(500);
  check('somebody with a best starts on FLY', (await g.get('ROW')) === 0);
  await g.page.keyboard.press('Enter');
  await run(100);
  check('Enter starts a night', (await g.get('PHASE')) === FLYING);
  await run(60000);
  await g.shot('desktop-night');
  await run(125000);
  await run(9000);
  check('after three minutes and the rain comes the result', (await g.get('PHASE')) === RESULT);
  await run(4000);
  await g.shot('desktop-result');
  const points = await g.get('POINTS');
  const stored = await g.page.evaluate(() => [localStorage.lf_arcade_hell_and_high_water_best, localStorage.lf_arcade_hell_and_high_water_valleys]);
  const night = JSON.parse(stored[1]);
  check('the best is kept, for the valley and for all', night[1] > 0 && night[4] === 100 && Number(stored[0]) === Math.max(night[1], 100), `${points} points, kept ${stored}`);
  await g.page.keyboard.press('ArrowDown');
  await run(60);
  await g.page.keyboard.press('Space');
  await run(60);
  check('NEXT VALLEY starts it', (await g.get('PHASE')) === FLYING && (await g.get('VALLEY')) === 2);
  await g.done('whole night');
}

async function pad() {
  const g = await open({}, {
    kept, before: (page) => page.addInitScript(() => {
      window.fakePad = { connected: true, index: 0, id: 'made-up', mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
      navigator.getGamepads = () => [window.fakePad];
    }),
  });
  const set = (button, pressed) => g.page.evaluate(([b, p]) => { window.fakePad.buttons[b].pressed = p; }, [button, pressed]);
  const press = async (button) => { await set(button, true); await g.page.waitForTimeout(60); await set(button, false); await g.page.waitForTimeout(60); };
  const stick = (x, y) => g.page.evaluate((axes) => { window.fakePad.axes = axes; }, [x, y, 0, 0]);
  await g.page.waitForTimeout(100);
  await press(0);
  check('gamepad: the bottom button starts', (await g.get('PHASE')) === FLYING);
  const from = [await g.get('X'), await g.get('Y')];
  await stick(-0.8, 0.8);
  await g.page.waitForTimeout(500);
  await stick(0.1, 0);
  const to = [await g.get('X'), await g.get('Y')];
  check('gamepad: the stick flies', to[0] < from[0] - 5 && to[1] > from[1] + 5, `${from} to ${to}`);
  await press(9);
  check('gamepad: Start pauses', (await g.get('PHASE')) === PAUSED);
  await press(1);
  check('gamepad: the right button goes back', (await g.get('PHASE')) === FLYING);
  await g.done('gamepad');
}

async function phone(name, width, height) {
  const g = await open({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { kept });
  await g.page.waitForTimeout(900);
  await g.shot(`${name}-title`);
  const boxes = await g.page.evaluate(() => ['screen', 'dpad', 'drop', 'touch-pause'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }));
  const fits = boxes.every(([l, t, r, b]) => l >= 0 && t >= 0 && r <= width + 1 && b <= height + 1);
  const [screen, dpad, drop, stop] = boxes;
  const isOver = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  check(`${name}: everything is on the screen and nothing covers another control`, fits && !isOver(dpad, drop) && !isOver(dpad, stop) && !isOver(drop, stop), JSON.stringify(boxes));
  check(`${name}: the picture is wide enough`, screen[2] - screen[0] >= Math.min(width, 480), `${screen[2] - screen[0]} px`);
  await g.page.touchscreen.tap((drop[0] + drop[2]) / 2, (drop[1] + drop[3]) / 2);
  await g.until('PHASE', FLYING);
  const client = await g.context.newCDPSession(g.page);
  const touch = (type, points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const [mx, my] = [(dpad[0] + dpad[2]) / 2, (dpad[1] + dpad[3]) / 2];
  const from = [await g.get('X'), await g.get('Y')];
  await touch('touchStart', [[mx + 40, my]]);
  await g.page.waitForTimeout(400);
  await touch('touchMove', [[mx, my + 45]]);
  await g.page.waitForTimeout(700);
  await g.shot(`${name}-flight`);
  await touch('touchEnd', []);
  const to = [await g.get('X'), await g.get('Y')];
  check(`${name}: one thumb steers`, to[0] > from[0] + 5 && to[1] > from[1] + 5, `${from} to ${to}`);
  await g.page.touchscreen.tap((stop[0] + stop[2]) / 2, (stop[1] + stop[3]) / 2);
  await g.until('PHASE', PAUSED);
  await g.shot(`${name}-pause`);
  await g.done(name);
}

async function calm() {
  const g = await open({ reducedMotion: 'reduce' }, { kept });
  await g.page.waitForTimeout(3500); // it burns for a moment first, so that there is something to see
  const before = await g.get('X');
  const sum = () => g.page.evaluate(() => { const d = document.getElementById('game').getContext('2d').getImageData(0, 0, 512, 288).data; let s = 0; for (let i = 0; i < d.length; i += 4) s = (s * 31 + d[i] + d[i + 1] + d[i + 2]) >>> 0; return s; });
  const first = await sum();
  await g.page.waitForTimeout(500);
  const [second, x] = [await sum(), await g.get('X')];
  check('reduced motion: the title stands still', (await g.get('CALM')) === 1 && second === first && x === before, `${first} ${second}, ${before} ${x}`);
  await g.done('reduced motion');
}

async function arcade() {
  const g = await open({ viewport: { width: 1000, height: 700 } }, { url: '/arcade.html', kept: { ...kept, lf_arcade_mute: '1' } });
  await g.page.waitForTimeout(600);
  await g.shot('arcade');
  check('arcade: the sound setting of the site counts', (await g.get('MUTED')) === 1);
  await g.page.evaluate(() => localStorage.setItem('lf_arcade_mute', '0'));
  await g.until('MUTED', 0);
  await g.page.keyboard.press('Enter');
  await g.until('PHASE', FLYING);
  check('arcade: keys work without a click', true);
  await g.page.keyboard.press('Escape');
  await g.until('PHASE', PAUSED);
  check('arcade: Escape pauses first', (await g.page.evaluate(() => window.escapes)) === 0);
  await g.page.keyboard.press('Escape');
  await g.page.waitForFunction(() => window.escapes === 1);
  check('arcade: and leaves then', true);
  await g.page.evaluate(() => window.leave());
  check('arcade: cleaning up takes the game away', (await g.page.locator('iframe').count()) === 0);
  await g.done('arcade');
}

try {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const all = [desktop, wholeNight, pad, () => phone('phone-sideways', 844, 390), () => phone('phone-small', 667, 375), () => phone('phone-upright', 390, 844), () => phone('tablet', 1024, 768), calm, arcade];
  // Three at a time. The first one measures the speed.
  const work = async () => { for (let part = all.shift(); part; part = all.shift()) await part().catch((error) => check(String(part).slice(0, 60), false, error.message)); };
  await Promise.all([work(), work(), work()]);
} finally {
  await browser.close();
  server.close();
}
process.exit(failures ? 1 : 0);
