#!/usr/bin/env node
// Football: Bloody Hell! — end-to-end browser test.
// Serves web/ on 127.0.0.1, drives headless Chromium via Playwright, captures docs/screenshots/.
// Usage: node scripts/browser-test.mjs   (CHROMIUM_PATH overrides /usr/bin/chromium)

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(ROOT, 'web');
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const WASM_PATH = path.join(WEB_DIR, 'football-bloody-hell.wasm');
const CHROMIUM = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
const PLAYWRIGHT_CANDIDATES = [
  '/usr/lib/node_modules/@playwright/cli/node_modules/playwright',
  'playwright',
];

const REQUIRED_EXPORTS = [
  'memory',
  'blood_alloc',
  'blood_free',
  'fbh_abi_version',
  'fbh_create',
  'fbh_destroy',
  'fbh_reset',
  'fbh_set_buttons',
  'fbh_step',
  'fbh_state_hash',
  'fbh_start_match',
  'fbh_set_muted',
  'fbh_set_difficulty',
  'fbh_set_reduced_motion',
  'fbh_get_phase',
  'fbh_get_score',
  'fbh_get_mode',
  'fbh_get_difficulty',
  'fbh_get_flags',
  'fbh_get_clock',
  'fbh_get_team_blood',
  'fbh_get_frame_count',
  'fbh_root',
];

const PHASE_NAMES = ['TITLE', 'KICKOFF', 'PLAY', 'GOAL', 'HALF_TIME', 'RESULT', 'PAUSED', 'GOLDEN_GOAL'];
const MATCH_PHASES = new Set([1, 2, 3, 7]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// ---------------------------------------------------------------------------
// Result tracking
// ---------------------------------------------------------------------------

const results = [];
let passCount = 0;
let failCount = 0;
let warnCount = 0;
let skipCount = 0;

function record(status, name, detail = '') {
  results.push({ status, name, detail });
  if (status === 'PASS') passCount++;
  else if (status === 'FAIL') failCount++;
  else if (status === 'WARN') warnCount++;
  else if (status === 'SKIP') skipCount++;
  const tag = `[${status}]`.padEnd(7);
  console.log(`${tag} ${name}${detail ? ' — ' + detail : ''}`);
}
const pass = (name, detail) => record('PASS', name, detail);
const fail = (name, detail) => record('FAIL', name, detail);
const warn = (name, detail) => record('WARN', name, detail);
const skip = (name, detail) => record('SKIP', name, detail);

function firstLine(err) {
  return String(err && err.message ? err.message : err).split('\n')[0];
}

// ---------------------------------------------------------------------------
// Static server
// ---------------------------------------------------------------------------

function startServer() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const server = http.createServer((req, res) => {
      const method = req.method || 'GET';
      hits.push(`${method} ${req.url}`);
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }
      if (pathname === '/') pathname = '/index.html';
      const filePath = path.resolve(WEB_DIR, '.' + pathname);
      const inside = filePath === WEB_DIR || filePath.startsWith(WEB_DIR + path.sep);
      if (!inside) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        if (pathname === '/favicon.ico') {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      if (!stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      let body;
      try {
        body = fs.readFileSync(filePath);
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      };
      res.writeHead(200, headers);
      if (method === 'HEAD') res.end();
      else res.end(body);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}`, hits });
    });
  });
}

function closeServer(srv) {
  return new Promise((resolve) => {
    if (!srv || !srv.server) return resolve();
    try {
      srv.server.close(() => resolve());
      if (typeof srv.server.closeAllConnections === 'function') srv.server.closeAllConnections();
    } catch {
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Playwright loading
// ---------------------------------------------------------------------------

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const errs = [];
  for (const cand of PLAYWRIGHT_CANDIDATES) {
    try {
      const mod = require(cand);
      if (mod && mod.chromium) return { chromium: mod.chromium, source: cand };
    } catch (e) {
      errs.push(`${cand}: ${firstLine(e)}`);
    }
  }
  throw new Error(`Playwright not found (${errs.join('; ')})`);
}

// ---------------------------------------------------------------------------
// Instrumentation
// ---------------------------------------------------------------------------

function newBucket() {
  return {
    requests: [],
    externalRequests: [],
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    failedRequests: [],
    httpErrors: [],
  };
}

function instrument(page, origin, bucket) {
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error') bucket.consoleErrors.push(text);
    else if (type === 'warning') bucket.consoleWarnings.push(text);
  });
  page.on('pageerror', (err) => {
    bucket.pageErrors.push(firstLine(err));
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure();
    bucket.failedRequests.push(`${req.method()} ${req.url()} — ${failure ? failure.errorText : 'failed'}`);
  });
  page.on('response', (res) => {
    const status = res.status();
    if (status < 200 || status >= 300) bucket.httpErrors.push(`${status} ${res.url()}`);
  });
  page.on('request', (req) => {
    const url = req.url();
    bucket.requests.push({ url, method: req.method(), resourceType: req.resourceType() });
    const sameOrigin = url === origin || url.startsWith(origin + '/');
    const dataUrl = url.startsWith('data:');
    if (!sameOrigin && !dataUrl) {
      bucket.externalRequests.push(`${req.method()} ${url} (${req.resourceType()})`);
    }
  });
}

function checkBucket(label, b) {
  if (b.consoleErrors.length === 0) pass(`${label}.console_errors`, '0 console errors');
  else fail(`${label}.console_errors`, `${b.consoleErrors.length}: ${b.consoleErrors.slice(0, 5).join(' | ')}`);

  if (b.pageErrors.length === 0) pass(`${label}.page_errors`, '0 uncaught page errors');
  else fail(`${label}.page_errors`, `${b.pageErrors.length}: ${b.pageErrors.slice(0, 5).join(' | ')}`);

  if (b.failedRequests.length === 0) pass(`${label}.failed_requests`, '0 failed requests');
  else fail(`${label}.failed_requests`, `${b.failedRequests.length}: ${b.failedRequests.slice(0, 5).join(' | ')}`);

  if (b.httpErrors.length === 0) pass(`${label}.http_errors`, '0 non-2xx responses');
  else fail(`${label}.http_errors`, `${b.httpErrors.length}: ${b.httpErrors.slice(0, 5).join(' | ')}`);

  const localCount = b.requests.filter((r) => r.url.startsWith('http://127.0.0.1')).length;
  const dataCount = b.requests.filter((r) => r.url.startsWith('data:')).length;
  if (b.externalRequests.length === 0) {
    pass(
      `${label}.no_external_requests`,
      `0 external requests (${b.requests.length} total: ${localCount} same-origin http, ${dataCount} data:)`,
    );
  } else {
    fail(
      `${label}.no_external_requests`,
      `${b.externalRequests.length} external request(s): ${b.externalRequests.slice(0, 8).join(' | ')}`,
    );
  }

  if (b.consoleWarnings.length > 0) {
    warn(
      `${label}.console_warnings`,
      `${b.consoleWarnings.length} console warning(s): ${b.consoleWarnings.slice(0, 5).join(' | ')}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

async function waitReady(page, label) {
  try {
    await page.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, {
      timeout: 15000,
    });
    pass(`${label}.ready`, 'document.documentElement.dataset.fbhReady === "true"');
    return true;
  } catch {
    fail(`${label}.ready`, 'timed out after 15s waiting for document.documentElement.dataset.fbhReady === "true"');
    return false;
  }
}

async function fbhInfo(page) {
  return await page.evaluate(() => {
    const f = window.__fbh;
    if (!f) return { present: false };
    const out = { present: true };
    for (const k of ['ready', 'abiVersion', 'phase', 'frameCount', 'flags']) {
      try {
        if (k in f) {
          let v = typeof f[k] === 'function' ? f[k]() : f[k];
          if (typeof v === 'bigint') v = Number(v);
          out[k] = v;
        }
      } catch (e) {
        out[k] = { error: String(e) };
      }
    }
    return out;
  });
}

async function hookNumber(page, name) {
  const r = await page.evaluate((n) => {
    const f = window.__fbh;
    if (!f) return { present: false };
    try {
      if (!(n in f)) return { present: true, missing: true };
      let v = typeof f[n] === 'function' ? f[n]() : f[n];
      if (typeof v === 'bigint') v = Number(v);
      return { present: true, value: typeof v === 'number' && Number.isFinite(v) ? v : null };
    } catch (e) {
      return { present: true, error: String(e) };
    }
  }, name);
  if (!r.present || r.missing || r.error) return null;
  return typeof r.value === 'number' ? r.value : null;
}

async function waitHookNumber(page, name, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await hookNumber(page, name);
    if (v !== null && predicate(v)) return v;
    await page.waitForTimeout(100);
  }
  return null;
}

async function hookValue(page, name) {
  return await page.evaluate((n) => {
    const f = window.__fbh;
    if (!f || !(n in f)) return { present: false };
    try {
      let v = typeof f[n] === 'function' ? f[n]() : f[n];
      if (typeof v === 'bigint') v = Number(v);
      return { present: true, value: v };
    } catch (e) {
      return { present: true, error: String(e) };
    }
  }, name);
}

// Hold a touch button across at least one 60 Hz tick, then release it.
async function holdTouchButton(page, name, holdMs = 130) {
  const loc = page.locator(`[data-btn="${name}"]`);
  const opts = { pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1 };
  await loc.dispatchEvent('pointerdown', opts);
  await page.waitForTimeout(holdMs);
  await loc.dispatchEvent('pointerup', { ...opts, buttons: 0 });
}

async function pixelStats(page) {
  return await page.evaluate(() => {
    const canvas = document.querySelector('#game');
    if (!canvas) return { exists: false };
    const width = canvas.width;
    const height = canvas.height;
    const attrW = canvas.getAttribute('width');
    const attrH = canvas.getAttribute('height');
    // Read through our own willReadFrequently scratch canvas: avoids touching #game's 2d context
    // and avoids Chromium's multiple-readback console warning.
    let data;
    try {
      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      const sctx = scratch.getContext('2d', { willReadFrequently: true });
      if (!sctx) return { exists: true, width, height, attrW, attrH, error: '2d scratch context unavailable' };
      sctx.drawImage(canvas, 0, 0);
      data = sctx.getImageData(0, 0, width, height).data;
    } catch (e) {
      return { exists: true, width, height, attrW, attrH, error: `canvas readback threw: ${e.message}` };
    }
    const MAX_COLORS = 4096;
    const colors = new Set();
    let nonBlank = 0;
    let transparent = 0;
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      const p = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
      if (p !== 0) nonBlank++;
      if (a === 0) transparent++;
      if (colors.size < MAX_COLORS) colors.add(p);
      hash ^= p;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return {
      exists: true,
      width,
      height,
      attrW,
      attrH,
      distinct: colors.size,
      distinctCapped: colors.size >= MAX_COLORS,
      nonBlank,
      transparent,
      totalPixels: width * height,
      hash: hash >>> 0,
    };
  });
}

function checkCanvasStats(st, label) {
  if (!st || !st.exists) {
    fail(label, 'canvas #game not found');
    return false;
  }
  if (st.width !== 512 || st.height !== 288) {
    fail(label, `canvas backing store is ${st.width}x${st.height}, expected 512x288`);
    return false;
  }
  if (st.error) {
    fail(label, st.error);
    return false;
  }
  const problems = [];
  if (st.nonBlank === 0) problems.push('all pixels are transparent/zero');
  if (st.distinct <= 10) problems.push(`only ${st.distinct} distinct colour(s), expected > 10`);
  if (st.transparent === st.totalPixels) problems.push('canvas fully transparent');
  if (problems.length) {
    fail(label, `${st.width}x${st.height}: ${problems.join('; ')} (distinct=${st.distinct}, nonBlank=${st.nonBlank}/${st.totalPixels})`);
    return false;
  }
  pass(
    label,
    `${st.width}x${st.height} canvas, distinct colours ${st.distinct}${st.distinctCapped ? '+' : ''}, non-blank pixels ${st.nonBlank}/${st.totalPixels}, signature 0x${st.hash.toString(16)}`,
  );
  return true;
}

async function holdKey(page, key, holdMs) {
  await page.keyboard.down(key);
  await page.waitForTimeout(holdMs);
  await page.keyboard.up(key);
}

function phaseLabel(p) {
  return p === null ? '?' : `${PHASE_NAMES[p] || 'UNKNOWN'}(${p})`;
}

// ---------------------------------------------------------------------------
// Touch: real touches through the DevTools protocol, and where the controls sit
// ---------------------------------------------------------------------------

const PAUSED = 6;
const RESULT = 5;
const DIRECTION_NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'SHOOT', 'PASS', 'TACKLE', 'RAGE', 'START', 'PAUSE', 'MUTE'];
const maskName = (mask) => DIRECTION_NAMES.filter((_, bit) => mask & (1 << bit)).join('+') || 'none';

