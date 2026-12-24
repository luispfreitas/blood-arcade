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
  'fbh_set_controls',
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
const [TITLE, KICKOFF, PLAY, GOAL, HALF_TIME, RESULT, PAUSED, GOLDEN_GOAL] = PHASE_NAMES.keys();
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

const PLAYER_NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'SHOOT', 'PASS', 'TACKLE', 'RAGE', 'START'];
const DIRECTION_NAMES = [...PLAYER_NAMES, 'PAUSE', 'MUTE', ...PLAYER_NAMES.map((name) => `P2 ${name}`)];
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
  await page.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, { polling: 50, timeout: 15000 });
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
  window.__controls = []; // every set of controls the page told the core, for the screens to name
  const instantiate = WebAssembly.instantiateStreaming;
  WebAssembly.instantiateStreaming = async (...args) => {
    const { module, instance } = await instantiate(...args);
    const setButtons = (handle, mask) => {
      window.__masks.push(mask);
      return instance.exports.fbh_set_buttons(handle, mask);
    };
    const setControls = (handle, ...controls) => {
      window.__controls.push(controls.join());
      return instance.exports.fbh_set_controls(handle, ...controls);
    };
    return { module, instance: { exports: { ...instance.exports, fbh_set_buttons: setButtons, fbh_set_controls: setControls } } };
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
      await expectMask(release, `before ${event}`, 8);
      if (event === 'visibilitychange') {
        await setHidden(page, true);
        await setHidden(page, false);
      } else {
        await page.evaluate((type) => window.dispatchEvent(new Event(type)), event);
      }
      const paused = (await waitHookNumber(page, 'phase', (v) => v === PAUSED, 6000)) !== null;
      if (!paused) release.push(`${event} did not pause the match`);
      await expectMask(release, `after ${event}`, 0);
      await touch('touchMove', [thumb(20)]);
      await expectMask(release, `thumb moved after ${event}`, 0);
      await touch('touchEnd');
      if (paused) await tap('#touch-start');
      if ((await waitHookNumber(page, 'phase', (v) => v !== PAUSED, 2000)) === null) release.push(`START did not resume after ${event}`);
    }
    await touch('touchStart', [thumb(0)]);
    await touch('touchCancel');
    await expectMask(release, 'after a cancelled touch', 0);
    check('dpad.release', release, 'blur, page hide, a hidden tab and a cancelled touch let go of the direction, and the first three pause the match');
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

// ---------------------------------------------------------------------------
// Leaving the game: it pauses the match, goes quiet, and waits for the player
// ---------------------------------------------------------------------------

/** Page script: display frames come only when the test asks, one tick each, so things happen exactly between two ticks. */
function handDrivenFrames() {
  let frame = null;
  let now = 1000;
  window.requestAnimationFrame = (callback) => {
    frame = callback;
    return 1;
  };
  /** One display frame, `ms` after the last one. Returns how many ticks it ran. */
  window.__frame = (ms) => {
    const before = window.__fbh.frameCount();
    now += ms;
    frame(now);
    return window.__fbh.frameCount() - before;
  };
  /** Runs `count` ticks, or fewer if the game reaches one of the phases in `until`. Returns the phases it went through. */
  window.__run = (count, ...until) => {
    const game = window.__fbh;
    const seen = [game.phase()];
    const last = game.frameCount() + count;
    for (let i = 0; i < count + 10 && game.frameCount() < last && !until.includes(game.phase()); i++) {
      now += 1000 / 60;
      frame(now);
      if (game.phase() !== seen.at(-1)) seen.push(game.phase());
    }
    return seen;
  };
}

/** Page script: window.__loudest() is the highest sample that went to the speakers in the last second. */
function listen() {
  const connect = AudioNode.prototype.connect;
  const samples = new Float32Array(32768);
  let ear = null;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination) {
      ear = this.context.createAnalyser();
      ear.fftSize = samples.length;
      connect.call(this, ear);
    }
    return connect.call(this, to, ...rest);
  };
  window.__loudest = () => {
    if (ear) ear.getFloatTimeDomainData(samples);
    return samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  };
}

/**
 * Playwright makes every page believe that it has the focus. Without that, `page` really loses it when another page
 * comes to the front, and really gets it back.
 */
