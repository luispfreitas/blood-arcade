#!/usr/bin/env node
// Plays the page in headless Chromium: by keys, thumbs and gamepad, alone and inside an arcade page.
// Usage: node scripts/browser-test.mjs [part of a test's name]   (needs Playwright; CHROMIUM_PATH overrides /usr/bin/chromium)
// Env: SHOTS=<folder> saves pictures of the title and of the days by thumb there; TIMES=1 says how long each test took.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { load, BTN } from './core.mjs';
import { playDay } from './player.mjs';

const WEB = process.env.WEB_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

/* What the arcade site does with a cartridge, in short. */
const HOST = `<!DOCTYPE html><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;height:100dvh;display:flex;flex-direction:column}#bar{height:44px}#stage{flex:1;display:flex}</style>
<div id="bar"><button id="other">Other</button></div><div id="stage"></div>
<script>window.Arcade = { carts: {} };</script><script src="/site-adapter.js"></script>
<script>
  window.ejected = 0;
  let cleanup = Arcade.carts['bloody-noon'].mount(document.getElementById('stage'));
  window.eject = () => { cleanup?.(); cleanup = null; };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { ejected++; eject(); } });
</script>`;

const results = [];
function check(name, isOk, note = '') {
  results.push(isOk);
  console.log(`${isOk ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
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
  const body = name === '/host.html' ? HOST : fs.existsSync(path.join(WEB, name)) && fs.readFileSync(path.join(WEB, name));
  response.writeHead(body ? 200 : 404, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream' }).end(body || '');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/* Listens to what goes to the speakers. Runs in the page before the game. */
function listen() {
  const connect = AudioNode.prototype.connect;
  let ear = null;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      ear = this.context.createAnalyser();
      connect.call(this, ear);
    }
    return connect.call(this, to, ...rest);
  };
  window.loudness = () => {
    if (!ear) return 0;
    const wave = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(wave);
    return Math.max(...wave.map(Math.abs));
  };
}

const problems = [];
/* The tests play town 1, where the vampire starts with free ground on both sides. */
const shoot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });

/** A new browser window on the game. `game` is the frame it runs in. */
async function open(browser, { width = 1024, height = 576, touch = false, dpr = 1, at = '/', scripts = [], ...options } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr, ...options });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e.stack)));
  page.on('request', (r) => !r.url().startsWith(origin) && !r.url().startsWith('data:') && problems.push(`outside: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  for (const script of scripts) await page.addInitScript(script);
  await page.goto(origin + at);
  if (at === '/host.html') await page.waitForFunction(() => frames[0]?.__noon && document.activeElement?.tagName === 'IFRAME');
  const game = at === '/host.html' ? page.frames()[1] : page;
  await game.waitForFunction(() => window.__noon);
  return { context, page, game };
}

const noon = (game, what) => game.evaluate((key) => { const n = window.__noon; return key ? n.get(n.GET[key]) : n.state(); }, what);
const words = (game) => game.evaluate(() => document.getElementById('panel').innerText);
const reaches = (game, state, timeout = 5000) => game.waitForFunction((s) => window.__noon.state() === s, state, { timeout }).then(() => true, () => false);
const isHeard = (game) => game.waitForFunction(() => loudness() > 0.01, null, { timeout: 6000, polling: 50 }).then(() => true, () => false);
/** The loudest moment of half a second, once a fade has had its time. */
const loudest = async (game) => {
  await game.waitForTimeout(200);
  return game.evaluate(async () => {
    let most = 0;
    for (const end = performance.now() + 500; performance.now() < end; await new Promise((go) => setTimeout(go, 20))) most = Math.max(most, loudness());
    return most;
  });
};

/** Whether it gets silent soon: a last note may still ring. */
const fallsSilent = async (game) => {
  for (let i = 0; i < 5; i++) if ((await loudest(game)) === 0) return true;
  return false;
};

/** Fingers on the glass. `move` takes every finger that is down, by name, and presses, moves and lifts as needed. */
async function fingers(context, page) {
  const cdp = await context.newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  let down = {};
  const ids = { left: 1, right: 2 };
  const move = async (next) => {
    const points = (of) => Object.entries(of).map(([name, [x, y]]) => ({ id: ids[name], x, y }));
    const lifted = Object.fromEntries(Object.entries(down).filter(([name]) => !next[name]));
    if (Object.keys(lifted).length) await send('touchEnd', points(lifted));
    if (Object.keys(next).some((name) => !down[name])) await send('touchStart', points(next));
    else if (Object.entries(next).some(([name, at]) => at.join() !== down[name].join())) await send('touchMove', points(next));
    down = next;
  };
  const middle = async (locator) => {
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const tap = async (locator) => {
    await move({ left: await middle(locator) });
    await page.waitForTimeout(40);
    await move({});
  };
  return { move, middle, tap };
}

// ---------------------------------------------------------------------------
// Tests: each opens its own window, and they run side by side
// ---------------------------------------------------------------------------

const tests = {
  async keys(browser) {
    const { page, game, context } = await open(browser, { scripts: [listen] });
    await page.waitForTimeout(3000 * !!process.env.SHOTS);
    await shoot(page, 'title');
    check('the page waits on the title', (await noon(game)) === 'title' && (await noon(game, 'SCORE')) === 0);
    check('the title names the keys', /Arrows or WASD.*Space.*Start \(Enter\)/s.test(await words(game)));
    await page.keyboard.press('Enter');
    check('Enter starts the day', (await noon(game)) === 'play' && await page.locator('#panel').isHidden());
    check('and the day can be heard', await isHeard(game));

    await game.evaluate(() => window.__noon.play(1));
    const from = [await noon(game, 'X'), await noon(game, 'Y')];
    for (const key of ['ArrowRight', 'KeyW']) {
      await page.keyboard.down(key);
      await page.waitForTimeout(300);
      await page.keyboard.up(key);
    }
    const to = [await noon(game, 'X'), await noon(game, 'Y')];
    check('arrows and WASD move the vampire', to[0] !== from[0] && to[1] !== from[1], `${from} to ${to}`);

    const clock = () => page.evaluate(() => [window.__noon.get(1), performance.now()]);
    const start = await clock();
    await page.waitForTimeout(2000);
    const end = await clock();
    const rate = ((end[0] - start[0]) / (end[1] - start[1])) * 1000;
    check('the day runs at 60 ticks a second', rate > 56 && rate < 64, rate.toFixed(1));

    await page.keyboard.press('KeyM');
    check('M turns the sound off', (await loudest(game)) === 0 && await page.evaluate(() => localStorage.lf_arcade_bloody_noon_muted) === '1');
    await page.keyboard.press('KeyM');

    await page.keyboard.press('KeyP');
    const stopped = await noon(game, 'TICK');
    check('P pauses, and the music stops', (await noon(game)) === 'paused' && await fallsSilent(game) && (await noon(game, 'TICK')) === stopped);
    await page.keyboard.press('Escape');
    check('Escape goes on where there is no arcade', (await noon(game)) === 'play');
    await page.keyboard.press('Escape');
    check('and pauses', (await noon(game)) === 'paused');
    await page.locator('#go').click();
    check('a click goes on', (await noon(game)) === 'play');

    // After a leap the vampire rests, or drinks if somebody was in the way.
    const leaps = () => game.waitForFunction(() => window.__noon.get(10) > 0 || window.__noon.get(11) > 0, null, { timeout: 600 }).then(() => true, () => false);
    await game.evaluate(() => window.__noon.play(1));
    await page.waitForTimeout(50);
    await page.keyboard.press('KeyP');
    await page.keyboard.down('Space');
    const isCalm = !(await leaps()) && (await noon(game)) === 'play';
    await page.keyboard.up('Space');
    await page.waitForTimeout(50);
    await page.keyboard.press('Space');
    check('the Space that goes on is no leap, and the next one is', isCalm && await leaps());
    await context.close();
  },

  async result(browser) {
    const { page, game, context } = await open(browser);
    const best = () => page.evaluate(() => localStorage.lf_arcade_bloody_noon_best);
    await game.evaluate(() => window.__noon.play(1));
    // The player hits Space over and over until long after the end.
    while ((await noon(game)) === 'play') {
      await page.keyboard.press('Space');
      await page.waitForTimeout(50);
    }
    for (let i = 0; i < 6; i++) await page.keyboard.press('Space');
    check('hitting Space at the end does not skip the result', (await noon(game)) === 'over');
    const text = await words(game);
    check('it says how the day ended', /ASH.*(sun got you|starved) at \d\d:\d\d.*\d points.*New town \(Enter\).*Same town again \(R\)/s.test(text), text.replace(/\n+/g, ' / '));
    const score = await noon(game, 'SCORE');
    check('and keeps the best', (score ? String(score) : undefined) === (await best()), `${score} points`);
    await page.waitForTimeout(800);
    await page.keyboard.press('KeyR');
    check('R starts the same town again', (await noon(game)) === 'play' && (await noon(game, 'TICK')) < 30);
    await context.close();
  },

  /* The sixteen seconds to a first bite, as a new player sees them. */
  async hints(browser) {
    const { page, game, context } = await open(browser);
    const hint = () => page.evaluate(() => { const at = document.getElementById('hint'); return at.hidden ? '' : at.innerText; });
    await page.evaluate(() => window.__noon.play(1));
    await page.waitForTimeout(200);
    check('a new player is told how to move', /Arrows or WASD.*shade/.test(await hint()), await hint());
    const says = (what) => page.waitForFunction((w) => document.getElementById('hint').innerText.includes(w), what, { timeout: 8000 }).then(() => true, () => false);
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyD');
    check('then how to bite, as soon as they moved', await says('Space'), await hint());
    await page.reload();
    await page.waitForFunction(() => window.__noon);
    check('and never again what they know', await page.evaluate(() => __noon.learned.has('move') && !__noon.learned.has('bite')));
    await context.close();
  },

  async leaving(browser) {
    const { page, game, context } = await open(browser, { scripts: [listen] });
    await page.keyboard.press('Enter');
    await isHeard(game);
    await page.keyboard.down('ArrowLeft');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    check('leaving the window pauses and is silent', (await noon(game)) === 'paused' && (await loudest(game)) === 0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.keyboard.press('Enter');
    const x = await noon(game, 'X');
    await page.waitForTimeout(250);
    check('coming back goes on with nothing held', (await noon(game)) === 'play' && (await noon(game, 'X')) === x && await isHeard(game));
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    check('hiding the tab pauses too', (await noon(game)) === 'paused' && (await loudest(game)) === 0);
    await context.close();
  },

  async 'reduced motion'(browser) {
    const { page, context } = await open(browser, { reducedMotion: 'reduce' });
    const look = () => page.evaluate(() => document.getElementById('game').toDataURL());
    await page.waitForTimeout(200);
    const still = await look();
    await page.waitForTimeout(400);
    check('with reduced motion the title stands still', (await look()) === still);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForTimeout(400);
    check('without it the day passes, and the setting is followed at once', (await look()) !== still);
    await context.close();
  },

  async gamepad(browser) {
    const fakePads = () => { window.pads = []; navigator.getGamepads = () => window.pads; };
    const { page, game, context } = await open(browser, { scripts: [fakePads] });
    const press = (pressed, axes = [0, 0], mapping = 'standard') => page.evaluate(([p, a, m]) => {
      window.pads = [{ id: 'fake', index: 0, connected: true, mapping: m, axes: a, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: p.includes(i) })) }];
      dispatchEvent(new Event('gamepadconnected'));
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
    }, [pressed, axes, mapping]);
    const push = async (button) => { await press([button]); await press([]); };
    await push(3);
    await push(0);
    check('the bottom button starts the day', (await noon(game)) === 'play');
    const x = await noon(game, 'X');
    await press([], [-1, 0]);
    await page.waitForTimeout(300);
    const left = await noon(game, 'X');
    await press([], [1, 0]);
    await page.waitForTimeout(600);
    check('the stick moves the vampire', left !== x || (await noon(game, 'X')) !== left);
    await push(9);
    check('Start pauses, and the screen names the buttons', (await noon(game)) === 'paused' && /Left stick or d-pad.*Bottom button.*\(bottom button\).*\(left button\)/s.test(await words(game)));
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await push(0);
    check('a pad does not play while the player is away', (await noon(game)) === 'paused');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await press([]);
    await push(0);
    check('and does again afterwards', (await noon(game)) === 'play');
    await page.evaluate(() => { window.pads = [null]; });
    check('a pad that goes away pauses', await reaches(game, 'paused') && /WASD/.test(await words(game)));
    await page.keyboard.press('Enter');
    await press([1], [0, 0], '');
    check('an unknown pad is told so', /DOES NOT KNOW/.test(await page.locator('#flash').innerText()));
    await context.close();
  },

  async 'phone layouts'(browser) {
    const sizes = [
      [390, 844], [360, 640], [320, 568], [412, 700], [768, 1024], // upright: phones, one inside an arcade page, a tablet
      [844, 390], [667, 375], [568, 320], [844, 300], [667, 250], [1024, 768], // on the side, and lower inside an arcade page
    ];
    const wrong = [];
    await Promise.all([0, 1, 2].map(async (lane) => {
      for (const [width, height] of sizes.filter((_, i) => i % 3 === lane)) {
        const { page, context } = await open(browser, { width, height, touch: true, dpr: 2 });
        const panelFits = () => page.evaluate(() => {
          const panel = document.getElementById('panel');
          const out = [...panel.querySelectorAll('h1, p, li, button')].filter((each) => {
            const box = each.getBoundingClientRect();
            return box.width && (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight);
          });
          const low = [...panel.querySelectorAll('button')].filter((each) => each.offsetHeight && each.offsetHeight < 40);
          return !out.length && !low.length && panel.scrollHeight <= panel.clientHeight;
        });
        if (!(await panelFits())) wrong.push(`${width}x${height}: the title does not fit`);
        await page.evaluate(() => window.__noon.play(1));
        await page.waitForTimeout(150);
        const play = await page.evaluate(() => {
          const box = (id) => document.getElementById(id).getBoundingClientRect();
          const picture = box('picture');
          const covers = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
          const parts = ['steer', 'leap', 'ring', 'disc', 'touch-sound', 'touch-pause'];
          const wrong = [];
          for (const id of parts) {
            const at = box(id);
            if (Math.min(at.width, at.height) < 44) wrong.push(`${id} is small`);
            if (covers(at, picture)) wrong.push(`${id} covers the picture`);
            if (at.left < 0 || at.top < 0 || at.right > innerWidth + 0.5 || at.bottom > innerHeight + 0.5) wrong.push(`${id} is off the screen`);
          }
          for (const [a, b] of [['ring', 'disc'], ['ring', 'touch-sound'], ['disc', 'touch-pause'], ['score', 'hour'], ['hint', 'touch-pause'], ['hint', 'hour'], ['hint', 'disc']]) {
            if (covers(box(a), box(b))) wrong.push(`${a} covers ${b}`);
          }
          if (parseFloat(getComputedStyle(document.getElementById('hud')).fontSize) < 10) wrong.push('small figures');
          return wrong;
        });
        for (const each of play) wrong.push(`${width}x${height}: ${each}`);
        await page.locator('#touch-pause').tap();
        if (!(await reaches(page, 'paused')) || !(await panelFits())) wrong.push(`${width}x${height}: the pause does not fit`);
        await context.close();
      }
    }));
    check(`on ${sizes.length} screens everything fits, is large enough and leaves the picture free`, !wrong.length, wrong.join(' | '));
  },

  async touch(browser) {
    const { page, game, context } = await open(browser, { width: 844, height: 390, touch: true, dpr: 2, scripts: [listen] });
    const hand = await fingers(context, page);
    check('on a touch screen the title names the thumbs', /Left thumb.*LEAP/s.test(await words(game)) && !/Enter|WASD|\(M\)/.test(await words(game)));
    await hand.tap(page.locator('#go'));
    check('a tap starts the day, with sound', (await noon(game)) === 'play' && await isHeard(game));
    await game.evaluate(() => window.__noon.play(1));
    const [x, y] = await hand.middle(page.locator('#steer'));
    const from = await noon(game, 'X');
    await hand.move({ left: [x, y] });
    await hand.move({ left: [x - 90, y] }); // much further than the stick's reach
    await page.waitForTimeout(400);
    const left = await noon(game, 'X');
    await hand.move({ left: [x - 20, y] }); // the stick came along, so this is already the other way
    await page.waitForTimeout(200);
    const right = await noon(game, 'X');
    check('the stick starts under the thumb and follows it', left < from && right > left, `${from}, ${left}, ${right}`);
    const leap = await hand.middle(page.locator('#leap'));
    await hand.move({ left: [x - 130, y], right: leap });
    await page.waitForTimeout(100);
    check('the other thumb leaps meanwhile', await page.locator('#leap.is-held').count() === 1 && (await noon(game, 'X')) < right);
    await hand.move({});
    await page.waitForTimeout(300); // the leap ends
    const rest = await noon(game, 'X');
    await page.waitForTimeout(200);
    check('lifting both stops the vampire', (await noon(game, 'X')) === rest && await page.locator('.is-held').count() === 0);
    await game.evaluate(() => window.__noon.play(1)); // in the shade again
    await hand.tap(page.locator('#touch-sound'));
    check('the sound button works in play', (await noon(game)) === 'play' && (await loudest(game)) === 0);
    await hand.tap(page.locator('#touch-pause'));
    check('and so does the pause button', (await noon(game)) === 'paused');
    await page.keyboard.press('Enter');
    check('a key takes over from the thumbs', (await noon(game)) === 'play' && await page.locator('#touch').isHidden());
    await context.close();
  },

  /* The page is set out for keys until the first touch. */
  async 'laptop with a touch screen'(browser) {
    const { page, game, context } = await open(browser, { width: 1024, height: 640, touch: true, isMobile: false });
    const hand = await fingers(context, page);
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(100);
    const isForKeys = /Enter/.test(await words(game));
    const box = await page.locator('#go').boundingBox();
    await hand.move({ left: [box.x + 3, box.y + box.height / 2] }); // its very edge
    await page.waitForTimeout(50);
    await hand.move({});
    check('the first tap hits its button', isForKeys && await reaches(game, 'play') && await page.locator('#disc').isVisible());
    await context.close();
  },

  async 'a day by thumb, upright'(browser) { await playDayByThumb(browser, 390, 844); },
  async 'a day by thumb, on the side'(browser) { await playDayByThumb(browser, 844, 390); },

  async arcade(browser) {
    const countListeners = () => {
      window.listeners = 0;
      for (const [name, by] of [['addEventListener', 1], ['removeEventListener', -1]]) {
        const real = window[name];
        window[name] = function (type, ...rest) {
          if (type === 'message') window.listeners += by;
          return real.call(this, type, ...rest);
        };
      }
    };
    const { page, game, context } = await open(browser, { width: 1280, height: 800, at: '/host.html', scripts: [listen, countListeners] });
    const listened = await page.evaluate(() => listeners);
    const [frame, stage] = [await page.locator('iframe').boundingBox(), await page.locator('#stage').boundingBox()];
    check('with a mouse the game is the largest 16:9 in the stage', Math.abs(frame.width / frame.height - 16 / 9) < 0.01 && Math.abs(frame.width - stage.width) < 1);
    check('the title names the way back', /Esc: back to the cartridges/.test(await words(game)));
    await page.keyboard.press('Enter');
    check('keys work without a click first', (await noon(game)) === 'play' && await isHeard(game));

    await page.evaluate(() => localStorage.setItem('lf_arcade_mute', '1'));
    check("the arcade's sound button silences the game", (await loudest(game)) === 0 && (await noon(game)) === 'play');
    const told = page.evaluate(() => new Promise((done) => {
      addEventListener('storage', (e) => done([e.key, e.newValue].join()));
      setTimeout(done, 3000, 'nothing');
    }));
    await page.waitForTimeout(100);
    await page.keyboard.press('KeyM');
    check('M in the game changes the setting of the arcade', (await told) === 'lf_arcade_mute,0' && await isHeard(game));

    await page.locator('#other').click();
    check('the arcade taking the focus pauses the game', await reaches(game, 'paused') && (await loudest(game)) === 0);
    await page.evaluate(() => document.querySelector('iframe').focus());
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    check('Escape in play only pauses', (await noon(game)) === 'paused' && (await page.evaluate(() => ejected)) === 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check('Escape again goes back, and nothing of the game is left', page.frames().length === 1 && (await page.locator('#stage *').count()) === 0);
    check('nor listens any more', listened === 1 && (await page.evaluate(() => listeners)) === 0);
    await context.close();
  },

  async 'arcade by gamepad'(browser) {
    const fakePad = () => {
      window.pressed = [];
      navigator.getGamepads = () => [{ id: 'fake', index: 0, connected: true, mapping: 'standard', axes: [0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.pressed.includes(i) })) }];
    };
    const { page, game, context } = await open(browser, { at: '/host.html', scripts: [fakePad] });
    const push = async (button) => {
      for (const now of [[button], []]) {
        await game.evaluate((all) => { window.pressed = all; }, now);
        await page.waitForTimeout(80);
      }
    };
    await push(0);
    const isStarted = (await noon(game)) === 'play';
    await push(9);
    check('a gamepad works in the frame without a click first', isStarted && (await noon(game)) === 'paused');
    await page.locator('#other').click();
    await push(0);
    check('and not while the player is busy elsewhere on the arcade page', (await noon(game)) === 'paused');
    await context.close();
  },

  async 'arcade by touch'(browser) {
    // iOS does not give a frame the focus for a touch, so here the frame never learns that it has it.
    const refuseFocus = () => {
      Document.prototype.hasFocus = () => false;
      for (const type of ['focus', 'blur']) addEventListener(type, (event) => event.stopImmediatePropagation(), true);
    };
    const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.addInitScript(listen);
    await page.addInitScript(refuseFocus);
    await page.goto(`${origin}/host.html`);
    await page.waitForFunction(() => frames[0]?.__noon);
    const game = page.frames()[1];
    const [frame, stage] = [await page.locator('iframe').boundingBox(), await page.locator('#stage').boundingBox()];
    check('on a touch screen the game gets the whole stage', JSON.stringify(frame) === JSON.stringify(stage), `${frame.width}x${frame.height}`);
    const hand = await fingers(context, page);
    await hand.tap(game.locator('#go'));
    check('a tap starts the day in the frame', (await noon(game)) === 'play' && await isHeard(game));
    const [x, y] = await hand.middle(game.locator('#steer'));
    await game.evaluate(() => window.__noon.play(1));
    const from = await noon(game, 'X');
    await hand.move({ left: [x, y] });
    await hand.move({ left: [x + 36, y] });
    await page.waitForTimeout(300);
    check('and the thumb steers there', (await noon(game, 'X')) > from);
    await hand.move({});
    const tick = await noon(game, 'TICK');
    await page.waitForTimeout(300);
    check('without the focus the day goes on', (await noon(game)) === 'play' && (await noon(game, 'TICK')) > tick + 10);
    await context.close();
  },
};

