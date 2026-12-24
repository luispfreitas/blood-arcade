/* Hell & High Water: registers the game with the arcade page of the site, if this script is loaded there.
 *
 * The page keeps its games in window.Arcade.carts[id], shows label, meta, tagline, color, icon and the number stored
 * under bestKey, and calls mount(stage) to play. mount puts ./index.html?embed=1 into the stage as an iframe and
 * returns a function that takes it away again. Anywhere else this file does nothing.
 *
 * Both sides keep the sound setting in localStorage under 'lf_arcade_mute' and hear the other's change as a "storage"
 * event. Escape on the title or the pause screen makes the game send 'arcade:eject', which becomes an Escape on the
 * page, where it means "back to the games".
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  var ID = 'hell-and-high-water';
  var LABEL = 'Hell & High Water';
  var TOUCH = '(pointer: coarse), (hover: none)';
  var here = (document.currentScript && document.currentScript.src) || window.location.href;
  var resolve = function (path) { return new URL(path, here).href; };

  var STYLE =
    '.hw-holder{flex:1 1 auto;align-self:stretch;min-height:200px;container-type:size;display:grid;place-items:center}' +
    '.hw-holder iframe{display:block;width:min(100cqw,100cqh*16/9);aspect-ratio:16/9;border:0;border-radius:10px;background:#07070f}' +
    '@media ' + TOUCH + '{.hw-holder iframe{width:100%;height:100%;aspect-ratio:auto;border-radius:0}}';

  /* A flame over water, 8x8. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="4" y="0" width="1" height="1"/><rect x="3" y="1" width="2" height="1"/><rect x="2" y="2" width="4" height="1"/>' +
      '<rect x="2" y="3" width="1" height="1"/><rect x="4" y="3" width="2" height="1"/><rect x="2" y="4" width="4" height="1"/>' +
      '<rect x="0" y="6" width="2" height="1"/><rect x="3" y="6" width="2" height="1"/><rect x="6" y="6" width="2" height="1"/>' +
      '<rect x="1" y="7" width="2" height="1"/><rect x="4" y="7" width="3" height="1"/>' +
    '</svg>';

  var cart = {
    id: ID,
    label: LABEL,
    meta: '1P · 3 MINUTES',
    tagline: 'Bring the lake to the fire until the rain comes.',
    color: '#1b2350',
    bestKey: 'lf_arcade_hell_and_high_water_best', // the most points in any valley
    get help() {
      return window.matchMedia(TOUCH).matches
        ? 'Arrows to fly · DROP lets the water go'
        : 'Arrows / WASD fly · Space drops water · Esc pause, again to leave · M sound · Gamepads work too';
    },
    icon: ICON,
    entry: resolve('./index.html'),
    mount: function (stage) {
      if (!stage) return null;
      var holder = document.createElement('div');
      holder.className = 'hw-holder';
      var style = document.createElement('style');
      style.textContent = STYLE;
      var frame = document.createElement('iframe');
      frame.src = resolve('./index.html?embed=1');
      frame.title = LABEL;
      frame.setAttribute('allow', 'autoplay; fullscreen; gamepad');
      frame.addEventListener('load', function () { frame.focus(); }); // keys work without a click first
      function onMessage(event) {
        if (event.source !== frame.contentWindow || !event.data || event.data.type !== 'arcade:eject') return;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      window.addEventListener('message', onMessage);
      holder.append(style, frame);
      stage.appendChild(holder);
      return function cleanup() {
        window.removeEventListener('message', onMessage);
        holder.remove();
      };
    },
  };

  var arcade = window.Arcade;
  if (arcade && arcade.carts && !arcade.carts[ID]) arcade.carts[ID] = cart;
})();