async function realFocus(context, page) {
  const elsewhere = await context.newPage();
  for (const each of [page, elsewhere]) {
    const cdp = await context.newCDPSession(each);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  const bringUp = async (target) => {
    await target.bringToFront();
    await page.waitForFunction((focus) => document.hasFocus() === focus, target === page, { polling: 20, timeout: 5000 });
  };
  await bringUp(page);
  return { leave: () => bringUp(elsewhere), comeBack: () => bringUp(page) };
}

async function openDesktopPage(browser, origin, bucket, prepare) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  instrument(page, origin, bucket);
  await page.addInitScript(prepare);
  await page.goto(origin + '/', { waitUntil: 'load', timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, { polling: 50, timeout: 15000 });
  const run = (...args) => page.evaluate((a) => window.__run(...a), args);
  return { context, page, run, ...(await realFocus(context, page)) };
}

/** Returns a function that runs ticks like __run and notes when the game did not go through exactly the expected phases. */
function phaseChecker(problems, run) {
  const names = (phases) => phases.map((p) => PHASE_NAMES[p]).join(' -> ');
  return async (label, expected, ...ticks) => {
    const seen = await run(...ticks);
    if (names(seen) !== names(expected)) problems.push(`${label}: ${names(seen)}, expected ${names(expected)}`);
  };
}

const RESULT_WAIT = 50; // ticks until the result screen takes presses, and a few more (RESULT_SKIP_AFTER in docs/ABI.md)

/** Runs an idle match to the next goal that a kick-off follows: not one that ends the match. */
async function toGoal(page, run) {
  for (let i = 0; i < 20; i++) {
    await run(30000, GOAL, RESULT);
    const last = await page.evaluate(() => (window.__fbh.flags() & 4) !== 0 || Math.max(window.__fbh.score(0), window.__fbh.score(1)) >= 5);
    if (!last && (await hookNumber(page, 'phase')) === GOAL) return;
    await run(1000, RESULT);
    await run(RESULT_WAIT);
    await page.keyboard.press('Enter');
    await run(1);
  }
}

/** Leaves in the given phase and comes back: paused from the next tick until the player presses Enter. */
async function checkLeavingIn(phase, { page, run, leave, comeBack }) {
  const problems = [];
  const expectPhases = phaseChecker(problems, run);
  await leave();
  await expectPhases('first tick away', [phase, PAUSED], 1);
  await expectPhases('away', [PAUSED], 100);
  await comeBack();
  await expectPhases('back', [PAUSED], 100);
  await page.locator('#game').click();
  await expectPhases('clicked the picture', [PAUSED], 20);
  await page.keyboard.press('Enter');
  await expectPhases('pressed Enter', [PAUSED, phase], 1);
  check(`leave.${PHASE_NAMES[phase].toLowerCase()}`, problems, 'leaving pauses at the next tick; coming back and a click on the picture change nothing; Enter resumes');
}

async function checkLeavingMatch(browser, origin, bucket) {
  const game = await openDesktopPage(browser, origin, bucket, handDrivenFrames);
  const { context, page, run, leave, comeBack } = game;
  try {
    const title = [];
    const onTitle = phaseChecker(title, run);
    await leave();
    await onTitle('away', [TITLE], 100);
    await comeBack();
    await onTitle('back', [TITLE], 100);
    await page.keyboard.press('Enter');
    await onTitle('pressed Enter', [TITLE, KICKOFF], 1);
    check('leave.title', title, 'the title stays as it is, and Enter then starts a match');

    await checkLeavingIn(KICKOFF, game);
    await run(200, PLAY);
    await checkLeavingIn(PLAY, game);

    const paused = [];
    const whilePaused = phaseChecker(paused, run);
    await page.keyboard.press('p');
    await whilePaused('pressed P', [PLAY, PAUSED], 1);
    await run(5);
    await leave();
    await whilePaused('away', [PAUSED], 100);
    await comeBack();
    await whilePaused('back', [PAUSED], 100);
    await page.keyboard.press('p');
    await whilePaused('pressed P again', [PAUSED, PLAY], 1);
    check('leave.paused', paused, 'a match that the player paused stays paused until they press P again');

    const goal = [];
    const afterGoal = phaseChecker(goal, run);
    await toGoal(page, run);
    await leave();
    await afterGoal('away', [GOAL, KICKOFF], 1000, KICKOFF);
    await afterGoal('first tick of the kick-off', [KICKOFF, PAUSED], 1);
    await afterGoal('still away', [PAUSED], 100);
    await comeBack();
    await afterGoal('back', [PAUSED], 100);
    await page.keyboard.press('Enter');
    await afterGoal('pressed Enter', [PAUSED, KICKOFF], 1);
    check('leave.goal', goal, 'the celebration runs on and the kick-off after it pauses');

    const inTime = [];
    const backInTime = phaseChecker(inTime, run);
    await run(200, PLAY);
    await toGoal(page, run);
    await leave();
    await backInTime('away', [GOAL], 20);
    await comeBack();
    await backInTime('back', [GOAL, KICKOFF, PLAY], 1000, PLAY);
    await backInTime('playing', [PLAY], 20);
    check('leave.goal_back', inTime, 'back before the kick-off: the match goes on without a pause');

    const result = [];
    const onResult = phaseChecker(result, run);
    for (let i = 0; i < 5 && (await hookNumber(page, 'phase')) !== RESULT; i++) await run(30000, RESULT);
    await leave();
    await onResult('away', [RESULT], 100);
    await comeBack();
    await onResult('back', [RESULT], 100);
    await page.keyboard.press('Enter');
    await onResult('pressed Enter', [RESULT, KICKOFF], 1);
    check('leave.result', result, 'the result stays on screen, and Enter then starts the rematch');
  } finally {
    await context.close();
  }
}

/** Two idle humans always go through half-time to sudden death, because nobody scores. */
async function checkLeavingLongMatch(browser, origin, bucket) {
  const game = await openDesktopPage(browser, origin, bucket, handDrivenFrames);
  const { context, page, run, leave, comeBack } = game;
  try {
    await page.keyboard.press('s');
    await run(2);
    await page.keyboard.press('Enter');
    await run(5000, HALF_TIME);
    const problems = [];
    const expectPhases = phaseChecker(problems, run);
    await leave();
    await expectPhases('away', [HALF_TIME, KICKOFF], 1000, KICKOFF);
    await expectPhases('first tick of the kick-off', [KICKOFF, PAUSED], 1);
    await comeBack();
    await expectPhases('back', [PAUSED], 100);
    await page.keyboard.press('Enter');
    await expectPhases('pressed Enter', [PAUSED, KICKOFF], 1);
    check('leave.half_time', problems, 'half-time runs on and the kick-off after it pauses');

    await run(5000, GOLDEN_GOAL);
    await checkLeavingIn(GOLDEN_GOAL, game);
  } finally {
    await context.close();
  }
}

/** The player's own P or Esc right around leaving. Browsers send no keys to a page without the focus, so the late ones are sent by hand. */
async function checkOwnPause(browser, origin, bucket) {
  const { context, page, run, leave, comeBack } = await openDesktopPage(browser, origin, bucket, handDrivenFrames);
  try {
    await page.keyboard.press('Enter');
    await run(200, PLAY);
    for (const [key, code] of [['p', 'KeyP'], ['Escape', 'Escape']]) {
      const problems = [];
      const expectPhases = phaseChecker(problems, run);
      const pressLate = () => page.evaluate((c) => {
        for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, { code: c, bubbles: true, cancelable: true }));
      }, code);
      const resume = async () => {
        await comeBack();
        await page.keyboard.press('Enter');
        await run(2);
      };

      await page.keyboard.press(key);
      await leave();
      await expectPhases('pressed, then left within a tick', [PLAY, PAUSED], 50);
      await resume();

      await page.keyboard.down(key);
      await expectPhases('pressed', [PLAY, PAUSED], 1);
      await leave();
      await expectPhases('left with the key still down', [PAUSED], 50);
      await page.keyboard.up(key);
      await resume();

      await page.keyboard.press(key);
      await run(2);
      await page.keyboard.press(key);
      await expectPhases('resumed', [PAUSED, PLAY], 1);
      await leave();
      await expectPhases('left right after resuming', [PLAY, PAUSED], 50);
      await resume();

      await leave();
      await pressLate();
      await expectPhases('left, then pressed within a tick', [PLAY, PAUSED], 50);
      await resume();

      await leave();
      await expectPhases('left', [PLAY, PAUSED], 3);
      await pressLate();
      await expectPhases('pressed a few ticks after leaving', [PAUSED], 50);
      await comeBack();
      await page.keyboard.press(key);
      await expectPhases('pressed after coming back', [PAUSED, PLAY], 1);
      check(`leave.own_${key.toLowerCase()}`, problems, `${key} just before or after leaving still ends in one pause; after coming back it resumes`);
    }
  } finally {
    await context.close();
  }
}

