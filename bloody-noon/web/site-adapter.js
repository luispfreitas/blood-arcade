/* Bloody Noon — registers the game as a cartridge of the LF Arcade.
 *
 * The site's conventions, from its shared.js, app.js and games/snake.js:
 *   - shared.js creates window.Arcade = { carts: {}, sfx(), best(key), setBest(key, n), ... }.
 *   - each cartridge registers window.Arcade.carts[id] = { id, label, meta, tagline, color,
 *     bestKey, help, icon (inline SVG string), mount(stage) -> optional cleanup function }.
 *   - app.js draws the picker from those fields, calls mount(stage) to play and the cleanup to leave.
 *
 * Load it after shared.js as a classic script. Without window.Arcade it does nothing, and by itself it asks the
 * network for nothing.
 *
 * mount(stage) puts ./index.html?embed=1 in an iframe and returns a cleanup that removes it, which ends the game and
 * its sound. With a mouse the iframe is the largest 16:9 that fits the stage; on a touch screen it is the whole stage,
 * because the game puts its controls beside or below the picture.
 *
 * The two sides share the sound setting through localStorage ('lf_arcade_mute'): each hears the other's change as a
 * "storage" event. When the player presses Escape anywhere but in play, the game sends 'arcade:eject', which becomes
 * an Escape on the host page, where it means "back to the cartridges".
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  var ID = 'bloody-noon';
  var TOUCH = '(pointer: coarse), (hover: none)';
  var STYLE =
    '.bn-holder{flex:1 1 auto;align-self:stretch;min-height:200px;container-type:size;display:grid;place-items:center}' +
    '.bn-holder iframe{display:block;width:min(100cqw,100cqh*16/9);aspect-ratio:16/9;border:0;border-radius:10px;' +
      'background:#100814;box-shadow:0 0 0 1px rgba(255,214,64,.18),0 30px 80px -34px rgba(255,170,40,.5)}' +
    '@media ' + TOUCH + '{.bn-holder iframe{width:100%;height:100%;aspect-ratio:auto;border-radius:0;box-shadow:none}}';

  /* An 8x8 pixel sun with fangs, in the style of the host's other icons. */
  var ICON =
    '<svg viewBox="0 0 8 8" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">' +
      '<rect x="3" y="0" width="2" height="1"/>' +
      '<rect x="1" y="1" width="1" height="1"/><rect x="6" y="1" width="1" height="1"/>' +
      '<rect x="2" y="2" width="4" height="1"/>' +
      '<rect x="0" y="3" width="1" height="1"/><rect x="2" y="3" width="4" height="1"/><rect x="7" y="3" width="1" height="1"/>' +
      '<rect x="0" y="4" width="1" height="1"/><rect x="2" y="4" width="4" height="1"/><rect x="7" y="4" width="1" height="1"/>' +
      '<rect x="2" y="5" width="1" height="1"/><rect x="5" y="5" width="1" height="1"/>' +
      '<rect x="1" y="6" width="1" height="1"/><rect x="6" y="6" width="1" height="1"/>' +
      '<rect x="3" y="7" width="2" height="1"/>' +
    '</svg>';

  // Set for a classic script. Without it the files are looked for next to the page.
  var here = (document.currentScript && document.currentScript.src) || window.location.href;
  var entry = new URL('./index.html', here).href;

  var cart = {
    id: ID,
    label: 'Bloody Noon',
    meta: '1P · SURVIVAL',
    tagline: 'A vampire, a small town and a long, sunny day.',
    color: '#9a4a00',
    bestKey: 'lf_arcade_bloody_noon_best', // the most points in one day, shown by the picker
    get help() {
      return window.matchMedia(TOUCH).matches
        ? 'Left thumb moves · LEAP bites · Stay in the shade'
        : 'WASD / Arrows move · Space leaps and bites · Esc pause, again to leave · M sound · Gamepads work too';
    },
    icon: ICON,
    entry: entry,
    mount: function (stage) {
      var holder = document.createElement('div');
      holder.className = 'bn-holder';
      var style = document.createElement('style');
      style.textContent = STYLE;
      var iframe = document.createElement('iframe');
      iframe.src = entry + '?embed=1';
      iframe.title = cart.label;
      iframe.setAttribute('allow', 'autoplay; fullscreen; gamepad');
      iframe.addEventListener('load', function () { iframe.focus(); }); // keys and gamepads work without a click first
      function onMessage(event) {
        if (event.source !== iframe.contentWindow || !event.data || event.data.type !== 'arcade:eject') return;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
      window.addEventListener('message', onMessage);
      holder.append(style, iframe);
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
