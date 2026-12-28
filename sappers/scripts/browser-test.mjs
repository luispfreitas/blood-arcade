#!/usr/bin/env node
// Plays the page in headless Chromium: keys, two players, a made-up gamepad, touch, leaving, storage and the arcade page.
// Usage: node scripts/browser-test.mjs   (needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium)
//        SHOTS=folder also keeps a picture of every screen size
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { FramePacer } from '../web/frame-pacer.js';
import { GET, MODE, PHASE, MINER } from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const SHOTS = process.env.SHOTS;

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

const ARCADE = `<!DOCTYPE html><title>arcade</title><link rel="icon" href="data:,"><body style="margin:0;height:100vh;display:flex"><script>
  window.Arcade = { carts: {} }; window.escapes = 0; addEventListener('keydown', (e) => { if (e.key === 'Escape') escapes++; });
</script><script src="/site-adapter.js"></script><script>window.eject = Arcade.carts.sappers.mount(document.body);</script></body>`;

const server = http.createServer((request, response) => {
  const name = path.normalize(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html');
  if (name === '/arcade.html') return response.writeHead(200, { 'content-type': 'text/html' }).end(ARCADE);
  const file = path.join(ROOT, 'web', name);
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await loadPlaywright().chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
const problems = [];

/** Waits until the title takes a press: a menu that has just opened ignores the first 10 ticks (game/match.blood). */
const titleIsReady = (page) => page.evaluate(() => new Promise((resolve) => {
  let frames = 0;
  const count = () => (++frames > 20 ? resolve() : requestAnimationFrame(count));
  count();
}));

/** Opens the page in a browser of its own, with nothing stored. */
async function open(options = {}, address = '/', before = null) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 760 }, ...options });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()) && problems.push(`outside: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  if (before) await page.addInitScript(before);
  await page.goto(origin + address);
  if (address !== '/arcade.html') {
    await page.waitForFunction(() => window.__sappers);
    await titleIsReady(page);
  }
  const get = (what) => page.evaluate((n) => window.__sappers.get(n), what);
  const miner = (who, what) => page.evaluate(([w, n]) => window.__sappers.miner(w, n), [who, what]);
  const until = (what, value) => page.waitForFunction(([n, v]) => window.__sappers.get(n) === v, [what, value], { timeout: 20000 });
  const hold = async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
  return { page, get, miner, until, hold, context };
}

try {
  pacing();
  await Promise.all([alone(), two(), gamepad()]);
  await Promise.all([touchScreens(), arcade(), calm()]);
  check('no errors and nothing from outside', problems.length === 0, problems.join(' | '));
} finally {
  await browser.close();
  server.close();
}
process.exit(failures ? 1 : 0);

/** The game runs at the same speed whatever the screen does. */
function pacing() {
  const speeds = [50, 59.94, 60, 75, 90, 120, 144, 165, 240].map((rate) => {
    const pacer = new FramePacer();
    let steps = 0;
    for (let i = 0; i <= rate * 20; i++) steps += pacer.steps(Math.round((i * 1000) / rate * 10) / 10);
    return steps / 20;
  });
  check('60 ticks a second on screens from 50 to 240 Hz', speeds.every((s) => Math.abs(s - 60) < 0.4), speeds.map((s) => s.toFixed(1)).join(' '));
}

async function alone() {
  const { page, get, miner, until, hold, context } = await open();
  check('the page opens on the title', (await get(GET.MODE)) === MODE.TITLE);
  if (SHOTS) await page.waitForTimeout(1500).then(() => page.screenshot({ path: path.join(SHOTS, 'desktop-title.png') }));
  await page.keyboard.press('ArrowRight');
  await until(GET.LEVEL, 1);
  await page.keyboard.press('Enter');
  await until(GET.MODE, MODE.ALONE);
  check('Enter starts a match against the computer', true);
  check('there is sound after the first key', await page.waitForFunction(() => window.__sappers.sound() === 'running').then(() => true, () => false));
  await until(GET.PHASE, PHASE.PLAY);
  const x = await miner(0, MINER.X);
  await hold('ArrowRight', 160);
  const right = await miner(0, MINER.X);
  await hold('KeyA', 260);
  check('arrows and WASD move the miner', right > x && (await miner(0, MINER.X)) < right, `${x} ${right} ${await miner(0, MINER.X)}`);
  await page.keyboard.down('Space');
  await page.waitForTimeout(80);
  check('Space jumps', (await miner(0, MINER.GROUND)) === 0);
  await page.keyboard.up('Space');

  const start = await page.evaluate(() => [window.__sappers.get(13), performance.now()]);
  await page.waitForTimeout(1200);
  const end = await page.evaluate(() => [window.__sappers.get(13), performance.now()]);
  const rate = ((end[0] - start[0]) / (end[1] - start[1])) * 1000;
  check('the page runs 60 ticks a second', rate > 55 && rate < 65, rate.toFixed(1));

  await page.keyboard.press('KeyP');
  await until(GET.PAUSED, 1);
  const stopped = await get(GET.TICKS);
  await page.waitForTimeout(200);
  check('P pauses', (await get(GET.TICKS)) === stopped);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'desktop-pause.png') });
  await page.keyboard.press('KeyP');
  await until(GET.PAUSED, 0);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('leaving the window pauses', (await get(GET.PAUSED)) === 1);
  await page.keyboard.press('KeyM');
  await until(GET.MUTED, 1);
  await page.locator('#pause').click();
  await until(GET.PAUSED, 0);
  check('the button of the page goes on', true);

  await page.reload();
  await page.waitForFunction(() => window.__sappers);
  check('level and sound are kept', (await get(GET.LEVEL)) === 1 && (await get(GET.MUTED)) === 1);
  await page.evaluate(() => localStorage.setItem('lf_arcade_sappers_best_hard', '4'));
  await page.reload();
  await page.waitForFunction(() => window.__sappers);
  check('the best result comes back', (await get(GET.BEST + 2)) === 4);
  await context.close();
}

async function two() {
  const { page, get, miner, until, hold, context } = await open();
  await page.keyboard.press('ArrowDown');
  await until(GET.CHOICE, 1);
  await page.keyboard.press('Space');
  await until(GET.MODE, MODE.TWO);
  if (SHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: path.join(SHOTS, 'desktop-two.png') }));
  await until(GET.PHASE, PHASE.PLAY);
  const before = [await miner(0, MINER.X), await miner(1, MINER.X)];
  await hold('KeyD', 120);
  const first = [await miner(0, MINER.X), await miner(1, MINER.X)];
  await hold('ArrowLeft', 120);
  const second = [await miner(0, MINER.X), await miner(1, MINER.X)];
  check('WASD moves only player 1, the arrows only player 2',
    first[0] > before[0] && first[1] === before[1] && second[1] < first[1], `${before} / ${first} / ${second}`);
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyK');
  await page.waitForTimeout(80);
  check('F and K jump, without a number pad', (await miner(0, MINER.GROUND)) === 0 && (await miner(1, MINER.GROUND)) === 0);
  await page.keyboard.up('KeyF');
  await page.keyboard.up('KeyK');
  await context.close();
}

/** A pad that is not there: the page asks navigator.getGamepads and gets this. */
function fakePads() {
  window.pads = [];
  navigator.getGamepads = () => window.pads;
  window.addPad = (index) => {
    window.pads[index] = { index, id: `pad ${index}`, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  };
  window.push = (index, button, isDown) => { window.pads[index].buttons[button].pressed = isDown; };
}

async function gamepad() {
  const { page, get, miner, until, context } = await open({}, '/', fakePads);
  await page.bringToFront();
  const push = async (index, button, ms = 60) => {
    await page.evaluate(([i, b]) => window.push(i, b, true), [index, button]);
    await page.waitForTimeout(ms);
    await page.evaluate(([i, b]) => window.push(i, b, false), [index, button]);
    await page.waitForTimeout(40);
  };
  await page.evaluate(() => { window.addPad(0); window.addPad(1); });
  await page.waitForTimeout(250);
  await push(0, 13);
  check('a gamepad works the menu', (await get(GET.CHOICE)) === 1);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'desktop-pad.png') });
  await push(0, 0);
  await until(GET.MODE, MODE.TWO);
  await push(1, 3);
  await until(GET.PHASE, PHASE.PLAY);
  await push(1, 12);
  const before = [await miner(0, MINER.X), await miner(1, MINER.X)];
  await page.evaluate(() => { window.pads[0].axes[0] = 1; window.pads[1].axes[0] = -1; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.pads[0].axes[0] = 0; window.pads[1].axes[0] = 0; });
  check('two gamepads are two players', (await miner(0, MINER.X)) > before[0] && (await miner(1, MINER.X)) < before[1]);
  await push(0, 9);
  check('Start pauses', (await get(GET.PAUSED)) === 1);
  await push(1, 0);
  check('the bottom button goes on', (await get(GET.PAUSED)) === 0);
  await page.evaluate(() => {
    const [pad] = window.pads.splice(1, 1);
    const event = new Event('gamepaddisconnected');
    event.gamepad = pad;
    window.dispatchEvent(event);
  });
  check('losing a gamepad pauses', (await get(GET.PAUSED)) === 1);
  await context.close();
}

async function touchScreens() {
  const sizes = [['phone-wide', 844, 390], ['phone-tall', 390, 844], ['phone-small', 667, 375], ['phone-small-tall', 320, 568], ['tablet', 1024, 768], ['tablet-tall', 768, 1024]];
  await Promise.all(sizes.map(([name, width, height]) => touchScreen(name, width, height)));
}

async function touchScreen(name, width, height) {
  const { page, get, miner, until, context } = await open({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  if (SHOTS) await page.waitForTimeout(300).then(() => page.screenshot({ path: path.join(SHOTS, `${name}-title.png`) }));
  const boxes = await page.evaluate(() => Object.fromEntries(['#game', '.steer', '.hop', '.fire', '#touch-mute'].map((q) => {
    const { left, top, right, bottom } = document.querySelector(q).getBoundingClientRect();
    return [q, { left, top, right, bottom }];
  })));
  const isInside = (b) => b.left >= -0.5 && b.top >= -0.5 && b.right <= width + 0.5 && b.bottom <= height + 0.5;
  const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const game = boxes['#game'];
  const clear = ['.steer', '.hop', '.fire', '#touch-mute'].filter((q) => overlaps(game, boxes[q]));
  check(`${name}: picture and controls fit beside each other`, Object.values(boxes).every(isInside) && clear.length === 0,
    `picture ${(game.right - game.left).toFixed(0)}x${(game.bottom - game.top).toFixed(0)}${clear.length ? `, over it: ${clear}` : ''}`);
  // A tap on "1 PLAYER", at (256, 155) in the picture.
  await page.touchscreen.tap(game.left + (game.right - game.left) / 2, game.top + ((game.bottom - game.top) * 155) / 288);
  await until(GET.MODE, MODE.ALONE);
  await until(GET.PHASE, PHASE.PLAY);
  const x = await miner(0, MINER.X);
  const pad = boxes['.steer'];
  const client = await context.newCDPSession(page);
  const touchAt = (type, points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const steer = { x: pad.right - 14, y: (pad.top + pad.bottom) / 2, id: 1 };
  const hop = { x: (boxes['.hop'].left + boxes['.hop'].right) / 2, y: (boxes['.hop'].top + boxes['.hop'].bottom) / 2, id: 2 };
  await touchAt('touchStart', [steer]);
  await page.waitForTimeout(120);
  await touchAt('touchStart', [steer, hop]);
  const isUp = await page.waitForFunction((n) => window.__sappers.miner(0, n) === 0, MINER.GROUND, { timeout: 1000 }).then(() => true, () => false);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-play.png`) });
  const after = await miner(0, MINER.X);
  await touchAt('touchEnd', []);
  check(`${name}: two thumbs run and jump at once`, after > x && isUp, `${x} to ${after}`);
  await page.touchscreen.tap((boxes['#touch-mute'].left + boxes['#touch-mute'].right) / 2, (boxes['#touch-mute'].top + boxes['#touch-mute'].bottom) / 2);
  await until(GET.MUTED, 1);
  await context.close();
}