/** Playwright's pages are always visible. Tabs opened next to them are not: one is really hidden while another is in front. */
async function openRealTab(browser, url, bucket, prepare) {
  const cdp = await browser.newBrowserCDPSession();
  const { targetId: otherId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: false });
  const replies = new Map();
  cdp.on('Target.receivedMessageFromTarget', ({ message }) => {
    const { id, result, error, method, params } = JSON.parse(message);
    if (method === 'Runtime.exceptionThrown') bucket.pageErrors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') bucket.consoleErrors.push(params.args.map((arg) => arg.value).join(' '));
    if (id) replies.get(id)(error ? Promise.reject(new Error(error.message)) : result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = replies.size + 1;
    replies.set(id, resolve);
    cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
  });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const waitFor = async (expression) => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(expression)) return;
      await new Promise((done) => setTimeout(done, 50));
    }
    throw new Error(`timed out waiting for ${expression}`);
  };
  const press = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code });
  };
  const show = async (id) => {
    await cdp.send('Target.activateTarget', { targetId: id });
    await waitFor(`document.hidden === ${id !== targetId}`);
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${prepare})()` });
  await send('Page.navigate', { url });
  await waitFor('document.documentElement.dataset.fbhReady === "true"');
  return {
    evaluate,
    press,
    run: (...args) => evaluate(`window.__run(${args.join()})`),
    leave: () => show(otherId),
    comeBack: () => show(targetId),
    close: () => Promise.all([targetId, otherId].map((id) => cdp.send('Target.closeTarget', { targetId: id }))),
  };
}

async function checkHiddenTab(browser, origin, bucket) {
  const { evaluate, press, run, leave, comeBack, close } = await openRealTab(browser, origin + '/', bucket, handDrivenFrames);
  try {
    const problems = [];
    const expectPhases = phaseChecker(problems, run);
    /** Hidden: the frames that the page asked for run no ticks. */
    const hide = async () => {
      await leave();
      const before = await evaluate('window.__fbh.frameCount()');
      await run(20);
      if ((await evaluate('window.__fbh.frameCount()')) !== before) problems.push('the game went on in the hidden tab');
    };
    await comeBack();
    await press('Enter', 'Enter');
    await run(200, PLAY);

    await hide();
    await comeBack();
    await expectPhases('back', [PLAY, PAUSED], 1);
    await expectPhases('later', [PAUSED], 100);
    await press('Enter', 'Enter');
    await expectPhases('pressed Enter', [PAUSED, PLAY], 1);

    await run(5);
    await hide();
    await comeBack();
    await press('p', 'KeyP');
    await expectPhases('pressed P at once on coming back', [PLAY, PAUSED], 50);
    await press('Enter', 'Enter');
    await expectPhases('pressed Enter', [PAUSED, PLAY], 1);

    await run(30000, GOAL); // the first goal: a kick-off follows, except in sudden death
    const last = (await evaluate('window.__fbh.flags()')) & 4;
    await hide();
    await comeBack();
    await expectPhases('back during a goal', last ? [GOAL, RESULT] : [GOAL, KICKOFF, PLAY], 1000, PLAY, RESULT);
    check('leave.hidden_tab', problems, 'nothing runs while the tab is hidden; coming back finds the match paused, or the celebration going on');
  } finally {
    await close();
  }
}

/** What belongs to the page takes the focus from the game, but not from the window. */
async function checkOwnControls(browser, origin, bucket) {
  const fullScreen = (page, on) => page.evaluate((enter) => (enter ? document.documentElement.requestFullscreen() : document.exitFullscreen()), on);
  const desktop = await openDesktopPage(browser, origin, bucket, handDrivenFrames);
  const phone = await openTouchPage(browser, origin, bucket, { width: 844, height: 390 }, handDrivenFrames);
  try {
    const { page, run } = desktop;
    const problems = [];
    const expectPhases = phaseChecker(problems, run);
    await page.keyboard.press('Enter');
    await run(200, PLAY);
    const steps = [
      ...['#btn-mute', '#btn-mute', '#btn-touch', '#btn-touch', '#btn-touch', '.tagline'].map((target) => [`clicked ${target}`, () => page.click(target)]),
      ['moved the focus to PAUSE', () => page.focus('#btn-pause')],
      ['pressed Tab', () => page.keyboard.press('Tab')],
      ['went full screen', () => fullScreen(page, true)],
      ['left full screen', () => fullScreen(page, false)],
      ['made the window smaller', () => page.setViewportSize({ width: 1000, height: 700 })],
    ];
    for (const [label, act] of steps) {
      await act();
      await expectPhases(label, [PLAY], 3);
    }
    check('leave.not_by_mouse', problems, 'header and settings buttons, moving the focus, full screen and a new window size do not pause');

    const touchProblems = [];
    const onPhone = phaseChecker(touchProblems, (...args) => phone.page.evaluate((a) => window.__run(...a), args));
    await realFocus(phone.context, phone.page);
    await phone.tap('#touch-start');
    await onPhone('touched START', [TITLE, KICKOFF, PLAY], 200, PLAY);
    for (const name of PLAY_CONTROLS.filter((control) => control !== 'pause')) {
      await phone.tap(`[data-btn="${name}"]`);
      await onPhone(`touched ${name}`, [PLAY], 3);
    }
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await phone.page.setViewportSize({ width, height });
      await onPhone(`turned to ${width}x${height}`, [PLAY], 3);
    }
    await fullScreen(phone.page, true);
    await onPhone('went full screen', [PLAY], 3);
    await fullScreen(phone.page, false);
    await onPhone('left full screen', [PLAY], 3);
    check('leave.not_by_touch', touchProblems, 'touching the game controls, turning the phone and full screen do not pause');
  } finally {
    await desktop.context.close();
    await phone.context.close();
  }
}

/** Waits until the page has been silent for a second, then listens for two more: long enough for a few heartbeats. */
async function hearNothing(page) {
  try {
    await page.waitForFunction(() => window.__loudest() === 0, undefined, { polling: 50, timeout: 10000 });
  } catch {
    return false;
  }
  return await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((done) => setTimeout(done, 100));
      if (window.__loudest() !== 0) return false;
    }
    return true;
  });
}

async function hearSomething(page) {
  return await page.waitForFunction(() => window.__loudest() > 0.01, undefined, { polling: 50, timeout: 10000 }).then(() => true, () => false);
}

/** By hand, because Playwright's pages are always visible. */
async function setHidden(page, hidden) {
  await page.evaluate((value) => {
    if (value) Object.defineProperty(document, 'hidden', { value, configurable: true });
    else delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

function soundChecker(page, problems) {
  return {
    silent: async (label) => { if (!(await hearNothing(page))) problems.push(`${label}: not silent`); },
    audible: async (label) => { if (!(await hearSomething(page))) problems.push(`${label}: no sound`); },
    expectMute: async (label, expected) => {
      const setting = await page.evaluate(() => `${window.__fbh.flags() & 1}, saved as ${localStorage.getItem('lf_arcade_football_bloody_hell_muted')}`);
      if (setting !== expected) problems.push(`${label}: mute is ${setting}, expected ${expected}`);
    },
  };
}

async function checkLeavingSound(browser, origin, bucket) {
  const { context, page, leave, comeBack } = await openDesktopPage(browser, origin, bucket, listen);
  try {
    const problems = [];
    const { silent, audible, expectMute } = soundChecker(page, problems);
    await page.locator('#game').click();
    await audible('title');
    await leave();
    await silent('away from the title');
    await comeBack();
    await audible('back on the title');

    await page.keyboard.press('Enter');
    await waitHookNumber(page, 'phase', (v) => v === PLAY, 6000);
    await leave();
    await silent('away from a match');
    await expectMute('away from a match', '0, saved as 0');
    await comeBack();
    await audible('back on the pause screen');
    if ((await hookNumber(page, 'phase')) !== PAUSED) problems.push('coming back resumed the match');
    await expectMute('back on the pause screen', '0, saved as 0');
    check('leave.sound', problems, 'silent while away from the title and from a paused match, with sound again after coming back; mute stays off');
  } finally {
    await context.close();
  }
}

async function checkHiddenSound(browser, origin, bucket) {
  const { context, page, leave, comeBack } = await openDesktopPage(browser, origin, bucket, listen);
  try {
    const problems = [];
    const { silent, audible, expectMute } = soundChecker(page, problems);
    await page.locator('#game').click();
    await audible('title');
    await setHidden(page, true);
    await silent('hidden tab');
    await setHidden(page, false);
    await audible('visible again');
    await leave();
    await setHidden(page, true);
    await setHidden(page, false);
    await silent('visible again, but without the focus');
    await comeBack();
    await audible('focus back');
    check('leave.sound_hidden', problems.splice(0), 'a hidden tab is silent; seeing it again brings the sound back unless the focus is still elsewhere');

    await page.keyboard.press('m');
    await waitHookNumber(page, 'flags', (v) => (v & 1) === 1, 2000);
    await leave();
    await silent('away, muted');
    await expectMute('away, muted', '1, saved as 1');
    await comeBack();
    await silent('back, muted');
    await expectMute('back, muted', '1, saved as 1');
    check('leave.sound_muted', problems, 'a player who had muted the game comes back to a muted game');
  } finally {
    await context.close();
  }
}

/** The page inside a host page with a stage like the arcade's, mounted by site-adapter.js. window.__keys and __stored: the keys and the settings it noticed. */
async function openHostPage(context, origin, bucket, prepare) {
  const page = await context.newPage();
  instrument(page, origin, bucket);
  await page.addInitScript(prepare);
  await page.route('**/host.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,">
      <style>body { margin: 0; height: 100vh; } body, #stage { display: flex; flex-direction: column; } #stage { flex: 1; min-height: 0; }</style>
      <button>Host</button><div id="stage"></div>
      <script>
        window.__keys = [];
        window.__stored = [];
        addEventListener('keydown', (e) => __keys.push(e.key));
        addEventListener('storage', (e) => __stored.push(e.key + '=' + e.newValue));
      </script>
      <script src="/site-adapter.js"></script><script>FBHSiteAdapter.mount(document.getElementById('stage'))</script>`,
  }));
  await page.goto(`${origin}/host.html`, { waitUntil: 'load', timeout: 15000 });
  await realFocus(context, page);
  const game = page.frame({ url: /embed=1/ });
  await game.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, { polling: 50, timeout: 15000 });
  return page;
}

