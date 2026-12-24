/* Football: Bloody Hell! — optional registration shim for the LF Arcade cartridge registry.
 *
 * The site's conventions, from its shared.js, app.js and games/snake.js:
 *   - shared.js creates window.Arcade = { carts: {}, sfx(), best(key), setBest(key, n), ... }.
 *   - each cartridge registers window.Arcade.carts[id] = { id, label, meta, tagline, color,
 *     bestKey, help, icon (inline SVG string), mount(stage) -> optional cleanup function }.
 *   - app.js renders the picker from those fields (bestKey is read through Arcade.best()), then
 *     on "#play/<id>" calls cart.mount(gameStage) and invokes the returned cleanup on eject.
 *
 * This file is a harmless no-op when window.Arcade is absent (standalone web/index.html), makes
 * no network requests by itself, and works as both a classic script and an ES module (it has no
 * import/export statements). Load it after shared.js in the host page, e.g.:
 *   <script src=".../web/site-adapter.js"></script>
 *
 * mount(stage) mounts the standalone shell in embed mode (./index.html?embed=1) in an iframe pointing at this
 * same static folder, and returns a cleanup that removes it. With a mouse the iframe is the largest 16:9 that fits
 * the stage; on a touch screen it is the whole stage, because the game puts its controls beside or below the picture.
 *
 * The two sides share the sound setting through localStorage ('lf_arcade_mute'): each hears the other's change as a
 * "storage" event. When the player presses Escape on the title or the pause screen, the game sends 'arcade:eject',
 * which becomes an Escape on the host page, where it means "back to the cartridges".
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : null;
  if (!root) return;

  var CART_ID = 'football-bloody-hell';
  var LABEL = 'Football: Bloody Hell!';
  var TAGLINE = 'The beautiful game needs a transfusion.';
  var WASM_FILE = './football-bloody-hell.wasm';
  var ENTRY_FILE = './index.html';
  var STORE_PREFIX = 'lf_arcade_football_bloody_hell_';

  // document.currentScript is set for a classic <script src>; if this file is imported as a
  // module we fall back to resolving against the current page (same folder in practice).
  var scriptSrc = null;
  try {
    scriptSrc = document.currentScript && document.currentScript.src ? document.currentScript.src : null;
  } catch (err) { scriptSrc = null; }

  function resolve(rel) {
    try {
      return scriptSrc ? new URL(rel, scriptSrc).href : new URL(rel, root.location.href).href;
    } catch (err) {
      return rel;
    }
  }

  var TOUCH = '(pointer: coarse), (hover: none)';
  var STYLE =
    '.fbh-holder{flex:1 1 auto;align-self:stretch;min-height:200px;container-type:size;display:grid;place-items:center}' +
    '.fbh-holder iframe{display:block;width:min(100cqw,100cqh*16/9);aspect-ratio:16/9;border:0;border-radius:10px;' +
      'background:#050206;box-shadow:0 0 0 1px rgba(255,214,196,.18),0 30px 80px -34px rgba(224,36,71,.55)}' +
    '@media ' + TOUCH + '{.fbh-holder iframe{width:100%;height:100%;aspect-ratio:auto;border-radius:0;box-shadow:none}}';

  function onTouchScreen() {
    try { return root.matchMedia(TOUCH).matches; } catch (err) { return false; }
  }

  /* An 8x8 pixel heart, the ball, in the style of the host's inline SVG cart icons. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="1" y="0" width="2" height="1"/><rect x="5" y="0" width="2" height="1"/>' +
      '<rect x="0" y="1" width="1" height="2"/><rect x="2" y="1" width="6" height="1"/><rect x="1" y="2" width="7" height="1"/>' +
      '<rect x="0" y="3" width="8" height="1"/><rect x="1" y="4" width="6" height="1"/><rect x="2" y="5" width="4" height="1"/>' +
      '<rect x="3" y="6" width="2" height="1"/>' +
    '</svg>';

  var cart = {
    id: CART_ID,
    label: LABEL,
    meta: '1P / 2P · 3v3 ARCADE',
    tagline: TAGLINE,
    color: '#b3122f',
    bestKey: STORE_PREFIX + 'best_streak', // integer, shown by the host picker via Arcade.best()
    get help() {
      return onTouchScreen()
        ? 'Hold SHOOT to charge · RAGE when the meter is full'
        : 'WASD / Arrows move · Space shoot, hold to charge · Z pass · X tackle · C rage · Esc pause, again to leave' +
          ' · M sound · Gamepads work too';
    },
    icon: ICON,
    wasm: resolve(WASM_FILE),
    entry: resolve(ENTRY_FILE),
    controls: {
      p1: 'WASD or Arrows move, Space/J shoot (also confirms menus), Z/K pass, X/L tackle, C rage, Enter start/confirm, P/Esc pause, M mute',
      p2: 'In a live 2P match: Arrows move, Numpad 0/Enter shoot, 1 pass, 2 tackle, 3 rage, 7 start; WASD stays P1',
      touch: 'd-pad + SHOOT / PASS / TACKLE / RAGE + START / PAUSE / MUTE (SHOOT also confirms)',
      gamepad: 'left stick or d-pad move, bottom button (A/Cross) pass and confirm, right (B/Circle) shoot, left (X/Square) tackle, ' +
        'top (Y/Triangle) rage, Start start/pause; 2P: two pads are P1 and P2 in the order of first use, a single pad is P2',
    },
    storage: {
      prefix: STORE_PREFIX,
      // win_streak / best_streak / wins count 1P (Vampire FC vs CPU) results; matches counts all.
      keys: ['last_difficulty', 'muted', 'win_streak', 'best_streak', 'wins', 'matches', 'touch'],
    },
    mount: function (stage) {
      if (!stage || typeof document === 'undefined') return null;
      var holder = document.createElement('div');
      holder.className = 'fbh-holder';
      var style = document.createElement('style');
      style.textContent = STYLE;
      var iframe = document.createElement('iframe');
      iframe.src = resolve(ENTRY_FILE) + '?embed=1';
      iframe.title = LABEL;
      iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad');
      iframe.addEventListener('load', function () { iframe.focus(); }); // keys and gamepads work without a click first
      function onMessage(e) {
        if (e.source !== iframe.contentWindow || !e.data || e.data.type !== 'arcade:eject') return;
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      root.addEventListener('message', onMessage);
      holder.appendChild(style);
      holder.appendChild(iframe);
      stage.appendChild(holder);
      return function cleanup() {
        root.removeEventListener('message', onMessage);
        if (holder.parentNode) holder.parentNode.removeChild(holder);
      };
    },
  };

  // Register only when the host registry exists; otherwise stay a silent no-op.
  var A = root.Arcade;
  if (A && A.carts && !A.carts[CART_ID]) A.carts[CART_ID] = cart;

  // Expose the entry for standalone consumers/tests; does not alter the page or fetch anything.
  root.FBHSiteAdapter = cart;
})();