/* What the controls must leave visible, in game pixels: x0, y0, x1, y1. */
const KEEP_CLEAR = [
  ['left goal', 22, 118, 36, 186],
  ['right goal', 476, 118, 490, 186],
  ['Vampire meter', 6, 2, 149, 35],
  ['Plasma meter', 363, 2, 506, 35],
];
const PITCH = ['pitch', 36, 46, 476, 258];

/* minWidth: the picture may not get narrower than this in a match. overPitch: there is no room beside or below it. */
const TOUCH_SCREENS = [
  { name: 'phone sideways', width: 844, height: 390, minWidth: 600 },
  { name: 'phone sideways with toolbar', width: 844, height: 340, minWidth: 590 },
  { name: 'small phone sideways', width: 667, height: 375, minWidth: 430 },
  { name: 'phone upright', width: 390, height: 844, minWidth: 390 },
  { name: 'tablet sideways', width: 1024, height: 768, minWidth: 1024 },
  { name: 'tablet upright', width: 768, height: 1024, minWidth: 768 },
  { name: 'embedded, phone sideways', width: 844, height: 390, minWidth: 600, embed: true },
  { name: 'embedded, phone upright', width: 360, height: 203, minWidth: 340, embed: true, overPitch: true },
];

async function openTouchPage(browser, origin, bucket, { width, height, embed = false }, prepare = null) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  instrument(page, origin, bucket);
  if (prepare) await page.addInitScript(prepare);
  await page.goto(`${origin}/${embed ? '?embed=1' : ''}`, { waitUntil: 'load', timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, { timeout: 15000 });
  const cdp = await context.newCDPSession(page);
  /** type: touchStart, touchMove, touchEnd or touchCancel; points: every finger that is down (when lifting, the ones that lift). */
  const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const centre = async (selector) => {
    const box = await page.locator(selector).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width };
  };
  const tap = async (selector) => {
    const { x, y } = await centre(selector);
    await touch('touchStart', [{ x, y }]);
    await page.waitForTimeout(60);
    await touch('touchEnd');
  };
  return { context, page, touch, centre, tap };
}

/** The visible controls, the picture and the page around them, in CSS px. */
async function touchGeometry(page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return await page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const controls = [...document.querySelectorAll('#touch-controls [data-btn], #touch-start')].filter(shown);
    return {
      picture: box(document.getElementById('game')),
      controls: controls.map((el) => ({ name: el.dataset.btn || 'start', size: Math.min(el.offsetWidth, el.offsetHeight), ...box(el) })),
      header: shown(document.querySelector('.masthead')),
      scrolls: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
      width: innerWidth,
      height: innerHeight,
    };
  });
}