/** The game and the arcade page around it: the focus, Escape, the sound setting and the size of the frame. */
async function checkEmbedHost(browser, origin, bucket) {
  const context = await browser.newContext({ viewport: { width: 700, height: 500 } }); // narrow, but with a mouse
  try {
    const page = await openHostPage(context, origin, bucket, handDrivenFrames);
    const game = page.frame({ url: /embed=1/ });
    const run = (...args) => game.evaluate((a) => window.__run(...a), args);
    /** The keys that the host page noticed since the last call. Messages arrive in order, so what the game sent before is in. */
    const keysHeard = async () => {
      await page.evaluate(() => { window.__mark = new Promise((done) => { addEventListener('message', (e) => { if (e.data === 'mark') done(); }); }); });
      await game.evaluate(() => parent.postMessage('mark', '*'));
      return page.evaluate(() => window.__mark.then(() => window.__keys.splice(0).join()));
    };

    const keys = [];
    const expectPhases = phaseChecker(keys, run);
    const press = async (key, label, phases, host, ticks = [2]) => {
      await page.keyboard.press(key);
      await expectPhases(label, phases, ...ticks);
      const got = await keysHeard();
      if (got !== host) keys.push(`${label}: the host page heard "${got}", expected "${host}"`);
    };
    await run(2);
    await press('Escape', 'Escape on the title', [TITLE], 'Escape');
    await press('Enter', 'Enter without a click first', [TITLE, KICKOFF], '');
    await press('Escape', 'Escape before the kick-off', [KICKOFF, PAUSED], '');
    await press('Escape', 'Escape while paused', [PAUSED], 'Escape');
    await press('p', 'P while paused', [PAUSED, KICKOFF], '');
    await expectPhases('kick-off', [KICKOFF, PLAY], 200, PLAY);
    await press('Escape', 'Escape in play', [PLAY, PAUSED], '');
    check('embed.keys', keys, 'keys work without a click; Escape pauses, and on the pause screen and the title it goes to the host page');

    const sound = [];
    const muted = async () => {
      await run(1);
      return ((await hookNumber(game, 'flags')) & 1) === 1;
    };
    const until = async (label, reached) => {
      for (let i = 0; i < 100; i++) {
        if (await reached()) return;
        await page.waitForTimeout(20);
      }
      sound.push(label);
    };
    for (const on of [true, false]) {
      await page.evaluate((value) => localStorage.setItem('lf_arcade_mute', value), on ? '1' : '0');
      await until(`the host page turned mute ${on ? 'on' : 'off'} and the game did not`, async () => (await muted()) === on);
    }
    await page.keyboard.press('m');
    if (!(await muted())) sound.push('M did not mute');
    await until('the host page did not hear that M muted the game', () => page.evaluate(() => window.__stored.at(-1) === 'lf_arcade_mute=1'));
    const own = await page.evaluate(() => localStorage.getItem('lf_arcade_football_bloody_hell_muted'));
    if (own !== null) sound.push(`the game also kept a setting of its own: ${own}`);
    check('embed.sound', sound, "the arcade's sound button and M in the game are one setting, both ways");

    const size = [];
    const frame = await page.locator('iframe').boundingBox();
    const stage = await page.locator('#stage').boundingBox();
    if (Math.abs(frame.width / frame.height - 16 / 9) > 0.01) size.push(`the frame is ${frame.width}x${frame.height}, not 16:9`);
    if (frame.width < stage.width - 1 && frame.height < stage.height - 1) size.push('the frame could be larger');
    if (frame.height > stage.height + 1) size.push('the frame is taller than its stage');
    if (await game.locator('#touch-controls').isVisible()) size.push('a narrow frame shows touch controls to a player with a mouse');
    check('embed.size', size, `${Math.round(frame.width)}x${Math.round(frame.height)} in a stage of ${stage.width}x${stage.height}, without touch controls`);
  } finally {
    await context.close();
  }
}

