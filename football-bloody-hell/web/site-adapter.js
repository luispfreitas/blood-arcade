/* Football: Bloody Hell! — optional registration shim for the LF Arcade cartridge registry.
 *
 * Conventions inferred (read-only) from luisfreitas-site/public/shared.js, public/app.js and
 * public/games/snake.js:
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
 * mount(stage) mounts the standalone shell in embed mode (./index.html?embed=1) inside a 16:9
 * iframe pointing at this same static folder, and returns a cleanup that removes it.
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

  /* 8x8 pixel football-heart glyph, same style as the host's inline SVG cart icons. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="2" y="1" width="4" height="1"/><rect x="1" y="2" width="1" height="4"/>' +
      '<rect x="6" y="2" width="1" height="4"/><rect x="2" y="6" width="4" height="1"/>' +
      '<rect x="3" y="3" width="2" height="2"/><rect x="3" y="0" width="2" height="1" opacity=".55"/>' +
    '</svg>';

  var cart = {
    id: CART_ID,
    label: LABEL,
    meta: '1P / 2P · 3v3 ARCADE',
    tagline: TAGLINE,
    color: '#e02447',
    bestKey: STORE_PREFIX + 'best_streak', // integer, shown by the host picker via Arcade.best()
    help: 'WASD / Arrows move · Space/J shoot · Z/K pass · X/L tackle · C rage · Enter start · P/Esc pause · M mute' +
      ' · Gamepad: stick/d-pad move, A/Cross pass, B/Circle shoot, X/Square tackle, Y/Triangle rage, Start start/pause',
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
      holder.className = 'fbh-adapter-holder';
      holder.style.cssText =
        'position:relative;flex:none;width:min(100%,1120px,calc((100svh - 220px) * 16 / 9));aspect-ratio:16/9;' +
        'border-radius:10px;overflow:hidden;background:#050206;' +
        'box-shadow:0 0 0 1px rgba(255,214,196,.18),0 30px 80px -34px rgba(224,36,71,.55);';
      var iframe = document.createElement('iframe');
      iframe.src = resolve(ENTRY_FILE) + '?embed=1';
      iframe.title = LABEL;
      iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad');
      iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:#050206;';
      holder.appendChild(iframe);
      stage.appendChild(holder);
      return function cleanup() {
        try { if (holder.parentNode) holder.parentNode.removeChild(holder); } catch (err) { /* ignore */ }
      };
    },
  };

  // Register only when the host registry exists; otherwise stay a silent no-op.
  var A = root.Arcade;
  if (A && A.carts && !A.carts[CART_ID]) A.carts[CART_ID] = cart;

  // Expose the entry for standalone consumers/tests; does not alter the page or fetch anything.
  root.FBHSiteAdapter = cart;
})();
