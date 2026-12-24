/* Night Watch of One: adds the game to an arcade page.
 *
 * The page creates window.Arcade = { carts: {}, ... } and then loads this file. The cartridge it finds in
 * Arcade.carts['night-watch-of-one'] has a name, a colour, an icon, a line of help and mount(stage), which puts the
 * game into the page in a frame and returns a function that takes it out again. Without window.Arcade this file does
 * nothing, and by itself it loads nothing.
 *
 * The game and the page share the sound setting 'lf_arcade_mute' in localStorage. Escape on the title or the pause
 * screen sends the page { type: 'arcade:eject' }, which becomes an Escape there: back to the cartridges.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  var ID = 'night-watch-of-one';
  var STORE = 'lf_arcade_night_watch_of_one_';
  var script = document.currentScript && document.currentScript.src; // empty if the file is imported as a module
  var resolve = function (file) { return new URL(file, script || window.location.href).href; };

  var TOUCH = '(pointer: coarse), (hover: none)';
  var STYLE =
    '.nwo-holder{flex:1 1 auto;align-self:stretch;min-height:200px;container-type:size;display:grid;place-items:center}' +
    '.nwo-holder iframe{display:block;width:min(100cqw,100cqh*16/9);aspect-ratio:16/9;border:0;border-radius:10px;' +
      'background:#0e0c18;box-shadow:0 0 0 1px rgba(244,236,216,.18),0 30px 80px -34px rgba(255,70,80,.55)}' +
    // With touch the game puts its controls beside or below the picture, so it gets the whole stage.
    '@media ' + TOUCH + '{.nwo-holder iframe{width:100%;height:100%;aspect-ratio:auto;border-radius:0;box-shadow:none}}';

  /* A hooded watcher. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="3" y="0" width="2" height="1"/><rect x="2" y="1" width="4" height="1"/>' +
      '<rect x="2" y="2" width="1" height="2"/><rect x="5" y="2" width="1" height="2"/><rect x="3" y="3" width="2" height="1" opacity=".5"/>' +
      '<rect x="1" y="4" width="6" height="3"/><rect x="2" y="7" width="4" height="1"/>' +
    '</svg>';

  var cart = {
    id: ID,
    label: 'Night Watch of One',
    meta: '1P · DAILY · 6 x 30 SECONDS',
    tagline: 'Hold the heart until dawn. Your only help is you.',
    color: '#4a2f86',
    bestKey: STORE + 'best', // 100 for each watch that was not needed plus one, and the blood left in percent
    get help() {
      return window.matchMedia(TOUCH).matches
        ? 'Every watch you fight again beside your earlier selves'
        : 'Arrows / WASD move · Space strike · X dash · Enter rewind · Esc pause, again to leave · M sound · Gamepads work too';
    },
    icon: ICON,
    entry: resolve('./index.html'),
    wasm: resolve('./night-watch-of-one.wasm'),
    storage: { prefix: STORE, keys: ['best', 'nights', 'learned', 'muted'] },
    mount: function (stage) {
      if (!stage) return null;
      var holder = document.createElement('div');
      holder.className = 'nwo-holder';
      var style = document.createElement('style');
      style.textContent = STYLE;
      var frame = document.createElement('iframe');
      frame.src = cart.entry + '?embed=1';
      frame.title = cart.label;
      frame.setAttribute('allow', 'autoplay; fullscreen; gamepad; clipboard-write; web-share');
      frame.addEventListener('load', function () { frame.focus(); }); // keys and gamepads work without a click first
      function onMessage(e) {
        if (e.source !== frame.contentWindow || !e.data || e.data.type !== 'arcade:eject') return;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      window.addEventListener('message', onMessage);
      holder.append(style, frame);
      stage.append(holder);
      return function cleanup() {
        window.removeEventListener('message', onMessage);
        holder.remove();
      };
    },
  };

  var arcade = window.Arcade;
  if (arcade && arcade.carts && !arcade.carts[ID]) arcade.carts[ID] = cart;
})();