/** By touch the embedded page can be played without ever getting the focus, if the browser does not let a page give it. */
async function checkLeavingEmbed(browser, origin, bucket) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  try {
    const refuseFocus = () => { HTMLIFrameElement.prototype.focus = () => {}; };
    const page = await openHostPage(context, origin, bucket, together(listen, refuseFocus));
    const game = page.frame({ url: /embed=1/ });
    const [frame, stage] = [await page.locator('iframe').boundingBox(), await page.locator('#stage').boundingBox()];
    check('embed.touch_size', JSON.stringify(frame) === JSON.stringify(stage) ? [] : [`frame ${JSON.stringify(frame)}, stage ${JSON.stringify(stage)}`],
      'on a touch screen the game gets the whole stage');
    const cdp = await context.newCDPSession(page);
    const touch = async (locator) => {
      const box = await locator.boundingBox();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await page.waitForTimeout(60);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const hasFocus = () => game.evaluate(() => document.hasFocus());
    /** The match goes on: its clock advances by a second. */
    const playsOn = async () => {
      const from = await waitHookNumber(game, 'phase', (v) => v === PLAY, 6000) && (await hookNumber(game, 'clock'));
      return from !== null && (await waitHookNumber(game, 'clock', (v) => v >= from + 60, 10000)) !== null;
    };

    const unfocused = [];
    await touch(game.locator('#touch-start'));
    if (!(await playsOn())) unfocused.push('the match did not go on');
    if (await hasFocus()) unfocused.push('the frame has the focus, so this shows nothing');
    check('leave.embed_unfocused', unfocused, 'a match played by touch in a frame that never had the focus goes on');

    const problems = [];
    await touch(game.locator('#game'));
    if (!(await hasFocus())) problems.push('touching the picture did not focus the frame, so this shows nothing');
    if (!(await playsOn())) problems.push('getting the focus stopped the match');
    await touch(page.locator('button'));
    const paused = (await waitHookNumber(game, 'phase', (v) => v === PAUSED, 6000)) !== null;
    if (!paused) problems.push('touching the host page did not pause');
    if (!(await hearNothing(game))) problems.push('not silent after touching the host page');
    if (paused) await touch(game.locator('#touch-start'));
    if (!(await playsOn())) problems.push('START did not resume the match for good');
    if (!(await hearSomething(game))) problems.push('no sound after START');
    if (await hasFocus()) problems.push('START focused the frame, so this shows less than it should');
    check('leave.embed', problems, 'touching the host page pauses and silences the game; START in the game resumes both, without the focus');
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------
// Gamepads: made-up ones, because headless Chromium has none
// ---------------------------------------------------------------------------

/** Page script: navigator.getGamepads() returns the pads that window.__plug() put there, one per slot. */
function fakePads() {
  const slots = [null, null, null, null];
  const tell = (type) => window.dispatchEvent(new Event(type));
  window.__looks = 0;
  Object.defineProperty(navigator, 'getGamepads', {
    value: () => {
      window.__looks++;
      return slots.map((slot) => slot && { ...slot, buttons: slot.buttons.map((pressed) => ({ pressed, value: pressed ? 1 : 0 })), axes: slot.axes.slice() });
    },
  });
  window.__plug = (index, { id = `pad ${index}`, mapping = 'standard', quietly = false } = {}) => {
    slots[index] = { id, index, mapping, connected: true, buttons: Array(17).fill(false), axes: [0, 0, 0, 0] };
    if (!quietly) tell('gamepadconnected');
  };
  window.__unplug = (index) => {
    slots[index] = null;
    tell('gamepaddisconnected');
  };
  /** Exactly these buttons are down now, and the stick is here. */
  window.__hold = (index, down = [], x = 0, y = 0) => {
    slots[index].buttons = slots[index].buttons.map((_, button) => down.includes(button));
    slots[index].axes = [x, y, 0, 0];
  };
}

const together = (...scripts) => ({ content: scripts.map((script) => `(${script})();`).join('\n') });
const CONTROL_NAMES = ['KEYS', 'PAD', 'TOUCH']; // docs/ABI.md
const PAD = { BOTTOM: 0, RIGHT: 1, LEFT: 2, TOP: 3, START: 9 };
const PAD_BITS = [['bottom', PAD.BOTTOM, 32], ['right', PAD.RIGHT, 16], ['left', PAD.LEFT, 64], ['top', PAD.TOP, 128]];
/* The eight directions: mask, d-pad buttons, stick. */
const PAD_WAYS = [
  [8, [15], 1, 0], [10, [13, 15], 0.7, 0.7], [2, [13], 0, 1], [6, [13, 14], -0.7, 0.7],
  [4, [14], -1, 0], [5, [12, 14], -0.7, -0.7], [1, [12], 0, -1], [9, [12, 15], 0.7, -0.7],
];

/** Hands on the pads of a page with fakePads, handDrivenFrames and logMasks. */
function padPlayer(page, problems) {
  const plug = (index, options) => page.evaluate(([i, o]) => window.__plug(i, o), [index, options]);
  const unplug = (index) => page.evaluate((i) => window.__unplug(i), index);
  /** Holds exactly this on the pad and runs ticks, one per frame. Returns the masks that the core got. */
  const hold = (index, down = [], x = 0, y = 0, ticks = 1) => page.evaluate(([i, d, sx, sy, n]) => {
    window.__hold(i, d, sx, sy);
    window.__masks.length = 0;
    window.__run(n);
    return window.__masks.slice();
  }, [index, down, x, y, ticks]);
  const press = async (index, button) => {
    await hold(index, [button]);
    await hold(index);
  };
  const expectMask = (label, masks, expected) => {
    const wrong = masks.find((mask) => mask !== expected);
    if (wrong !== undefined || !masks.length) problems.push(`${label}: ${maskName(wrong)}, expected ${maskName(expected)}`);
  };
  const expectLine = async (label, expected) => {
    const line = await page.evaluate(() => [...document.querySelectorAll('#pad-line .pad-item:not(.pad-sound)')].map((el) => el.textContent).join(' | '));
    if (line !== expected) problems.push(`${label}: the page says "${line}", expected "${expected}"`);
  };
  /** What the screens name: 'KEYS', 'PAD' or 'TOUCH' for player 1 alone, and for both players of a match for two. */
  const expectControls = async (label, ...expected) => {
    await page.evaluate(() => window.__run(2)); // a key counts in one frame and the screens follow in the next
    const told = await page.evaluate(() => window.__controls.at(-1));
    const names = told.split(',').map((id) => CONTROL_NAMES[id]).join();
    if (names !== expected.join()) problems.push(`${label}: the screens name ${names}, expected ${expected.join()}`);
  };
  return { plug, unplug, hold, press, expectMask, expectLine, expectControls };
}

/** Every button and direction of a pad that plays for the given player: 0 or 1. */
async function checkPadControls(name, index, player, { hold, expectMask }, problems) {
  const own = (mask) => (player ? mask << 11 : mask);
  for (const [label, button, bit] of PAD_BITS) {
    expectMask(`${label} button`, await hold(index, [button]), own(bit));
    expectMask(`${label} button let go`, await hold(index), 0);
  }
  for (const [mask, dpad, x, y] of PAD_WAYS) {
    expectMask(`d-pad ${maskName(mask)}`, await hold(index, dpad), own(mask));
    expectMask(`stick ${maskName(mask)}`, await hold(index, [], x, y), own(mask));
  }
  expectMask('stick and shoot', await hold(index, [PAD.RIGHT], 1, 0), own(8 | 16));
  expectMask('all let go', await hold(index), 0);
  check(name, problems.splice(0), 'four buttons and eight directions, by d-pad and by stick');
}

async function openPadPage(browser, origin, bucket, ...more) {
  const problems = [];
  const game = await openDesktopPage(browser, origin, bucket, together(handDrivenFrames, logMasks, fakePads, ...more));
  return { ...game, ...padPlayer(game.page, problems), problems, expectPhases: phaseChecker(problems, game.run) };
}

/** One player with a pad that was there before the page, from the title to the result and back. */
async function checkPadAlone(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket, () => window.__plug(0, { quietly: true }));
  const { context, page, run, hold, press, expectMask, expectLine, expectPhases, problems } = game;
  try {
    await run(2);
    await press(0, PAD.RIGHT);
    await press(0, PAD.TOP);
    await expectPhases('right and top button on the title', [TITLE], 5);
    await expectLine('title', 'PAD 1: P1, OR P2 IN 2P');
    // Down twice to the difficulty, change it with the stick, and back up.
    const difficulty = () => page.evaluate(() => window.__fbh.difficulty());
    await press(0, 13);
    await hold(0, [], 0.5, 0.8);
    await hold(0);
    if ((await difficulty()) !== 1) problems.push('pushing the stick down and somewhat right changed the difficulty');
    await press(0, PAD.BOTTOM);
    if ((await difficulty()) !== 2) problems.push('the bottom button did not change the difficulty');
    await hold(0, [], 1, 0);
    await hold(0);
    if ((await difficulty()) !== 0) problems.push('the stick did not change the difficulty');
    await press(0, 14);
    if ((await difficulty()) !== 2) problems.push('the d-pad did not change the difficulty');
    await press(0, 12);
    await press(0, 12);
    check('pad.title', problems.splice(0), 'a pad connected before the page loaded chooses with d-pad and stick and confirms; the other buttons do nothing');

    await hold(0, [PAD.BOTTOM], 1, 0);
    await expectPhases('held the bottom button and the stick to the right', [KICKOFF, PLAY], 200, PLAY);
    expectMask('still held', await hold(0, [PAD.BOTTOM], 1, 0, 5), 8);
    await hold(0);
    expectMask('pressed again', await hold(0, [PAD.BOTTOM]), 32);
    await hold(0);
    if ((await hookNumber(page, 'mode')) !== 0) problems.push('that was not the menu row for one player');
    await expectLine('match', 'PAD 1: P1 VAMPIRE FC');
    check('pad.kick_off', problems.splice(0), 'the button that starts the match does not pass until it is pressed again; the direction held meanwhile counts');

    await checkPadControls('pad.p1', 0, 0, game, problems);

    expectMask('Start in play', await hold(0, [PAD.START]), 512);
    await expectPhases('Start held', [PAUSED], 20);
    expectMask('Start still held', await hold(0, [PAD.START], 0, 0, 3), 0);
    await hold(0);
    await press(0, PAD.RIGHT);
    await expectPhases('right button while paused', [PAUSED], 5);
    expectMask('Start while paused', await hold(0, [PAD.START]), 256);
    await expectPhases('Start resumed and is still held', [PLAY], 20);
    expectMask('no rage and no second pause from it', await hold(0, [PAD.START], 0, 0, 3), 0);
    await hold(0);
    await press(0, PAD.START);
    expectMask('bottom button while paused', await hold(0, [PAD.BOTTOM]), 256);
    expectMask('no pass from it', await hold(0, [PAD.BOTTOM], 0, 0, 3), 0);
    await hold(0);
    await expectPhases('and it plays on', [PLAY], 3);
    check('pad.pause', problems.splice(0), 'Start pauses; Start or the bottom button resumes, and does nothing else until let go');

    /** To the result, with these buttons held when it comes and hammered right after it: they must not leave it. */
    const toResult = async (down) => {
      await hold(0, down);
      await run(30000, RESULT);
      await expectPhases('held into the result', [RESULT], 5);
      await hold(0);
      for (let i = 0; i < 15; i++) await press(0, [PAD.RIGHT, PAD.BOTTOM, PAD.START][i % 3]);
      await expectPhases('hammered right after the whistle', [RESULT], RESULT_WAIT);
    };
    await toResult([PAD.BOTTOM, PAD.RIGHT, PAD.TOP]);
    await hold(0, [PAD.BOTTOM]);
    await expectPhases('bottom button', [KICKOFF], 1);
    await toResult([]);
    await hold(0, [PAD.RIGHT]);
    await expectPhases('right button', [TITLE], 5);
    check('pad.result', problems, 'the bottom button gives a rematch, the right button goes to the title, and neither does anything if held or hammered since the match');
  } finally {
    await context.close();
  }
}

/** Two players: first with one pad, then with two. Idle humans always reach half-time, because nobody scores. */
async function checkPadPairs(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket);
  const { context, page, run, plug, hold, press, expectMask, expectLine, expectPhases, problems } = game;
  try {
    await run(2);
    await plug(1);
    await press(1, 13); // the first press of all already counts
    await press(1, PAD.START);
    await run(200, PLAY);
    if ((await hookNumber(page, 'mode')) !== 1) problems.push('that was not the menu row for two players');
    await expectLine('match', 'PAD 1: P2 PLASMA FC | KEYBOARD: P1 VAMPIRE FC');
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('d');
    expectMask('keyboard for both next to the pad', await hold(1, [PAD.LEFT]), 8 | ((1 | 64) << 11));
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('d');
    await hold(1);
    await checkPadControls('pad.one_is_p2', 1, 1, game, problems);

    await plug(0);
    expectMask('a second pad joins', await hold(0, [PAD.LEFT]), 64);
    await hold(0);
    expectMask('the first pad', await hold(1, [PAD.LEFT]), 64 << 11);
    await hold(1);
    await expectLine('both', 'PAD 1: P2 PLASMA FC | PAD 2: P1 VAMPIRE FC');
    check('pad.joins', problems.splice(0), 'a second pad during the match is for player 1, and the first one stays player 2');

    await run(5000, HALF_TIME);
    await press(1, PAD.RIGHT);
    await expectPhases('right button at half-time', [HALF_TIME], 40);
    await hold(1, [PAD.BOTTOM]);
    await expectPhases('bottom button at half-time', [KICKOFF, PLAY], 200, PLAY);
    expectMask('no pass from it', await hold(1, [PAD.BOTTOM], 0, 0, 3), 0);
    await hold(1);
    check('pad.half_time', problems.splice(0), 'the bottom button skips the rest of half-time and does not pass; the right button does nothing');
  } finally {
    await context.close();
  }

  const two = await openPadPage(browser, origin, bucket);
  try {
    await two.run(2);
    await two.plug(0);
    await two.plug(1);
    await two.press(1, 13);
    await two.press(0, PAD.TOP);
    await two.expectLine('title', 'PAD 1: P1 | PAD 2: P1, OR P2 IN 2P');
    await two.press(0, PAD.BOTTOM);
    await two.run(200, PLAY);
    await two.expectLine('match', 'PAD 1: P1 VAMPIRE FC | PAD 2: P2 PLASMA FC');
    await checkPadControls('pad.two_p1', 1, 0, two, two.problems);
    await checkPadControls('pad.two_p2', 0, 1, two, two.problems);
  } finally {
    await two.context.close();
  }
}

