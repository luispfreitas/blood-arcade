/* Hell & High Water: how large the picture and the touch controls get on a touch screen.
 *
 * Pure geometry for app.js, in CSS px. The controls stay in the lower corners, under the thumbs. The picture goes
 * above them if there is room, as on a phone held upright or a tablet. On a phone held sideways it takes the height,
 * and the controls may cover the ground in its lower corners, but not much of it.
 */

const ASPECT = 512 / 288;
const MARGIN = 10;
const MIN_ARROW = 46;
const MAX_ARROW = 72;
/** The share of the picture's width that the controls may cover on each side. */
const COVER = 0.18;

const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

/** Returns the picture's left, top, width and height, and arrow: the size of one arrow of the d-pad. */
export function layOutTouch(w, h) {
  const tall = w / ASPECT;
  const below = h - tall - 2 * MARGIN;
  if (below >= 3 * MIN_ARROW) {
    // Upright: the picture near the eyes, the controls near the thumbs. The DROP button is two arrows wide.
    const arrow = Math.floor(clamp(Math.min(below / 3, (w - 4 * MARGIN) / 5.4), MIN_ARROW, MAX_ARROW));
    const spare = h - tall - 3 * arrow - 2 * MARGIN;
    return { left: 0, top: Math.round(Math.min(spare * 0.45, h * 0.2)), width: w, height: tall, arrow };
  }
  const arrow = Math.floor(clamp(h / 7, MIN_ARROW, MAX_ARROW));
  // The d-pad on the left is three arrows wide and DROP on the right two, so the picture stands a little to the right.
  const left = 3 * arrow + MARGIN;
  const right = 2 * arrow + MARGIN;
  const width = Math.min(w, h * ASPECT, (w - left - right) / (1 - 2 * COVER));
  const height = width / ASPECT;
  const covered = (left + right + width - w) / 2;
  return { left: clamp(left - covered, 0, w - width), top: (h - height) / 2, width, height, arrow };
}