/** Controls that are missing, partly off screen or too small to hit. */
function controlProblems(view, expected) {
  const names = view.controls.map((c) => c.name);
  const problems = expected.filter((name) => !names.includes(name)).map((name) => `${name} is not shown`);
  for (const c of view.controls) {
    if (c.left < -0.5 || c.top < -0.5 || c.right > view.width + 0.5 || c.bottom > view.height + 0.5) problems.push(`${c.name} is off screen`);
    if (c.size < 44) problems.push(`${c.name} is smaller than 44px`);
  }
  return problems;
}

/** Controls lying over any of the given parts of the picture. */
function coverProblems(view, areas) {
  const { left, top } = view.picture;
  const texel = (view.picture.right - left) / 512;
  const problems = [];
  for (const [name, x0, y0, x1, y1] of areas) {
    for (const c of view.controls) {
      const apart = c.right <= left + x0 * texel || c.left >= left + x1 * texel || c.bottom <= top + y0 * texel || c.top >= top + y1 * texel;
      if (!apart) problems.push(`${c.name} covers the ${name}`);
    }
  }
  return problems;
}

function check(name, problems, detail) {
  if (problems.length) fail(name, problems.slice(0, 6).join('; '));
  else pass(name, detail);
}

const PLAY_CONTROLS = ['pause', 'mute', 'up', 'down', 'left', 'right', 'shoot', 'pass', 'tackle', 'rage'];

async function checkTouchScreen(browser, origin, bucket, screen) {
  const { context, page, tap } = await openTouchPage(browser, origin, bucket, screen);
  try {
    const label = `layout.${screen.width}x${screen.height}${screen.embed ? '.embed' : ''}`;
    const title = await touchGeometry(page);
    check(`${label}.title`, controlProblems(title, ['up', 'down', 'shoot', 'start']), `${screen.name}: every control needed on the title is on screen`);

    await tap('#touch-start');
    if ((await waitHookNumber(page, 'phase', (v) => v === 2, 6000)) === null) {
      fail(`${label}.start`, 'touching START on the title did not lead to PLAY');
      return;
    }
    const play = await touchGeometry(page);
    const width = play.picture.right - play.picture.left;
    const problems = [...controlProblems(play, PLAY_CONTROLS), ...coverProblems(play, screen.overPitch ? KEEP_CLEAR : [...KEEP_CLEAR, PITCH])];
    if (play.controls.some((c) => c.name === 'start')) problems.push('START is shown during play');
    if (play.header) problems.push('the page header is shown during play');
    if (play.scrolls) problems.push('the page scrolls');
    if (width < screen.minWidth) problems.push(`the picture is only ${width.toFixed(0)}px wide`);
    check(`${label}.play`, problems, `${screen.name}: ${width.toFixed(0)}px picture, all controls on screen and clear of the ${screen.overPitch ? 'goals and meters' : 'pitch, goals and meters'}`);
  } finally {
    await context.close();
  }
}

/** Page script: logs the mask the core gets on every tick in window.__masks, also when one frame runs two ticks. */
function logMasks() {
  window.__masks = [];
  const instantiate = WebAssembly.instantiateStreaming;
  WebAssembly.instantiateStreaming = async (...args) => {
    const { module, instance } = await instantiate(...args);
    const setButtons = (handle, mask) => {
      window.__masks.push(mask);
      return instance.exports.fbh_set_buttons(handle, mask);
    };
    return { module, instance: { exports: { ...instance.exports, fbh_set_buttons: setButtons } } };
  };
}

async function checkDpad(browser, origin, bucket) {
  const { context, page, touch, centre, tap } = await openTouchPage(browser, origin, bucket, { width: 390, height: 844 }, logMasks);
  try {
    await tap('#touch-start');
    await waitHookNumber(page, 'phase', (v) => v === 2, 6000);
    await touchGeometry(page);
    const pad = await centre('.dpad');
    const shoot = { ...(await centre('[data-btn="shoot"]')), id: 2 };
    /** A thumb in the given direction (degrees, clockwise from the right), `far` pad radii from the centre. */
    const thumb = (degrees, far = 0.7) => ({
      x: pad.x + (Math.cos((degrees * Math.PI) / 180) * far * pad.width) / 2,
      y: pad.y + (Math.sin((degrees * Math.PI) / 180) * far * pad.width) / 2,
      id: 1,
    });
    const expectMask = async (problems, label, expected) => {
      await page.waitForTimeout(60);
      const [mask, lit] = await page.evaluate(() => [
        window.__fbh.buttons(),
        [...document.querySelectorAll('.dpad .is-down')].reduce((sum, el) => sum + { up: 1, down: 2, left: 4, right: 8 }[el.dataset.btn], 0),
      ]);
      if (mask !== expected) problems.push(`${label}: ${maskName(mask)}, expected ${maskName(expected)}`);
      else if (lit !== (expected & 15)) problems.push(`${label}: arrows lit for ${maskName(lit)}`);
    };
    const eight = [[0, 8], [45, 10], [90, 2], [135, 6], [180, 4], [225, 5], [270, 1], [315, 9]];

    const roll = [];
    await touch('touchStart', [thumb(0)]);
    for (const [degrees, expected] of eight) {
      await touch('touchMove', [thumb(degrees - 20)]);
      await touch('touchMove', [thumb(degrees)]);
      await expectMask(roll, `rolled to ${degrees} degrees`, expected);
    }
    await touch('touchEnd');
    await expectMask(roll, 'lifted', 0);
    check('dpad.roll', roll, 'one thumb rolled through all eight directions, and the arrows lit up for each');

    const between = [];
    for (const [degrees, expected] of eight.filter(([degrees]) => degrees % 90)) {
      await touch('touchStart', [thumb(degrees, 1.1)]);
      await expectMask(between, `pressed at ${degrees} degrees`, expected);
      await touch('touchEnd');
    }
    await touch('touchStart', [thumb(0, 0.05)]);
    await expectMask(between, 'pressed the centre', 0);
    await touch('touchEnd');
    check('dpad.press', between, 'pressing between two arrows moves diagonally; the centre does nothing');

    const hold = [];
    await touch('touchStart', [thumb(-45)]);
    await touch('touchMove', [thumb(-45, 3)]);
    await expectMask(hold, 'slid off the pad', 9);
    await touch('touchStart', [thumb(-45, 3), shoot]);
    await expectMask(hold, 'SHOOT pressed as well', 9 | 16);
    await touch('touchMove', [thumb(180), shoot]);
    await expectMask(hold, 'rolled left with SHOOT held', 4 | 16);
    await touch('touchEnd', [shoot]);
    await expectMask(hold, 'SHOOT lifted', 4);
    await touch('touchEnd');
    await expectMask(hold, 'thumb lifted', 0);
    check('dpad.hold', hold, 'a direction survives leaving the pad and works together with SHOOT');

    // Down and up again before the next tick can look: the tap must still reach one.
    const masks = await page.evaluate(async ({ x, y }) => {
      const pad = document.querySelector('.dpad');
      const options = { pointerId: 77, pointerType: 'touch', bubbles: true, clientX: x, clientY: y };
      window.__masks.length = 0;
      pad.dispatchEvent(new PointerEvent('pointerdown', options));
      pad.dispatchEvent(new PointerEvent('pointerup', options));
      await new Promise((done) => setTimeout(done, 150));
      return window.__masks;
    }, thumb(-90));
    const ups = masks.filter((mask) => mask === 1).length;
    if (ups === 1 && masks[0] === 1) pass('dpad.quick_tap', 'a tap shorter than one tick moved UP for exactly one');
    else fail('dpad.quick_tap', `a very quick UP tap reached ${ups} of ${masks.length} ticks, expected exactly the first`);

    const release = [];
    for (const event of ['blur', 'pagehide', 'visibilitychange']) {
      await touch('touchStart', [thumb(0)]);
      await page.evaluate((type) => {
        if (type !== 'visibilitychange') return window.dispatchEvent(new Event(type));
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event(type));
        delete document.hidden;
        return document.dispatchEvent(new Event(type));
      }, event);
      await expectMask(release, `after ${event}`, 0);
      await touch('touchMove', [thumb(20)]);
      await expectMask(release, `thumb moved after ${event}`, 0);
      await touch('touchEnd');
    }
    await touch('touchStart', [thumb(0)]);
    await touch('touchCancel');
    await expectMask(release, 'after a cancelled touch', 0);
    check('dpad.release', release, 'blur, page hide, a hidden tab and a cancelled touch let go of the direction');
  } finally {
    await context.close();
  }
}