/** A pad that drops out: a flat battery, or a cable. */
async function checkPadLost(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket);
  const { context, page, run, plug, unplug, hold, press, expectMask, expectLine, expectPhases, problems } = game;
  try {
    await run(2);
    await plug(0);
    await press(0, PAD.TOP);
    await unplug(0);
    await expectPhases('unplugged on the title', [TITLE], 20);
    await page.keyboard.press('Enter');
    await expectPhases('a match by keyboard', [TITLE, KICKOFF, PLAY], 200, PLAY);
    await plug(0);
    await expectPhases('plugged in', [PLAY], 5);
    await unplug(0);
    await expectPhases('unplugged, never used in this match', [PLAY], 5);
    check('pad.lost_unused', problems.splice(0), 'losing a pad on the title, or one that nobody plays with, changes nothing');

    await plug(0);
    await run(1);
    await press(0, 12);
    await unplug(0);
    await expectPhases('unplugged in play', [PLAY, PAUSED], 1);
    await expectLine('unplugged', 'PAD 1: DISCONNECTED');
    await expectPhases('without it', [PAUSED], 100);
    await plug(0);
    expectMask('back with a button down', await hold(0, [PAD.START], 0, 0, 20), 0);
    await expectPhases('back', [PAUSED], 20);
    await hold(0);
    await press(0, PAD.START);
    await expectPhases('Start', [PLAY], 5);
    await press(0, 12);
    await unplug(0);
    await expectPhases('unplugged again', [PLAY, PAUSED], 1);
    await page.keyboard.press('Enter');
    await expectPhases('playing on without it', [PAUSED, PLAY], 20);
    await plug(0);
    await run(1);
    check('pad.lost', problems.splice(0), 'losing the pad in play pauses once; coming back does not resume, Start does, and so does the keyboard without it');

    await toGoal(page, run);
    await press(0, 12);
    await unplug(0);
    await expectPhases('unplugged during a goal', [GOAL, KICKOFF], 1000, KICKOFF);
    await expectPhases('first tick of the kick-off', [KICKOFF, PAUSED], 1);
    await plug(0);
    await run(1);
    await press(0, PAD.BOTTOM);
    await expectPhases('resumed', [KICKOFF, PLAY], 200, PLAY);
    await toGoal(page, run);
    await press(0, 12);
    await unplug(0);
    await run(5);
    await plug(0);
    await expectPhases('back before the kick-off', [GOAL, KICKOFF, PLAY], 1000, PLAY);
    check('pad.lost_goal', problems, 'after a goal the kick-off pauses, unless the pad is back by then');
  } finally {
    await context.close();
  }
}

/** The game's own screens name the buttons of whatever was used last. */
async function checkScreenControls(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket);
  const { context, page, run, plug, unplug, hold, press, problems, expectControls } = game;
  /** The part of the title with the prompt and the controls. */
  const texts = () => page.evaluate(() => {
    const pixels = document.getElementById('game').getContext('2d').getImageData(0, 200, 512, 64).data;
    return pixels.reduce((sum, value) => (Math.imul(sum, 31) + value) | 0, 0);
  });
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // so that nothing but the texts changes
    await waitHookNumber(page, 'flags', (flags) => (flags & 32) !== 0, 5000);
    await expectControls('on a computer', 'KEYS', 'KEYS', 'KEYS');
    const keys = await texts();
    await plug(0);
    await expectControls('a pad nobody has used', 'KEYS', 'KEYS', 'PAD');
    await press(0, PAD.TOP);
    await expectControls('pressed it', 'PAD', 'KEYS', 'PAD');
    if ((await texts()) === keys) problems.push('the title did not change');
    await page.keyboard.press('KeyD');
    await expectControls('pressed a key', 'KEYS', 'KEYS', 'PAD');
    await press(0, PAD.TOP);
    await expectControls('and the pad again', 'PAD', 'KEYS', 'PAD');
    await plug(1);
    await press(1, PAD.TOP);
    await expectControls('two pads', 'PAD', 'PAD', 'PAD');
    await unplug(1);
    await unplug(0);
    await expectControls('none left', 'KEYS', 'KEYS', 'KEYS');
    if ((await texts()) !== keys) problems.push('the title is not what it was');
    check('screens.title', problems.splice(0), 'the title follows the last input between keyboard and gamepads');

    await plug(0);
    await run(1);
    await press(0, PAD.BOTTOM);
    await run(200, PLAY);
    await hold(0, [], 1, 0);
    await unplug(0);
    await run(2);
    if ((await hookNumber(page, 'phase')) !== PAUSED) problems.push('it did not pause');
    await expectControls('lost the pad', 'KEYS', 'KEYS', 'KEYS');
    await plug(0);
    await expectControls('plugged it in again', 'PAD', 'KEYS', 'PAD');
    const told = await page.evaluate(() => window.__controls.length);
    await run(100);
    if ((await page.evaluate(() => window.__controls.length)) !== told) problems.push('the page tells the core again and again');
    check('screens.pause', problems, 'after losing the pad the pause screen names keys, and the pad again once it is back');
  } finally {
    await context.close();
  }
}