/* The careful made-up player plays a day in the bare core until one ends at sunset. Then two fingers play the same day
 * on the page, tick by tick. The same points at the end show that every push arrived as meant, for a whole day. */
let written = null;
function writtenDay() {
  for (let seed = 1; !written; seed++) {
    const core = load();
    const step = core.step;
    const buttons = [];
    // The page casts the first shadows itself, and takes no leap on the first tick: that press may have started the day.
    core.step = (now) => {
      buttons.push(buttons.length < 2 ? 0 : now);
      return step(buttons.at(-1));
    };
    const day = playDay(core, seed, 'careful');
    if (day.isAlive) written = { seed, score: day.score, bites: day.bites, buttons: buttons.slice(1) };
  }
  return written;
}

async function playDayByThumb(browser, width, height) {
  const day = writtenDay();
  // The test runs the page's frames, 60 of them to a second of its time. The browser hands over moves of a finger once
  // per real frame, so each push waits for one.
  const byHand = () => {
    const realFrame = window.requestAnimationFrame.bind(window);
    window.oneRealFrame = () => new Promise(realFrame);
    let next = null;
    let now = 1000;
    window.requestAnimationFrame = (run) => { next = run; return 1; };
    window.runTicks = (ticks) => {
      for (const until = window.__noon.get(1) + ticks; window.__noon.get(1) < until && window.__noon.get(0) === 0;) next(now += 1000 / 60);
    };
    window.runFrames = (frames) => { while (frames--) next(now += 1000 / 60); };
  };
  const { page, game, context } = await open(browser, { width, height, touch: true, dpr: 2, scripts: [byHand] });
  const hand = await fingers(context, page);
  await page.evaluate((seed) => window.__noon.play(seed), day.seed);
  const [x, y] = await hand.middle(page.locator('#steer'));
  const leap = await hand.middle(page.locator('#leap'));
  const place = await page.evaluate(() => document.documentElement.dataset.place);
  await hand.move({ left: [x, y] });
  const shootAt = [900, 2600, 3600, 6000];
  let pushes = 0;
  for (let i = 0; i < day.buttons.length;) {
    const now = day.buttons[i];
    let ticks = 1;
    while (day.buttons[i + ticks] === now) ticks++;
    const [dx, dy] = [(now & BTN.RIGHT ? 1 : 0) - (now & BTN.LEFT ? 1 : 0), (now & BTN.DOWN ? 1 : 0) - (now & BTN.UP ? 1 : 0)];
    const far = 34 / (Math.hypot(dx, dy) || 1);
    await hand.move({ left: [x + dx * far, y + dy * far], ...(now & BTN.LUNGE ? { right: leap } : {}) });
    await page.evaluate((n) => window.oneRealFrame().then(() => window.runTicks(n)), ticks);
    i += ticks;
    pushes++;
    if (i > shootAt[0]) {
      await page.evaluate(() => window.oneRealFrame());
      await shoot(page, `${place}-${shootAt.shift()}`);
    }
  }
  await hand.move({});
  const [score, bites, phase] = [await noon(game, 'SCORE'), await noon(game, 'BITES'), await noon(game, 'PHASE')];
  check(`thumbs play a whole day until sunset (${place} the picture)`, score === day.score && bites === day.bites && phase === 2,
    `town ${day.seed}: ${score} points of ${day.score}, ${pushes} pushes`);
  await page.evaluate(() => window.runFrames(70));
  await shoot(page, `${place}-result`);
  const text = await words(game);
  check('and the result says so', /SUNSET!.*Your best day yet!/s.test(text) && text.includes(day.score.toLocaleString('en-US'))
    && await page.evaluate(() => localStorage.lf_arcade_bloody_noon_best) === String(day.score));
  await context.close();
}

// ---------------------------------------------------------------------------

const wanted = Object.entries(tests).filter(([name]) => name.includes(process.argv[2] ?? ''));
const browser = await loadPlaywright().chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--autoplay-policy=document-user-activation-required'], // as in a real window
});
const LIMIT = 60_000; // for each test
const queue = [...wanted];
await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, run] = next;
    const start = performance.now();
    const limit = new Promise((_, fail) => setTimeout(fail, LIMIT, new Error('took too long')).unref());
    await Promise.race([run(browser), limit]).catch((error) => check(`${name} runs to its end`, false, error.stack));
    if (process.env.TIMES) console.log(`INFO  ${name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
  }
}));
check('no errors and nothing from outside', problems.length === 0, problems.join(' | '));
await browser.close();
server.close();
process.exit(results.every(Boolean) ? 0 : 1);