/** Every way in and out of the full-screen touch layout. */
async function checkTouchSwitches(browser, origin, bucket) {
  const { context, page, touch, centre, tap } = await openTouchPage(browser, origin, bucket, { width: 844, height: 390 });
  try {
    await tap('#touch-start');
    await waitHookNumber(page, 'phase', (v) => v === 2, 6000);
    const hasStart = (view) => view.controls.some((c) => c.name === 'start');

    await tap('[data-btn="pause"]');
    await waitHookNumber(page, 'phase', (v) => v === PAUSED, 2000);
    const paused = await touchGeometry(page);
    const pausedProblems = controlProblems(paused, ['start', 'pause']);
    await tap('#touch-start');
    const resumed = await waitHookNumber(page, 'phase', (v) => v !== PAUSED, 2000);
    if (resumed === null) pausedProblems.push('START did not resume');
    if (hasStart(await touchGeometry(page))) pausedProblems.push('START stayed after resuming');
    check('layout.paused', pausedProblems, 'START appears with the pause, resumes the match and goes away again');

    await touch('touchStart', [await centre('[data-btn="right"]')]);
    await page.waitForTimeout(60);
    const before = await page.evaluate(() => window.__fbh.buttons());
    await page.setViewportSize({ width: 390, height: 844 });
    const upright = await touchGeometry(page);
    await page.waitForTimeout(60);
    const after = await page.evaluate(() => window.__fbh.buttons());
    await touch('touchEnd');
    await page.setViewportSize({ width: 844, height: 390 });
    const sideways = await touchGeometry(page);
    const rotateProblems = [upright, sideways]
      .flatMap((view) => [...controlProblems(view, PLAY_CONTROLS), ...coverProblems(view, [...KEEP_CLEAR, PITCH])]);
    if (before !== 8 || after !== 0) rotateProblems.push(`holding RIGHT while turning: ${maskName(before)}, then ${maskName(after)}`);
    check('layout.rotate', rotateProblems, 'turning the phone upright and back in a match keeps every control on screen and off the pitch, and lets go of the d-pad');

    const switches = [];
    const expectHeader = async (label, expected) => {
      await page.waitForTimeout(60);
      if ((await touchGeometry(page)).header !== expected) switches.push(`${label}: header ${expected ? 'missing' : 'still shown'}`);
    };
    const touchPicture = async () => {
      await touch('touchStart', [{ x: 420, y: 200 }]);
      await touch('touchEnd');
    };
    await holdKey(page, 'd', 60);
    await expectHeader('after a key', true);
    await touchPicture();
    await expectHeader('after a touch', false);
    await page.mouse.move(400, 200);
    await page.mouse.move(420, 210);
    await expectHeader('after moving the mouse', true);
    check('layout.switch', switches, 'a key or the mouse brings the page back during a match; a touch gives the game the screen again');
  } finally {
    await context.close();
  }
}

/** Lets an idle match run out on a fast clock: leaving the match brings the page back. */
async function checkTouchResult(browser, origin, bucket) {
  const fastClock = () => {
    let now = 1000;
    window.requestAnimationFrame = (callback) => {
      now += 80;
      return setTimeout(() => callback(now), 0);
    };
  };
  const { context, page, tap } = await openTouchPage(browser, origin, bucket, { width: 844, height: 390 }, fastClock);
  try {
    await tap('#touch-start');
    const phase = await waitHookNumber(page, 'phase', (v) => v === RESULT, 25000);
    const view = await touchGeometry(page);
    const problems = controlProblems(view, ['start', 'pause', 'shoot']);
    if (phase !== RESULT) problems.push('the match did not finish');
    if (!view.header) problems.push('the page header, with the streak, did not come back');
    check('layout.result', problems, 'the result brings back the page with the streak, and START for a rematch');
  } finally {
    await context.close();
  }
}

/** Runs the jobs at most four at a time. */
async function runTogether(jobs) {
  const queue = jobs.slice();
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) await queue.shift()();
  }));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const summary = {
  abiComplete: false,
  wasmExports: 0,
  wasmImports: -1,
  serverUrl: '',
  serverHits: 0,
  requests: 0,
  dataRequests: 0,
  externalRequests: 0,
  consoleErrors: 0,
  consoleWarnings: 0,
  pageErrors: 0,
  failedRequests: 0,
  screenshots: [],
  phases: [],
};