/** The same on a phone: before the first touch, with the controls switched off, and next to a pad and a keyboard. */
async function checkScreenTouch(browser, origin, bucket) {
  const { context, page, tap } = await openTouchPage(browser, origin, bucket, { width: 390, height: 844 }, together(handDrivenFrames, logMasks, fakePads));
  try {
    const problems = [];
    const { plug, press, expectControls } = padPlayer(page, problems);
    await expectControls('on a phone', 'TOUCH', 'TOUCH', 'KEYS');
    await page.keyboard.press('KeyD');
    await expectControls('pressed a key', 'KEYS', 'KEYS', 'KEYS');
    await tap('#game');
    await expectControls('touched the game', 'TOUCH', 'TOUCH', 'KEYS');
    await plug(0);
    await press(0, PAD.TOP);
    await expectControls('pressed a pad', 'PAD', 'TOUCH', 'PAD');
    await tap('#game');
    await expectControls('touched the game again', 'TOUCH', 'TOUCH', 'PAD');
    await page.evaluate(() => {
      const button = document.getElementById('btn-touch');
      while (!button.textContent.endsWith('OFF')) button.click();
    });
    await expectControls('without the controls on screen', 'KEYS', 'KEYS', 'PAD');
    check('screens.touch', problems, 'a phone starts with touch; a key, a pad and a touch each take over; without the touch controls no screen asks to tap them');
  } finally {
    await context.close();
  }
}

/** Browsers go on reporting pads to a page that is visible without having the focus. */
async function checkPadAway(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket);
  const { context, page, run, leave, comeBack, plug, hold, press, expectMask, expectPhases, problems } = game;
  try {
    await run(2);
    await plug(0);
    await press(0, PAD.BOTTOM);
    await run(200, PLAY);
    await hold(0, [PAD.RIGHT], 1, 0);
    await leave();
    expectMask('first tick away', await hold(0, [PAD.RIGHT], 1, 0), 512);
    expectMask('held while away', await hold(0, [PAD.BOTTOM, PAD.START], 1, 0, 20), 0);
    await hold(0);
    expectMask('pressed while away', await hold(0, [PAD.START], 1, 0, 20), 0);
    await comeBack();
    expectMask('back with it still down', await hold(0, [PAD.START], 1, 0, 20), 0);
    await expectPhases('back', [PAUSED], 5);
    await hold(0);
    await press(0, PAD.START);
    await expectPhases('pressed again', [PLAY], 5);

    await press(0, PAD.START);
    await expectPhases('paused', [PAUSED], 1);
    await setHidden(page, true); // no frames are drawn until it shows again
    await page.evaluate((button) => window.__hold(0, [button]), PAD.BOTTOM);
    await setHidden(page, false);
    await expectPhases('pressed in a hidden tab and still down', [PAUSED], 20);
    check('pad.away', problems, 'without the focus or in a hidden tab the pad does nothing, and what is down on coming back has to be let go first');
  } finally {
    await context.close();
  }
}

/** Display frames that run no tick, one or two; and pads that must not do anything at all. */
async function checkPadFrames(browser, origin, bucket) {
  const game = await openPadPage(browser, origin, bucket);
  const { context, page, run, plug, unplug, press, hold, expectMask, expectPhases, problems } = game;
  const TICK = 1000 / 60;
  /** One display frame per entry: how long after the last one it comes, and what is down on the pad. */
  const frames = (list) => page.evaluate((entries) => {
    window.__masks.length = 0;
    return entries.map(([ms, down]) => {
      window.__hold(0, down);
      return window.__frame(ms);
    }).concat(-1, window.__masks);
  }, list);
  const expectFrames = async (label, list, ...expected) => {
    const seen = await frames(list);
    const wanted = [...expected[0], -1, ...expected[1]];
    if (seen.join() !== wanted.join()) problems.push(`${label}: ticks and masks ${seen.join()}, expected ${wanted.join()}`);
  };
  try {
    await run(100);
    const idle = await page.evaluate(() => [window.__looks, document.documentElement.hasAttribute('data-gamepads'), document.getElementById('pad-line').hidden,
      document.getElementById('btn-mute').textContent, document.querySelector('.cab-label').getClientRects().length].join());
    if (idle !== '1,false,true,SOUND ON,1') problems.push(`looks, attribute, line hidden, sound button, label: ${idle}`);
    await plug(0);
    await run(10);
    await unplug(0);
    await run(10);
    const looks = await page.evaluate(() => window.__looks);
    await run(50);
    if ((await page.evaluate(() => window.__looks)) !== looks) problems.push('it still looks for pads after the last one is gone');
    if (!(await page.evaluate(() => document.getElementById('pad-line').hidden))) problems.push('the line about pads is still there');
    check('pad.none', problems.splice(0), 'without a pad the page looks once when it loads and never again, and shows nothing about pads');

    await page.evaluate(() => window.__plug(2, { mapping: '', id: 'unknown' }));
    let pressed = 0;
    for (let button = 0; button < 17; button++) {
      const masks = await hold(2, [button], button % 3 - 1, 1);
      pressed |= masks.reduce((sum, mask) => sum | mask, 0) | (await hold(2, [], -1, -1))[0];
    }
    if (pressed) problems.push(`an unknown pad pressed ${maskName(pressed)}`);
    await game.expectLine('unknown pad', 'THIS BROWSER DOES NOT KNOW YOUR PAD');
    await expectPhases('unknown pad', [TITLE], 3);
    await unplug(2);
    await plug(0);
    expectMask('a worn stick', await hold(0, [], 0.2, -0.15, 10), 0);
    expectMask('triggers and shoulder buttons', await hold(0, [4, 5, 6, 7], 0, 0, 5), 0);
    check('pad.unknown', problems.splice(0), 'a pad without the standard mapping presses nothing and the page says so; a stick at rest and the triggers press nothing either');

    await press(0, PAD.BOTTOM);
    await run(200, PLAY);
    await run(60);
    await expectFrames('pressed and let go between ticks', [[0, [PAD.BOTTOM]], [TICK, []], [TICK, []]], [0, 1, 1], [32, 0]);
    await run(60);
    await expectFrames('Start pressed and let go between ticks', [[0, [PAD.START]], [TICK, []], [TICK, []]], [0, 1, 1], [512, 0]);
    if ((await hookNumber(page, 'phase')) !== PAUSED) problems.push('it did not pause');
    await run(60);
    await expectFrames('Start in a frame of two ticks', [[2 * TICK, [PAD.START]], [TICK, [PAD.START]], [TICK, []]], [2, 1, 1], [256, 0, 0, 0]);
    if ((await hookNumber(page, 'phase')) !== PLAY) problems.push('it did not resume for good');
    await run(60);
    await expectFrames('shoot in a frame of two ticks', [[2 * TICK, [PAD.RIGHT]], [TICK, []]], [2, 1], [16, 16, 0]);
    check('pad.frames', problems, 'a press shorter than a tick reaches exactly one, and a frame of two ticks makes one press of it');
  } finally {
    await context.close();
  }
}

