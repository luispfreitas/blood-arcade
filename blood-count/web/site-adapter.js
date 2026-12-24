/* Blood Count — a cartridge for the arcade page.
 *
 * The page's conventions, from its shared.js and app.js:
 *   - shared.js creates window.Arcade = { carts: {}, best(key), ... }.
 *   - a cartridge registers window.Arcade.carts[id] = { id, label, meta, tagline, color, bestKey, help, icon,
 *     mount(stage) -> optional cleanup function }.
 *
 * Load this file after shared.js. Without window.Arcade it does nothing, and it never makes a request by itself.
 * mount(stage) puts ./index.html?embed=1 from this same folder in an iframe that fills the stage: the game turns its
 * picture to whichever side fits best. The two share the sound setting through localStorage ('lf_arcade_mute'), and
 * when the player presses Escape on the title or in a pause the game sends 'arcade:eject', which becomes an Escape on
 * the arcade page, where it means "back to the cartridges".
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : null;
  if (!root) return;

  var CART_ID = 'blood-count';
  var LABEL = 'Blood Count';
  var STORE = 'lf_arcade_blood_count_';

  // Set for a classic <script src>. As a module this file looks next to the page instead.
  var scriptSrc = document.currentScript && document.currentScript.src ? document.currentScript.src : root.location.href;
  function resolve(file) { return new URL(file, scriptSrc).href; }

  function onTouchScreen() {
    try { return root.matchMedia('(pointer: coarse), (hover: none)').matches; } catch (error) { return false; }
  }

  /* An 8x8 thrall: a horned head with two eyes and two fangs. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<path fill-rule="evenodd" d="M1 0h1v1h4V0h1v2h1v4H7v1H1V6H0V2h1zM2 3v1h1V3zM5 3v1h1V3zM2 5v1h1V5zM5 5v1h1V5z"/>' +
    '</svg>';

  var cart = {
    id: CART_ID,
    label: LABEL,
    meta: '1P · BOARD DUEL',
    tagline: 'Eight vampires. One floor. Outnumber them.',
    color: '#5a1236',
    bestKey: STORE + 'total', // integer: the best wins against the whole court, added up
    get help() {
      return onTouchScreen()
        ? 'Tap a red thrall, then a gold mark: rings split, diamonds jump'
        : 'Mouse, or arrows and Enter · U take back · Esc pause, again to leave · M sound · Gamepads work too';
    },
    icon: ICON,
    wasm: resolve('./blood-count.wasm'),
    entry: resolve('./index.html'),
    storage: { prefix: STORE, keys: ['record', 'total', 'muted'] },
    mount: function (stage) {
      if (!stage) return null;
      var iframe = document.createElement('iframe');
      iframe.src = resolve('./index.html') + '?embed=1';
      iframe.title = LABEL;
      iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad');
      iframe.style.cssText = 'display:block;flex:1 1 auto;align-self:stretch;width:100%;height:100%;min-height:200px;border:0;background:#120818';
      iframe.addEventListener('load', function () { iframe.focus(); }); // keys and gamepads work without a click first
      function onMessage(event) {
        if (event.source !== iframe.contentWindow || !event.data || event.data.type !== 'arcade:eject') return;
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      root.addEventListener('message', onMessage);
      stage.appendChild(iframe);
      return function cleanup() {
        root.removeEventListener('message', onMessage);
        iframe.remove();
      };
    },
  };

  var arcade = root.Arcade;
  if (arcade && arcade.carts && !arcade.carts[CART_ID]) arcade.carts[CART_ID] = cart;
  root.BloodCountSiteAdapter = cart;
})();
