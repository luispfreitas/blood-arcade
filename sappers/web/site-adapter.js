/* Sappers: puts the game on the arcade page, if it is loaded there.
 *
 * The arcade page has window.Arcade.carts. This file adds one entry to it, whose mount(stage) shows index.html?embed=1
 * in a frame and returns a function that takes it away again. Without window.Arcade it does nothing. It loads as a
 * plain script after the arcade's shared.js:
 *   <script src=".../sappers/web/site-adapter.js"></script>
 *
 * Both sides keep the sound setting under 'lf_arcade_mute' and hear of a change by the "storage" event. Escape on the
 * title or the pause screen sends 'arcade:eject', which becomes an Escape on the arcade page: back to the games.
 */
(function () {
  'use strict';
  var STORE = 'lf_arcade_sappers_';
  var TOUCH = '(pointer: coarse), (hover: none)';
  var here = document.currentScript && document.currentScript.src ? document.currentScript.src : window.location.href;
  var entry = new URL('./index.html', here).href;

  var STYLE =
    '.sappers-holder{flex:1 1 auto;align-self:stretch;min-height:200px;container-type:size;display:grid;place-items:center}' +
    '.sappers-holder iframe{display:block;width:min(100cqw,100cqh*16/9);aspect-ratio:16/9;border:0;background:#140c12}' +
    '@media ' + TOUCH + '{.sappers-holder iframe{width:100%;height:100%;aspect-ratio:auto}}';

  /* An 8x8 bomb with a lit fuse. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="6" y="0" width="2" height="1"/><rect x="5" y="1" width="1" height="1"/><rect x="4" y="2" width="1" height="1"/>' +
      '<rect x="2" y="3" width="3" height="1"/><rect x="1" y="4" width="5" height="3"/><rect x="2" y="7" width="3" height="1"/>' +
    '</svg>';

  function mount(stage) {
    var holder = document.createElement('div');
    holder.className = 'sappers-holder';
    var style = document.createElement('style');
    style.textContent = STYLE;
    var frame = document.createElement('iframe');
    frame.src = entry + '?embed=1';
    frame.title = 'Sappers';
    frame.setAttribute('allow', 'autoplay; fullscreen; gamepad');
    frame.addEventListener('load', function () { frame.focus(); }); // keys and gamepads work without a click first
    function onMessage(event) {
      if (event.source !== frame.contentWindow || !event.data || event.data.type !== 'arcade:eject') return;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }
    window.addEventListener('message', onMessage);
    holder.append(style, frame);
    stage.appendChild(holder);
    return function () {
      window.removeEventListener('message', onMessage);
      holder.remove();
    };
  }

  var cart = {
    id: 'sappers',
    label: 'Sappers',
    meta: '1P / 2P · CAVERN DUEL',
    tagline: 'Two miners. One cavern. It keeps its scars.',
    color: '#c8781e',
    bestKey: STORE + 'best_streak', // most matches won in a row
    get help() {
      return window.matchMedia(TOUCH).matches
        ? 'Steer with the pad · JUMP, and again in the air for the hook · FIRE for a bomb, hold it for a drill'
        : 'WASD / Arrows move and aim · Space jump, in the air the hook · X bomb, held a drill · Esc pause, again to leave' +
          ' · M sound · 2P: WASD F G against arrows K L · Gamepads work too';
    },
    icon: ICON,
    entry: entry,
    mount: mount,
  };

  var arcade = window.Arcade;
  if (arcade && arcade.carts && !arcade.carts[cart.id]) arcade.carts[cart.id] = cart;
})();