async function arcade() {
  const { page, context } = await open({}, '/arcade.html');
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  await frame.waitForFunction(() => window.__sappers);
  await titleIsReady(frame);
  await frame.focus('body');
  await page.keyboard.press('Enter');
  await frame.waitForFunction((m) => window.__sappers.get(7) === m, MODE.ALONE);
  await page.keyboard.press('Escape');
  await frame.waitForFunction(() => window.__sappers.get(8) === 1);
  check('in the arcade Escape pauses first', (await page.evaluate(() => window.escapes)) === 0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check('and once more goes back to the arcade', (await page.evaluate(() => window.escapes)) === 1);
  await page.evaluate(() => localStorage.setItem('lf_arcade_mute', '1'));
  await frame.waitForFunction(() => window.__sappers.get(9) === 1);
  check("the arcade's sound button works in the game", true);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'arcade.png') });
  await page.evaluate(() => window.eject());
  check('the arcade can take the game away', (await page.locator('iframe').count()) === 0);
  await context.close();
}

async function calm() {
  const { page, context } = await open({ reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  const picture = () => page.evaluate(() => document.getElementById('game').toDataURL());
  const first = await picture();
  await page.waitForTimeout(500);
  check('with reduced motion the title stands still', first === (await picture()));
  await context.close();
}
