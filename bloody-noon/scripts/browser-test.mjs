#!/usr/bin/env node
// Plays the page in headless Chromium and draws docs/screenshots/title.png.
// Usage: node scripts/browser-test.mjs   (needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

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
  const file = path.join(ROOT, 'web', name);
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await loadPlaywright().chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => !r.url().startsWith(origin) && !r.url().startsWith('data:') && problems.push(`outside: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));

  const noon = (what) => page.evaluate((key) => { const n = window.__noon; return key ? n.get(n.GET[key]) : n.state(); }, what);
  const hold = async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };

  await page.goto(`${origin}/`);
  await page.waitForFunction(() => window.__noon);
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(ROOT, 'docs/screenshots/title.png') });
  check('the page waits on the title', (await noon()) === 'title' && (await noon('TICK')) <= 1);

  await page.keyboard.press('Enter');
  check('Enter starts the day', (await noon()) === 'play' && await page.locator('#panel').isHidden());

  await page.evaluate(() => window.__noon.play(7));
  const from = [await noon('X'), await noon('Y')];
  await hold('ArrowRight', 300);
  await hold('KeyW', 300);
  const to = [await noon('X'), await noon('Y')];
  check('arrows and WASD move the vampire', to[0] !== from[0] && to[1] !== from[1], `${from} to ${to}`);

  const start = await page.evaluate(() => [window.__noon.get(1), performance.now()]);
  await page.waitForTimeout(1500);
  const end = await page.evaluate(() => [window.__noon.get(1), performance.now()]);
  const rate = ((end[0] - start[0]) / (end[1] - start[1])) * 1000;
  check('the day runs at 60 ticks a second', rate > 55 && rate < 65, rate.toFixed(1));

  await page.keyboard.press('KeyP');
  const stopped = await noon('TICK');
  await page.waitForTimeout(250);
  check('P pauses', (await noon()) === 'paused' && (await noon('TICK')) === stopped);
  await page.keyboard.press('Enter');
  check('Enter goes on', (await noon()) === 'play');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('leaving the window pauses', (await noon()) === 'paused');
  await page.locator('#go').click();

  await page.waitForFunction(() => window.__noon.state() === 'over', null, { timeout: 30000 });
  check('a day without food ends in ash', (await page.locator('#title').textContent()) === 'ASH');
  await page.keyboard.press('KeyR');
  check('R starts the same town again', (await noon()) === 'play' && (await noon('TICK')) < 30);
  check('no errors and nothing from outside', problems.length === 0, problems.join(' | '));
} finally {
  await browser.close();
  server.close();
}
process.exit(failures ? 1 : 0);