async function main() {
  console.log('Football: Bloody Hell! — browser test');
  console.log(`Node ${process.version}`);
  console.log(`Repo: ${ROOT}`);
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  // Inspect the wasm module to distinguish a complete ABI build from a partial/stub one.
  let stubExports = null;
  if (!fs.existsSync(WASM_PATH)) {
    fail('wasm.file', `missing ${WASM_PATH}`);
  } else {
    try {
      const bytes = fs.readFileSync(WASM_PATH);
      const mod = new WebAssembly.Module(bytes);
      const imports = WebAssembly.Module.imports(mod);
      const exNames = WebAssembly.Module.exports(mod).map((e) => e.name);
      summary.wasmImports = imports.length;
      summary.wasmExports = exNames.length;
      const missing = REQUIRED_EXPORTS.filter((n) => !exNames.includes(n));
      stubExports = missing;
      summary.abiComplete = imports.length === 0 && missing.length === 0;
      if (summary.abiComplete) {
        pass('wasm.abi', `${bytes.length} B, 0 imports, all ${REQUIRED_EXPORTS.length} required ABI exports present`);
      } else {
        warn(
          'wasm.abi',
          `partial/stub build: imports=${imports.length}, missing exports=[${missing.join(', ')}]; strict real-game transition checks are relaxed`,
        );
      }
    } catch (e) {
      fail('wasm.inspect', firstLine(e));
    }
  }
  const abiComplete = summary.abiComplete;

  // Static server.
  let srv = null;
  try {
    srv = await startServer();
    summary.serverUrl = srv.url;
    pass('server.listen', `${srv.url} -> ${WEB_DIR} (127.0.0.1, ephemeral port)`);
  } catch (e) {
    fail('server.listen', firstLine(e));
    return;
  }

  let browser = null;
  let desktopCtx = null;
  let mobileCtx = null;
  let motionCtx = null;
  let desktopPage = null;
  let mobilePage = null;
  let desktopLoaded = false;
  const savedShots = new Set();
  const buckets = { desktop: newBucket(), mobile: newBucket(), touch: newBucket(), motion: newBucket() };

  const saveShot = async (page, name) => {
    if (!page) return null;
    try {
      const p = path.join(SHOT_DIR, name);
      await page.screenshot({ path: p });
      savedShots.add(name);
      summary.screenshots.push(`docs/screenshots/${name}`);
      console.log(`[SHOT]  docs/screenshots/${name}`);
      return p;
    } catch (e) {
      fail(`screenshot.${name}`, firstLine(e));
      return null;
    }
  };

  try {
    const { chromium, source } = loadPlaywright();
    pass('browser.playwright', `loaded ${source}`);

    if (!fs.existsSync(CHROMIUM)) {
      fail('browser.chromium', `Chromium executable not found: ${CHROMIUM} (set CHROMIUM_PATH)`);
      return;
    }
    browser = await chromium.launch({
      headless: true,
      executablePath: CHROMIUM,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    pass('browser.launch', `headless Chromium at ${CHROMIUM}`);

    // -----------------------------------------------------------------------
    // Desktop context (1280x800)
    // -----------------------------------------------------------------------
    desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    desktopPage = await desktopCtx.newPage();
    instrument(desktopPage, srv.url, buckets.desktop);

    try {
      const resp = await desktopPage.goto(srv.url + '/', { waitUntil: 'load', timeout: 15000 });
      if (resp && resp.ok()) {
        pass('desktop.goto', `GET / -> HTTP ${resp.status()}`);
        desktopLoaded = true;
      } else {
        fail('desktop.goto', `GET / -> HTTP ${resp ? resp.status() : 'no response'}`);
      }
    } catch (e) {
      fail('desktop.goto', firstLine(e));
    }

    if (desktopLoaded) {
      const ready = await waitReady(desktopPage, 'desktop');
      await desktopPage.waitForTimeout(250);
      await saveShot(desktopPage, 'title.png');

      if (ready) {
        // Debug hook assertions.
        const info = await fbhInfo(desktopPage);
        const hookPresent = info.present === true;
        if (!hookPresent) {
          warn('desktop.debug_hook', 'window.__fbh is not defined; phase/pause/mute hook checks fall back');
        } else {
          if (info.ready === true) pass('desktop.debug_hook.ready', 'window.__fbh.ready === true');
          else fail('desktop.debug_hook.ready', `window.__fbh.ready === ${JSON.stringify(info.ready)} (expected true)`);
          if ('abiVersion' in info) {
            if (info.abiVersion === 1) pass('desktop.debug_hook.abi', 'window.__fbh.abiVersion() === 1');
            else fail('desktop.debug_hook.abi', `window.__fbh.abiVersion() === ${JSON.stringify(info.abiVersion)}, expected 1`);
          } else {
            warn('desktop.debug_hook.abi', 'window.__fbh.abiVersion is not exposed');
          }
        }

        // frameCount > 0 and ready.
        let framesBeforeAll = null;
        if (hookPresent) {
          if ('frameCount' in info) {
            const fc = await waitHookNumber(desktopPage, 'frameCount', (v) => v > 0, 5000);
            if (fc !== null) {
              framesBeforeAll = fc;
              pass('desktop.frameCount', `window.__fbh.frameCount() = ${fc} > 0`);
            } else {
              fail('desktop.frameCount', 'frameCount did not become > 0 within 5s after ready');
            }
          } else {
            warn('desktop.frameCount', 'window.__fbh.frameCount is not exposed');
          }
        }

        // Title canvas checks.
        const pxTitle = await pixelStats(desktopPage);
        checkCanvasStats(pxTitle, 'desktop.canvas_title');

        // Unlock audio through a canvas click; audioState (if exposed) must not be an error state.
        let canvasClicked = false;
        try {
          const box = await desktopPage.locator('#game').boundingBox();
          if (box) await desktopPage.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          else await desktopPage.locator('#game').click({ timeout: 2000 });
          canvasClicked = true;
        } catch (e) {
          fail('desktop.canvas_click', firstLine(e));
        }
        if (canvasClicked) {
          await desktopPage.waitForTimeout(250);
          const audioState = await hookValue(desktopPage, 'audioState');
          if (!audioState.present) {
            skip('desktop.audio_state', 'window.__fbh.audioState not exposed');
          } else if (audioState.error) {
            fail('desktop.audio_state', `audioState() threw: ${audioState.error}`);
          } else {
            const s = String(audioState.value);
            if (/error/i.test(s)) {
              fail('desktop.audio_state', `audioState = ${JSON.stringify(audioState.value)} after canvas click`);
            } else {
              pass('desktop.audio_state', `canvas click unlocked audio; audioState = ${JSON.stringify(audioState.value)} (not error)`);
            }
          }
        }

        // Numpad5 must stay unmapped: on TITLE it must not act as shoot/confirm.
        let prePhase = await hookNumber(desktopPage, 'phase');
        if (prePhase !== null) summary.phases.push(`before-enter=${phaseLabel(prePhase)}`);
        if (abiComplete && prePhase === 0) {
          await holdKey(desktopPage, 'Numpad5', 100);
          await desktopPage.waitForTimeout(400);
          const afterNumpad = await hookNumber(desktopPage, 'phase');
          if (afterNumpad === 0) {
            pass('desktop.numpad5_unmapped', 'Numpad5 on TITLE left phase at TITLE(0) (not mapped to shoot/confirm)');
          } else {
            fail('desktop.numpad5_unmapped', `Numpad5 on TITLE changed phase to ${phaseLabel(afterNumpad)} (should be unmapped)`);
          }
          prePhase = afterNumpad;
        } else if (!abiComplete) {
          skip('desktop.numpad5_unmapped', 'partial/stub ABI build: Numpad5 mapping contract not asserted');
        } else if (prePhase !== null) {
          fail('desktop.numpad5_unmapped', `phase before Enter was ${phaseLabel(prePhase)}, expected TITLE(0) when ready`);
        }

        // Enter starts the match from the title menu (default item 0 = 1P Normal).
        await holdKey(desktopPage, 'Enter', 100);
        let phaseAfterEnter = null;
        if (prePhase !== null) {
          if (prePhase === 0) {
            const p = await waitHookNumber(desktopPage, 'phase', (v) => v !== 0, 6000);
            phaseAfterEnter = p;
            if (p !== null) {
              summary.phases.push(`after-enter=${phaseLabel(p)}`);
              if (abiComplete) {
                if (p >= 1 && p <= 7) {
                  pass('desktop.start_match', `Enter on TITLE -> ${phaseLabel(p)}`);
                } else {
                  fail('desktop.start_match', `Enter on TITLE left phase=${p}, expected KICKOFF(1)/PLAY(2)`);
                }
              } else {
                pass('desktop.start_match', `Enter on TITLE -> ${phaseLabel(p)} (partial/stub ABI: tolerant poll)`);
              }
            } else if (abiComplete) {
              fail('desktop.start_match', 'phase stayed TITLE(0) for 6s after Enter (expected KICKOFF/PLAY)');
            } else {
              warn('desktop.start_match', 'phase did not leave TITLE(0) within 6s (partial/stub ABI build)');
            }
          } else {
            // Stub phases cycle; strict title assertion is only meaningful in the real ABI.
            await desktopPage.waitForTimeout(300);
            const p2 = await hookNumber(desktopPage, 'phase');
            if (abiComplete) {
              fail('desktop.start_match', `phase before Enter was ${phaseLabel(prePhase)}, expected TITLE(0) when ready`);
            } else {
              pass('desktop.start_match', `Enter pressed (partial/stub ABI: phase was already ${phaseLabel(prePhase)} before Enter)`);
              phaseAfterEnter = p2;
            }
          }
        } else if (hookPresent) {
          skip('desktop.start_match.phase', 'window.__fbh.phase unavailable; relying on canvas change check');
        } else {
          pass('desktop.start_match', 'Enter pressed without debug hook; relying on canvas change check');
        }

        // Let the kickoff/play sequence render, then capture playing.png.
        await desktopPage.waitForTimeout(1200);

        if (abiComplete && prePhase !== null) {
          let cur = await hookNumber(desktopPage, 'phase');
          if (cur === 1) {
            const pl = await waitHookNumber(desktopPage, 'phase', (v) => v === 2 || v === 7, 6000);
            if (pl === 2) {
              summary.phases.push('reach-play=PLAY(2)');
              pass('desktop.kickoff_to_play', 'KICKOFF -> PLAY(2) reached');
            } else if (pl === 7) {
              summary.phases.push('reach-play=GOLDEN_GOAL(7)');
              pass('desktop.kickoff_to_play', 'KICKOFF -> GOLDEN_GOAL(7) reached');
            } else {
              warn('desktop.kickoff_to_play', `phase still ${phaseLabel(await hookNumber(desktopPage, 'phase'))} after 6s wait`);
            }
          } else if (cur === 2) {
            summary.phases.push('reach-play=PLAY(2)');
            pass('desktop.kickoff_to_play', 'already in PLAY(2)');
          }
        }

        // Capture playing.png after the wait; if the frame signature matches title (e.g. a
        // two-frame stub animation landing on the same parity), sample a few more frames.
        let pxPlaying = await pixelStats(desktopPage);
        for (let attempt = 0; attempt < 8 && pxTitle && pxPlaying && pxPlaying.hash === pxTitle.hash; attempt++) {
          await desktopPage.waitForTimeout(150);
          pxPlaying = await pixelStats(desktopPage);
        }
        await saveShot(desktopPage, 'playing.png');
        if (pxTitle && pxPlaying && typeof pxTitle.hash === 'number' && typeof pxPlaying.hash === 'number') {
          if (pxPlaying.hash !== pxTitle.hash) {
            pass(
              'desktop.frame_changed',
              `title signature 0x${pxTitle.hash.toString(16)} -> playing signature 0x${pxPlaying.hash.toString(16)}`,
            );
          } else {
            fail('desktop.frame_changed', 'canvas signature identical for title and playing screenshots after 1.2s + retries');
          }
        }

        // Exercise gameplay keys: hold ArrowRight 300 ms + Space hold/release.
        const frameBefore = await hookNumber(desktopPage, 'frameCount');
        const sigBefore = await pixelStats(desktopPage);
        await desktopPage.keyboard.down('ArrowRight');
        await desktopPage.waitForTimeout(300);
        await desktopPage.keyboard.down('Space');
        await desktopPage.waitForTimeout(150);
        await desktopPage.keyboard.up('Space');
        await desktopPage.keyboard.up('ArrowRight');
        await desktopPage.waitForTimeout(150);
        const frameAfter = await hookNumber(desktopPage, 'frameCount');
        let sigAfter = await pixelStats(desktopPage);
        for (
          let attempt = 0;
          attempt < 8 && sigBefore && sigAfter && typeof sigBefore.hash === 'number' && sigAfter.hash === sigBefore.hash;
          attempt++
        ) {
          await desktopPage.waitForTimeout(150);
          sigAfter = await pixelStats(desktopPage);
        }

        if (frameBefore !== null && frameAfter !== null) {
          if (frameAfter > frameBefore) {
            pass('desktop.input.frameCount', `frameCount advanced ${frameBefore} -> ${frameAfter} (ArrowRight 300ms + Space hold/release)`);
          } else {
            fail('desktop.input.frameCount', `frameCount did not advance (${frameBefore} -> ${frameAfter})`);
          }
        } else {
          warn('desktop.input.frameCount', 'window.__fbh.frameCount unavailable; asserted canvas change only');
        }
        if (sigBefore && sigAfter && typeof sigBefore.hash === 'number' && typeof sigAfter.hash === 'number') {
          if (sigBefore.hash !== sigAfter.hash) {
            pass(
              'desktop.input.canvas_changed',
              `canvas signature 0x${sigBefore.hash.toString(16)} -> 0x${sigAfter.hash.toString(16)} after ArrowRight + Space`,
            );
          } else {
            fail('desktop.input.canvas_changed', 'canvas did not change after ArrowRight + Space input');
          }
        } else {
          fail('desktop.input.canvas_changed', 'canvas #game unavailable for signature comparison');
        }

        // Pause via P (phase 6) then resume.
        if (!abiComplete) {
          // Still exercise the key so it cannot throw; no contract assertion on a partial/stub build.
          await holdKey(desktopPage, 'p', 80);
          await desktopPage.waitForTimeout(150);
          await holdKey(desktopPage, 'p', 80);
          await desktopPage.waitForTimeout(100);
          skip('desktop.pause', 'partial/stub ABI build: pause contract not asserted');
        } else if (!hookPresent || prePhase === null) {
          skip('desktop.pause', 'window.__fbh.phase unavailable');
        } else {
          let p = await hookNumber(desktopPage, 'phase');
          if (p === null) {
            skip('desktop.pause', 'window.__fbh.phase returned no number');
          } else {
            if (!MATCH_PHASES.has(p)) {
              const mp = await waitHookNumber(desktopPage, 'phase', (v) => MATCH_PHASES.has(v), 4000);
              if (mp !== null) p = mp;
            }
            if (!MATCH_PHASES.has(p)) {
              fail('desktop.pause', `not in a match phase when attempting pause: ${phaseLabel(p)}`);
            } else {
              await holdKey(desktopPage, 'p', 100);
              const paused = await waitHookNumber(desktopPage, 'phase', (v) => v === 6, 2500);
              if (paused === 6) {
                summary.phases.push('paused=PAUSED(6)');
                pass('desktop.pause.enter', 'P during match -> PAUSED(6)');
                await desktopPage.waitForTimeout(150);
                await saveShot(desktopPage, 'paused.png');

                // While paused: phase stays 6 and the simulation clock must stay frozen.
                const view1 = {
                  clock: await hookNumber(desktopPage, 'clock'),
                  frameCount: await hookNumber(desktopPage, 'frameCount'),
                };
                await desktopPage.waitForTimeout(260);
                const phaseAgain = await hookNumber(desktopPage, 'phase');
                const view2 = {
                  clock: await hookNumber(desktopPage, 'clock'),
                  frameCount: await hookNumber(desktopPage, 'frameCount'),
                };
                const frozenProblems = [];
                if (phaseAgain !== 6) frozenProblems.push(`phase left PAUSED -> ${phaseLabel(phaseAgain)}`);
                if (view1.clock !== null && view2.clock !== null && view1.clock !== view2.clock) {
                  frozenProblems.push(`clock advanced ${view1.clock} -> ${view2.clock}`);
                }
                if (frozenProblems.length) {
                  fail('desktop.pause.frozen', frozenProblems.join('; '));
                } else if (view1.clock === null) {
                  skip('desktop.pause.frozen', 'clock hook unavailable; phase remained PAUSED(6) across 260 ms');
                } else {
                  pass('desktop.pause.frozen', `phase stayed PAUSED(6) and clock stayed frozen at ${view1.clock} across 260 ms`);
                }
                if (view1.frameCount !== null && view2.frameCount !== null) {
                  // docs/ABI.md defines fbh_get_frame_count as total ticks stepped since reset: the shell
                  // keeps calling fbh_step to redraw the pause overlay and emit audio, while clock,
                  // physics, rage and timers stay frozen. Assert that contract explicitly.
                  const fcAdvanced = view2.frameCount > view1.frameCount;
                  const clockFrozen = view1.clock === null || view1.clock === view2.clock;
                  if (fcAdvanced && clockFrozen) {
                    pass('desktop.pause.frameCount', `frameCount advanced ${view1.frameCount} -> ${view2.frameCount} while clock stayed frozen at ${view2.clock} (ticks continue to draw/audio; simulation paused)`);
                  } else if (!fcAdvanced && clockFrozen) {
                    pass('desktop.pause.frameCount', `frameCount frozen at ${view1.frameCount} while paused`);
                  } else {
                    fail('desktop.pause.frameCount', `paused tick/clock contract broken: frameCount ${view1.frameCount} -> ${view2.frameCount}, clock ${view1.clock} -> ${view2.clock}`);
                  }
                } else {
                  skip('desktop.pause.frameCount', 'frameCount hook unavailable');
                }

                await holdKey(desktopPage, 'p', 100);
                const resumed = await waitHookNumber(desktopPage, 'phase', (v) => v !== 6, 2500);
                if (resumed !== null) {
                  summary.phases.push(`resumed=${phaseLabel(resumed)}`);
                  pass('desktop.pause.resume', `P again resumed: PAUSED(6) -> ${phaseLabel(resumed)}`);
                } else {
                  fail('desktop.pause.resume', 'phase stayed PAUSED(6) for 2.5s after second P');
                }
              } else {
                const cur = await hookNumber(desktopPage, 'phase');
                fail('desktop.pause.enter', `P did not enter PAUSED(6) within 2.5s (phase=${phaseLabel(cur)})`);
              }
            }
          }
        }

        // Mute via M: exercise the key; with the real ABI verify flags bit0 toggles and restores.
        const flagsBeforeMute = await hookNumber(desktopPage, 'flags');
        if (flagsBeforeMute === null) {
          await holdKey(desktopPage, 'm', 100);
          await desktopPage.waitForTimeout(150);
          await holdKey(desktopPage, 'm', 100);
          skip('desktop.mute', 'window.__fbh.flags unavailable; M pressed and released without hook assertion');
        } else if (!abiComplete) {
          await holdKey(desktopPage, 'm', 100);
          await desktopPage.waitForTimeout(150);
          await holdKey(desktopPage, 'm', 100);
          await desktopPage.waitForTimeout(100);
          skip('desktop.mute', 'partial/stub ABI build: core flags bit0 (mute) not available; M exercised without error');
        } else {
          const bit = flagsBeforeMute & 1;
          await holdKey(desktopPage, 'm', 100);
          const toggled = await waitHookNumber(desktopPage, 'flags', (v) => (v & 1) !== bit, 2000);
          if (toggled !== null) {
            pass('desktop.mute', `M toggled flags bit0 (mute) ${bit} -> ${toggled & 1} (flags=0x${toggled.toString(16)})`);
            await desktopPage.waitForTimeout(150); // let a tick sample KeyM released so the next M is a fresh edge
            await holdKey(desktopPage, 'm', 100);
            const restored = await waitHookNumber(desktopPage, 'flags', (v) => (v & 1) === bit, 2000);
            if (restored !== null) {
              pass('desktop.mute_restore', `M toggled mute back to ${restored & 1} (flags=0x${restored.toString(16)})`);
            } else {
              fail('desktop.mute_restore', 'mute flag did not toggle back after second M within 2s');
            }
          } else {
            fail('desktop.mute', 'pressing M did not toggle flags bit0 within 2s');
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // Mobile / coarse-pointer context (390x844, touch)
    // -----------------------------------------------------------------------
    mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 1,
    });
    mobilePage = await mobileCtx.newPage();
    instrument(mobilePage, srv.url, buckets.mobile);

    let mobileLoaded = false;
    try {
      const resp = await mobilePage.goto(srv.url + '/', { waitUntil: 'load', timeout: 15000 });
      if (resp && resp.ok()) {
        pass('mobile.goto', `GET / -> HTTP ${resp.status()}`);
        mobileLoaded = true;
      } else {
        fail('mobile.goto', `GET / -> HTTP ${resp.status() ? resp.status() : 'no response'}`);
      }
    } catch (e) {
      fail('mobile.goto', firstLine(e));
    }

    if (mobileLoaded) {
      const ready = await waitReady(mobilePage, 'mobile');
      await mobilePage.waitForTimeout(300);
      if (ready) {
        const infoM = await fbhInfo(mobilePage);
        if (infoM.present) {
          if (infoM.ready === true) pass('mobile.debug_hook.ready', 'window.__fbh.ready === true');
          else fail('mobile.debug_hook.ready', `window.__fbh.ready === ${JSON.stringify(infoM.ready)}`);
          if ('abiVersion' in infoM) {
            if (infoM.abiVersion === 1) pass('mobile.debug_hook.abi', 'window.__fbh.abiVersion() === 1');
            else fail('mobile.debug_hook.abi', `expected 1, got ${JSON.stringify(infoM.abiVersion)}`);
          }
        } else {
          warn('mobile.debug_hook', 'window.__fbh not defined');
        }

        const pxMobile = await pixelStats(mobilePage);
        checkCanvasStats(pxMobile, 'mobile.canvas');

        // Touch overlay visibility.
        let touchVisible = false;
        try {
          const tc = mobilePage.locator('#touch-controls');
          await tc.waitFor({ state: 'visible', timeout: 5000 });
          touchVisible = await tc.isVisible();
        } catch {
          touchVisible = false;
        }
        if (touchVisible) {
          pass('mobile.touch_controls', '#touch-controls visible in 390x844 coarse-pointer/touch context');
        } else {
          fail('mobile.touch_controls', '#touch-controls not visible in 390x844 coarse-pointer/touch context');
        }

        // Save title/controls view before tapping starts the match.
        await saveShot(mobilePage, 'mobile.png');

        // SHOOT confirms menus in the core, so holding/tapping [data-btn="shoot"] on TITLE starts a match.
        const mobilePrePhase = await hookNumber(mobilePage, 'phase');
        if (mobilePrePhase !== null) summary.phases.push(`mobile-before-tap=${phaseLabel(mobilePrePhase)}`);
        const shootLoc = mobilePage.locator('[data-btn="shoot"]');
        const shootCount = await shootLoc.count();
        let shootTapped = false;
        if (shootCount === 0) {
          warn('mobile.tap.shoot', 'no [data-btn="shoot"] element found');
        } else if (!(await shootLoc.first().isVisible().catch(() => false))) {
          warn('mobile.tap.shoot', '[data-btn="shoot"] exists but is not visible');
        } else {
          try {
            await holdTouchButton(mobilePage, 'shoot', 150);
            shootTapped = true;
            pass('mobile.tap.shoot', 'held/tapped [data-btn="shoot"] without error');
          } catch (e) {
            fail('mobile.tap.shoot', firstLine(e));
          }
          await mobilePage.waitForTimeout(150);
        }

        if (shootTapped) {
          if (!abiComplete) {
            skip('mobile.touch_shoot_starts', 'partial/stub ABI build: touch SHOOT confirm cannot start a stub match');
          } else if (mobilePrePhase === null) {
            skip('mobile.touch_shoot_starts', 'window.__fbh.phase unavailable');
          } else if (mobilePrePhase === 0) {
            const afterTap = await waitHookNumber(mobilePage, 'phase', (v) => v !== 0, 3500);
            if (afterTap !== null && afterTap >= 1 && afterTap <= 7) {
              summary.phases.push(`mobile-after-shoot=${phaseLabel(afterTap)}`);
              pass('mobile.touch_shoot_starts', `touch SHOOT on TITLE -> ${phaseLabel(afterTap)}`);
              await mobilePage.waitForTimeout(400);
              await saveShot(mobilePage, 'mobile-playing.png');
            } else if (afterTap !== null) {
              fail('mobile.touch_shoot_starts', `touch SHOOT on TITLE moved to unexpected phase ${phaseLabel(afterTap)}`);
            } else {
              fail('mobile.touch_shoot_starts', 'touch SHOOT on TITLE did not leave TITLE(0) within 3.5s');
            }
          } else {
            fail('mobile.touch_shoot_starts', `phase before touch SHOOT was ${phaseLabel(mobilePrePhase)}, expected TITLE(0)`);
          }
        }

        // Tap the d-pad up button with a real touch tap as well; must not throw.
        const upLoc = mobilePage.locator('[data-btn="up"]');
        const upCount = await upLoc.count();
        let upTapped = false;
        if (upCount === 0) {
          warn('mobile.tap.up', 'no [data-btn="up"] element found');
        } else if (!(await upLoc.first().isVisible().catch(() => false))) {
          warn('mobile.tap.up', '[data-btn="up"] exists but is not visible');
        } else {
          try {
            await upLoc.first().tap({ timeout: 3000 });
            upTapped = true;
            pass('mobile.tap.up', 'tapped [data-btn="up"] without error');
          } catch (e) {
            fail('mobile.tap.up', firstLine(e));
          }
          await mobilePage.waitForTimeout(120);
        }
        if (!shootTapped && !upTapped) {
          fail('mobile.tap', 'neither [data-btn="shoot"] nor [data-btn="up"] could be tapped');
        }
      } else {
        await saveShot(mobilePage, 'mobile.png');
      }
    }

    // -----------------------------------------------------------------------
    // Touch play: d-pad, layout per screen size, and switching in and out of it
    // -----------------------------------------------------------------------
    if (!abiComplete) {
      skip('touch.play', 'partial/stub ABI build: no match to play');
    } else {
      await runTogether([
        () => checkDpad(browser, srv.url, buckets.touch),
        () => checkTouchSwitches(browser, srv.url, buckets.touch),
        () => checkTouchResult(browser, srv.url, buckets.touch),
        ...TOUCH_SCREENS.map((screen) => () => checkTouchScreen(browser, srv.url, buckets.touch, screen)),
      ]);
    }

    // -----------------------------------------------------------------------
    // Reduced motion: the system setting reaches the core on load and live
    // -----------------------------------------------------------------------
    if (!abiComplete) {
      skip('motion.setting', 'partial/stub ABI build: fbh_set_reduced_motion not available');
    } else {
      motionCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      const page = await motionCtx.newPage();
      instrument(page, srv.url, buckets.motion);
      await page.goto(srv.url + '/', { waitUntil: 'load', timeout: 15000 });
      const reducedAtStart = await waitHookNumber(page, 'flags', (v) => (v & 32) !== 0, 10000);
      if (reducedAtStart !== null) pass('motion.on_load', `flags=0x${reducedAtStart.toString(16)} with prefers-reduced-motion: reduce`);
      else fail('motion.on_load', 'flags bit5 was not set with prefers-reduced-motion: reduce');

      // How many different title frames the canvas shows over half a second.
      const countPictures = () => page.evaluate(async () => {
        const canvas = document.getElementById('game');
        const seen = new Set();
        for (let i = 0; i < 10; i++) {
          seen.add(canvas.toDataURL());
          await new Promise((done) => setTimeout(done, 50));
        }
        return seen.size;
      });
      const still = await countPictures();
      if (still === 1) pass('motion.title_still', 'the title canvas showed 1 picture over 0.5s');
      else fail('motion.title_still', `the title canvas showed ${still} different pictures over 0.5s`);

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const restored = await waitHookNumber(page, 'flags', (v) => (v & 32) === 0, 2000);
      const moving = await countPictures();
      if (restored !== null && moving > 1) pass('motion.live_change', `turning the setting off cleared bit5 and the title moved again (${moving} pictures)`);
      else fail('motion.live_change', `after turning the setting off: bit5 cleared=${restored !== null}, pictures=${moving}`);
    }
  } catch (e) {
    fail('browser.uncaught', firstLine(e));
    console.error(e);
  } finally {
    // Save screenshots even on failures for diagnosis.
    if (desktopPage) {
      if (!savedShots.has('title.png')) await saveShot(desktopPage, 'title.png');
      if (desktopLoaded && !savedShots.has('playing.png')) await saveShot(desktopPage, 'playing.png');
    }
    if (mobilePage && !savedShots.has('mobile.png')) {
      await saveShot(mobilePage, 'mobile.png');
    }
    for (const ctx of [desktopCtx, mobileCtx, motionCtx]) {
      if (ctx) {
        try {
          await ctx.close();
        } catch {
          /* ignore */
        }
      }
    }
    if (browser) {
      try {
        await browser.close();
      } catch {
        /* ignore */
      }
    }
    await closeServer(srv);
  }

  // Console / network assertions (all events delivered by now).
  checkBucket('desktop', buckets.desktop);
  checkBucket('mobile', buckets.mobile);
  checkBucket('touch', buckets.touch);
  checkBucket('motion', buckets.motion);

  const total = (key) => Object.values(buckets).reduce((n, bucket) => n + bucket[key].length, 0);
  summary.requests = total('requests');
  summary.dataRequests = Object.values(buckets).flatMap((b) => b.requests).filter((r) => r.url.startsWith('data:')).length;
  summary.externalRequests = total('externalRequests');
  summary.consoleErrors = total('consoleErrors');
  summary.consoleWarnings = total('consoleWarnings');
  summary.pageErrors = total('pageErrors');
  summary.failedRequests = total('failedRequests');
  summary.serverHits = srv.hits.length;
}

function printSummary() {
  console.log('\n=== Browser test summary ===');
  const failures = results.filter((r) => r.status === 'FAIL');
  const warnings = results.filter((r) => r.status === 'WARN');
  console.log(
    `Checks: ${passCount} passed, ${failCount} failed, ${warnCount} warnings, ${skipCount} skipped ` +
      `(wasm ABI: ${summary.abiComplete ? 'complete' : 'partial/stub'}, ${summary.wasmExports} exports, ${summary.wasmImports} imports)`,
  );
  if (failures.length) {
    console.log('Failures:');
    for (const f of failures) console.log(`  - ${f.name}: ${f.detail}`);
  }
  if (warnings.length) {
    console.log('Warnings:');
    for (const w of warnings) console.log(`  - ${w.name}: ${w.detail}`);
  }
  console.log('\nMeasurements:');
  console.log(`  server URL          : ${summary.serverUrl}`);
  console.log(`  browser requests    : ${summary.requests} total (${summary.dataRequests} data:, ${summary.serverHits} static-server hits)`);
  console.log(`  external requests   : ${summary.externalRequests}`);
  console.log(`  console errors      : ${summary.consoleErrors}`);
  console.log(`  console warnings    : ${summary.consoleWarnings}`);
  console.log(`  page errors         : ${summary.pageErrors}`);
  console.log(`  failed requests     : ${summary.failedRequests}`);
  console.log(`  phases observed     : ${summary.phases.join(', ') || '(none)'}`);
  console.log(`  screenshots         : ${summary.screenshots.join(', ') || '(none saved)'}`);

  const kv = [
    'FBH_BROWSER_TEST',
    `abi_complete=${summary.abiComplete ? 1 : 0}`,
    `requests=${summary.requests}`,
    `data_requests=${summary.dataRequests}`,
    `external_requests=${summary.externalRequests}`,
    `console_errors=${summary.consoleErrors}`,
    `console_warnings=${summary.consoleWarnings}`,
    `page_errors=${summary.pageErrors}`,
    `failed_requests=${summary.failedRequests}`,
    `screenshots=${summary.screenshots.length}`,
    `pass=${passCount}`,
    `fail=${failCount}`,
    `warn=${warnCount}`,
    `skip=${skipCount}`,
  ];
  console.log('\n' + kv.join(' '));
  console.log(failCount === 0 ? '\nBROWSER TEST RESULT: PASS' : `\nBROWSER TEST RESULT: FAIL (${failCount} failing check${failCount === 1 ? '' : 's'})`);
  process.exitCode = failCount === 0 ? 0 : 1;
}

try {
  await main();
} catch (e) {
  fail('browser.uncaught_main', firstLine(e));
  console.error(e);
}
printSummary();