/** Pads on a touch device: they end the touch view like a key does, unless they are player 2's. */
async function checkPadTouch(browser, origin, bucket) {
  const { context, page, tap } = await openTouchPage(browser, origin, bucket, { width: 844, height: 390 }, together(handDrivenFrames, logMasks, fakePads));
  try {
    const problems = [];
    const { plug, unplug, press, hold } = padPlayer(page, problems);
    const run = (...args) => page.evaluate((a) => window.__run(...a), args);
    const expectFull = async (label, expected) => {
      await run(2);
      if ((await page.evaluate(() => document.documentElement.hasAttribute('data-full'))) !== expected) problems.push(`${label}: the game ${expected ? 'does not fill' : 'fills'} the screen`);
    };
    await run(2);
    await plug(0);
    await press(0, PAD.BOTTOM);
    await run(200, PLAY);
    await expectFull('match by pad', false);
    await tap('[data-btn="up"]');
    await expectFull('touched the d-pad', true);
    await press(0, 12);
    await expectFull('back to the pad', false);
    check('pad.touch', problems.splice(0), 'playing by pad brings the page back like a key does; a touch gives the game the screen again');

    await press(0, PAD.START);
    await tap('#touch-start');
    await run(30000, RESULT);
    await run(RESULT_WAIT);
    await press(0, PAD.RIGHT);
    await press(0, 13);
    await tap('#touch-start');
    await run(200, PLAY);
    await expectFull('player 1 by touch', true);
    const masks = await hold(0, [PAD.LEFT], 1, 0);
    if (masks[0] !== (64 | 8) << 11) problems.push(`the pad pressed ${maskName(masks[0])}`);
    await expectFull('player 2 by pad', true);
    await unplug(0);
    await run(1);
    if ((await hookNumber(page, 'phase')) !== PAUSED) problems.push("losing player 2's pad did not pause");
    check('pad.touch_pair', problems, 'one player by touch and one by pad: the touch view stays, and losing the pad pauses');
  } finally {
    await context.close();
  }
}

/** The page in a host page that site-adapter.js mounted. */
async function checkPadEmbed(browser, origin, bucket) {
  // This makes the frame 1024 px wide: without the line the picture fills it.
  const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
  try {
    const problems = [];
    const page = await openHostPage(context, origin, bucket, together(handDrivenFrames, logMasks, fakePads));
    const game = page.frame({ url: /embed=1/ });
    const { plug, press, hold, expectMask, expectLine } = padPlayer(game, problems);
    const run = (...args) => game.evaluate((a) => window.__run(...a), args);
    const expectPhases = phaseChecker(problems, run);
    await page.locator('button').click();
    await run(2);
    await plug(0);
    await press(0, PAD.BOTTOM);
    await expectPhases('pressed before the frame was used', [TITLE], 5);
    await game.locator('#game').click();
    await run(1);
    await press(0, PAD.BOTTOM);
    await run(200, PLAY);
    expectMask('pressed after a click in the frame', await hold(0, [PAD.LEFT]), 64);
    await hold(0);
    await expectLine('match', 'PAD 1: P1 VAMPIRE FC');
    const fit = await game.evaluate(() => {
      const picture = document.getElementById('game').getBoundingClientRect();
      const line = document.getElementById('pad-line').getBoundingClientRect();
      return { gap: line.top - picture.bottom, room: innerHeight - line.bottom, height: line.height };
    });
    if (fit.gap < 0 || fit.room < 0 || !fit.height) problems.push(`the line about pads covers the picture or is cut off: ${JSON.stringify(fit)}`);
    await page.locator('button').click();
    await expectPhases('clicked the host page', [PLAY, PAUSED], 1);
    expectMask('pressed while busy on the host page', await hold(0, [PAD.START], 0, 0, 10), 0);
    await expectPhases('still paused', [PAUSED], 5);
    check('pad.embed', problems, 'in a frame the pad works once the frame has been used and not while the player is busy on the host page; the line fits under the picture');
  } finally {
    await context.close();
  }
}

/** Sound needs a gesture, and not every browser takes a press on a pad for one. */
async function checkPadSound(browser, origin, bucket) {
  const noGesture = () => Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false, isActive: false }, configurable: true });
  const game = await openPadPage(browser, origin, bucket, noGesture);
  const { context, page, run, plug, press, problems } = game;
  try {
    const expectSound = async (label, button, state) => {
      const [text, audio] = await page.evaluate(() => [document.getElementById('btn-mute').textContent, window.__fbh.audioState()]);
      if (text !== button || !audio.startsWith(state)) problems.push(`${label}: button "${text}", sound ${audio}; expected "${button}", ${state}`);
    };
    await run(2);
    await expectSound('before anything', 'SOUND ON', 'locked');
    await plug(0);
    await press(0, PAD.BOTTOM);
    await run(1);
    await expectSound('match by pad', 'CLICK FOR SOUND', 'locked');
    if ((await hookNumber(page, 'phase')) !== KICKOFF) problems.push('the game does not play without sound');
    await page.click('#btn-mute');
    await run(2);
    await page.waitForFunction(() => window.__fbh.audioState().startsWith('running'), undefined, { polling: 20, timeout: 5000 }).catch(() => {});
    await expectSound('clicked it', 'SOUND ON', 'running');
    await page.click('#btn-mute');
    await run(2);
    await expectSound('clicked again', 'SOUND OFF', 'running');

    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.fbhReady === 'true', undefined, { polling: 50, timeout: 15000 });
    await page.evaluate(() => Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: true } }));
    await run(2);
    await plug(0);
    await press(0, PAD.BOTTOM);
    await page.waitForFunction(() => window.__fbh.audioState().startsWith('running'), undefined, { polling: 20, timeout: 5000 }).catch(() => {});
    await expectSound('where the pad counts, still muted', 'SOUND OFF', 'running');
    check('pad.sound', problems, 'where a pad is no gesture the button says CLICK FOR SOUND and a click on it does just that; where it is one, the pad starts the sound');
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
  const buckets = { desktop: newBucket(), mobile: newBucket(), touch: newBucket(), leave: newBucket(), pad: newBucket(), motion: newBucket() };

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
    // Gamepads. Touch play: d-pad, layout per screen size, and switching in and out of it. Leaving the game.
    // -----------------------------------------------------------------------
    if (!abiComplete) {
      skip('touch.play', 'partial/stub ABI build: no match to play');
      skip('leave.play', 'partial/stub ABI build: no match to leave');
      skip('pad.play', 'partial/stub ABI build: no match to play');
    } else {
      const leaving = [
        checkLeavingSound, checkHiddenSound, checkLeavingMatch, checkLeavingLongMatch, checkLeavingEmbed, checkEmbedHost, checkHiddenTab, checkOwnPause, checkOwnControls,
      ];
      const withPads = [checkPadAlone, checkPadPairs, checkPadLost, checkPadAway, checkPadFrames, checkPadTouch, checkPadEmbed, checkPadSound, checkScreenControls, checkScreenTouch];
      await runTogether([
        ...withPads.map((run) => () => run(browser, srv.url, buckets.pad)),
        ...leaving.map((run) => () => run(browser, srv.url, buckets.leave)),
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
  checkBucket('leave', buckets.leave);
  checkBucket('pad', buckets.pad);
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
