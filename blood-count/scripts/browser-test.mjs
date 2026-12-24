#!/usr/bin/env node
// Plays the page in headless Chromium, on a desktop and on phone sizes, and as the arcade page would hold it.
// Usage: node scripts/browser-test.mjs [--shots=folder]   (needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { BEAT, GET, PLAYERS, SCREEN } from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const SHOTS = process.argv.find((word) => word.startsWith('--shots='))?.slice(8);
const NEWS = { PAUSED: 8, TITLE: 16 };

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

/** A page like the arcade's: one stage, and a cartridge that is mounted in it. */
const ARCADE = `<!doctype html><link rel="icon" href="data:,"><body style="margin:0"><div id="stage" style="display:flex;width:900px;height:560px"></div>
<script>window.Arcade = { carts: {} }; window.escapes = 0; addEventListener('keydown', (e) => { if (e.key === 'Escape') escapes++; });</script>
<script src="./site-adapter.js"></script>
<script>window.eject = Arcade.carts['blood-count'].mount(document.getElementById('stage'));</script>`;

const server = http.createServer((request, response) => {
  const name = path.normalize(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html');
  if (name === '/arcade.html') return response.writeHead(200, { 'content-type': 'text/html' }).end(ARCADE);
  const file = path.join(ROOT, 'web', name);
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const problems = [];

/** Opens the page in a browser of its own and gives the test its hands. */
async function open(browser, options, address = '/') {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => !r.url().startsWith(origin) && !r.url().startsWith('data:') && problems.push(`outside: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.goto(origin + address);
  const frame = address === '/' ? page : page.frameLocator('iframe');
  const inside = address === '/' ? page.mainFrame() : await (await page.waitForSelector('iframe')).contentFrame();
  await inside.waitForFunction(() => window.__count && window.__count.get(9) > 5);
  const get = (what) => inside.evaluate((w) => window.__count.get(w), what);
  const news = async (bit) => ((await inside.evaluate(() => window.__count.news())) & bit) !== 0;
  /** Where a point of the picture is on the page. */
  const spot = async (kind, i) => {
    const at = await inside.evaluate(([k, n]) => window.__count[k](n), [kind, i]);
    const size = await inside.evaluate(() => (window.__count.isTall() ? [288, 512] : [512, 288]));
    const box = await frame.locator('#game').boundingBox();
    return [box.x + (((at & 0xffff) + 0.5) / size[0]) * box.width, box.y + (((at >>> 16) + 0.5) / size[1]) * box.height];
  };
  const press = async (kind, i) => {
    const [x, y] = await spot(kind, i);
    if (options.hasTouch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await page.waitForTimeout(60);
  };
  const until = (what, value) => inside.waitForFunction(([w, v]) => window.__count.get(w) === v, [what, value], { timeout: 20000 });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  return { page, context, inside, get, news, spot, press, until, shot };
}

/** Makes the move that a made-up player would, with the pointer or a finger. */
async function move(t, player) {
  await t.until(GET.BEAT, BEAT.YOURS);
  const step = await t.inside.evaluate((bits) => window.__count.advice(BigInt(bits)), String(player));
  await t.press('square', step & 0xff);
  await t.press('square', step >>> 8);
}

async function onDesktop(browser) {
  const t = await open(browser, { viewport: { width: 1280, height: 720 } });
  const { page } = t;
  await page.waitForTimeout(400);
  await t.shot('desktop-title');
  check('the page opens on the title', await t.news(NEWS.TITLE));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  check('Enter plays, and the first time that is the lesson', (await t.get(GET.LESSON)) === 1);
  check('a key turns the sound on', (await t.inside.evaluate(() => window.__count.sound())).startsWith('running'), await t.inside.evaluate(() => window.__count.sound()));

  await t.press('square', 24);
  await t.press('square', 25);
  await t.until(GET.LESSON, 2);
  await t.press('square', 25);
  await t.press('square', 27);
  await t.until(GET.LESSON, 3);
  await t.press('square', 37);
  await t.press('square', 31);
  await t.until(GET.LESSON, 4);
  await page.waitForTimeout(800);
  await page.keyboard.press('Enter');
  await t.until(GET.LESSON, 0);
  check('the lesson ends in a match with Grubb', (await t.get(GET.SCREEN)) === SCREEN.MATCH && (await t.get(GET.FOE)) === 0);

  // By dragging, then by keys.
  await t.until(GET.BEAT, BEAT.YOURS);
  await page.mouse.move(...await t.spot('square', 42));
  await page.mouse.down();
  await page.mouse.move(...await t.spot('square', 36), { steps: 4 });
  await page.waitForTimeout(60);
  await t.shot('desktop-drag');
  await page.mouse.up();
  await page.waitForTimeout(60);
  check('a thrall can be dragged', (await t.get(GET.MADE)) === 1);
  await t.until(GET.BEAT, BEAT.YOURS);
  const mercy = await t.get(GET.MERCY);
  await page.keyboard.press('KeyU');
  await page.waitForTimeout(60);
  check('U takes a move back', (await t.get(GET.MADE)) === 0 && (await t.get(GET.MERCY)) === mercy - 1);
  await page.keyboard.press('ArrowLeft'); // shows the cursor on the square of the last press
  await page.waitForTimeout(40);

  const start = await page.evaluate(() => [window.__count.get(9), performance.now()]);
  await page.waitForTimeout(1500);
  const end = await page.evaluate(() => [window.__count.get(9), performance.now()]);
  const rate = ((end[0] - start[0]) / (end[1] - start[1])) * 1000;
  check('the game runs at 60 ticks a second', rate > 56 && rate < 64, rate.toFixed(1));

  await page.keyboard.press('KeyP');
  await page.waitForTimeout(60);
  await t.shot('desktop-pause');
  check('P pauses', await t.news(NEWS.PAUSED));
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(60);
  check('and goes on', !(await t.news(NEWS.PAUSED)));
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(60);
  check('leaving the window pauses', (await t.news(NEWS.PAUSED)) && (await page.evaluate(() => window.__count.isAway())));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(60);
  check('coming back does not go on by itself', await t.news(NEWS.PAUSED));
  await t.context.close();
}

/** A whole match with the mouse, and everything after it. */
async function aWholeMatch(browser) {
  const t = await open(browser, { viewport: { width: 1280, height: 720 } });
  const { page } = t;
  await t.press('button', 0);
  await t.press('button', 0);
  check('the lesson can be skipped', (await t.get(GET.LESSON)) === 0 && (await t.get(GET.SCREEN)) === SCREEN.MATCH);
  const bytes = await page.evaluate(() => window.__count.memory());
  for (let i = 0; i < 90 && (await t.get(GET.SCREEN)) === SCREEN.MATCH; i++) {
    await move(t, PLAYERS.sharp);
    if (i === 6) {
      await page.waitForTimeout(900);
      await t.shot('desktop-match');
    }
    // Grubb's own turns go by at once: the test is about the mouse.
    await page.evaluate(() => window.__count.skip(3000));
  }
  check('a match can be played to its end with the mouse', (await t.get(GET.SCREEN)) === SCREEN.RESULT, `margin ${await t.get(GET.MARGIN)}`);
  await t.until(GET.JUDGING, 0);
  await page.waitForTimeout(300);
  await t.shot('desktop-result');
  check('memory does not grow', (await page.evaluate(() => window.__count.memory())) === bytes);
  await t.press('button', 1);
  check('the mistakes can be looked at', (await t.get(GET.SCREEN)) === SCREEN.REVIEW, `${await t.get(GET.SLIPS)} found`);
  await page.waitForTimeout(900);
  await t.shot('desktop-review');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await t.shot('desktop-court');
  check('Escape goes back to the court', (await t.get(GET.SCREEN)) === SCREEN.COURT);

  const margin = await t.get(GET.MARGIN);
  const kept = await page.evaluate(() => ({ ...localStorage }));
  check('the win is kept', margin > 0 ? kept.lf_arcade_blood_count_total === String(margin) : kept.lf_arcade_blood_count_total === '0', JSON.stringify(kept));
  await page.keyboard.press('KeyM');
  await page.waitForTimeout(60);
  check('M turns the sound off, and that is kept', (await page.evaluate(() => localStorage.lf_arcade_blood_count_muted)) === '1');
  await page.reload();
  await page.waitForFunction(() => window.__count && window.__count.get(9) > 5);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  check('after a reload Play goes on with the next courtier', (await t.get(GET.LESSON)) === 0 && (await t.get(GET.FOE)) === (margin > 0 ? 1 : 0));
  await t.context.close();
}

async function onPhone(browser) {
  const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
  const t = await open(browser, { ...phone, viewport: { width: 390, height: 844 } });
  await t.page.waitForTimeout(300);
  await t.shot('phone-title');
  check('an upright phone gets the upright picture', await t.inside.evaluate(() => window.__count.isTall()));
  const box = await t.page.locator('#game').boundingBox();
  check('it is as wide as the phone and fits it', Math.abs(box.width - 390) < 1 && box.height <= 844, `${box.width}x${box.height}`);
  await t.press('button', 0);
  check('a tap plays', (await t.get(GET.LESSON)) === 1);
  await t.press('button', 0);
  await t.until(GET.LESSON, 0);
  for (let i = 0; i < 4; i++) await move(t, PLAYERS.careful);
  check('four moves with a finger', (await t.get(GET.MADE)) >= 7, `${await t.get(GET.MADE)} moves made`);
  await t.until(GET.BEAT, BEAT.YOURS);
  await t.shot('phone-match');
  await t.page.setViewportSize({ width: 844, height: 390 });
  await t.page.waitForTimeout(300);
  await t.shot('phone-lying');
  check('turning the phone turns the picture and keeps the match', !(await t.inside.evaluate(() => window.__count.isTall())) && (await t.get(GET.MADE)) >= 7);
  await t.press('button', 1);
  check('and the buttons are where they are drawn', await t.news(NEWS.PAUSED));
  await t.context.close();

  const calm = await open(browser, { ...phone, viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
  await calm.page.waitForTimeout(300);
  await calm.shot('small-title');
  const small = await calm.page.locator('#game').boundingBox();
  check('it fits a small phone', small.width <= 320 && small.height <= 568, `${small.width}x${small.height}`);
  await calm.context.close();
}

async function withAPad(browser) {
  const t = await open(browser, { viewport: { width: 1000, height: 640 } });
  await t.page.evaluate(() => {
    const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    navigator.getGamepads = () => [pad];
    window.hold = (i, isDown) => { pad.buttons[i].pressed = isDown; };
    window.lean = (x, y) => { pad.axes[0] = x; pad.axes[1] = y; };
  });
  const push = async (i) => { for (const isDown of [true, false]) { await t.page.evaluate(([n, d]) => window.hold(n, d), [i, isDown]); await t.page.waitForTimeout(60); } };
  await push(0);
  check('A plays', (await t.get(GET.LESSON)) === 1);
  await push(0);
  await t.page.evaluate(() => window.lean(1, 0));
  await t.page.waitForTimeout(60);
  await t.page.evaluate(() => window.lean(0, 0));
  await push(0);
  await t.until(GET.LESSON, 2);
  check('the stick and A make a move', true);
  await push(9);
  check('Start pauses', await t.news(NEWS.PAUSED));
  await push(1);
  check('B goes on', !(await t.news(NEWS.PAUSED)));
  await t.context.close();
}

async function inArcade(browser) {
  const t = await open(browser, { viewport: { width: 1000, height: 640 } }, '/arcade.html');
  await t.page.waitForTimeout(300);
  await t.shot('arcade');
  check('the arcade page can hold it', await t.news(NEWS.TITLE));
  await t.page.keyboard.press('KeyM');
  await t.page.waitForTimeout(100);
  check('they share the sound setting', (await t.page.evaluate(() => localStorage.lf_arcade_mute)) === '1');
  await t.page.keyboard.press('Escape');
  await t.page.waitForTimeout(100);
  check('Escape on the title leaves for the arcade', (await t.page.evaluate(() => window.escapes)) === 1);
  await t.page.evaluate(() => window.eject());
  check('and it takes itself away', (await t.page.locator('iframe').count()) === 0);
  await t.context.close();
}

const browser = await loadPlaywright().chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=document-user-activation-required'],
});
try {
  // They do not depend on each other.
  await Promise.all([onDesktop(browser), aWholeMatch(browser), onPhone(browser), withAPad(browser), inArcade(browser)]);
  check('no errors and nothing from outside', problems.length === 0, problems.join(' | '));
} finally {
  await browser.close();
  server.close();
}
process.exit(failures ? 1 : 0);
