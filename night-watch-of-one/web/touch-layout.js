/* Night Watch of One: where the picture and the touch controls go.
 *
 * Pure geometry for app.js, in CSS px. The picture gets as large as it can with the controls beside it or below it,
 * whichever leaves it larger. Only when both would make it too small do the controls go over its edges.
 * style.css places the controls for each `place`.
 */

const ASPECT = 16 / 9;
const MARGIN = 10; // style.css uses the same
const SYSTEM_ROW = 44 + MARGIN; // pause, sound and START
const MIN_PAD = 132; // three arrows of 42 px and two gaps
const MAX_PAD = 208;
const OVERLAP = 36; // how far the controls may reach over the corners of a picture between them
const MIN_PICTURE = 360; // held sideways, a narrower picture than this is too small to follow

const clamp = (n, least, most) => Math.max(least, Math.min(most, n));

/**
 * w, h: the free space. crisp: rounds a picture width to one that scales cleanly, never up.
 * Returns place ('beside', 'below' or 'over'), left, top and width of the picture, and pad: the size of the d-pad,
 * from which style.css works out every other button.
 */
export function layOutTouch(w, h, crisp = (width) => width) {
  const beside = layOutBeside(w, h, crisp);
  const below = layOutBelow(w, h, crisp);
  const best = beside.width >= below.width ? beside : below;
  return best.width >= MIN_PICTURE || h > w ? best : layOutOver(w, h, crisp);
}

/** D-pad on the left and buttons on the right, with the picture between them. They may cover its corners a little. */
function layOutBeside(w, h, crisp) {
  if (h < SYSTEM_ROW + MIN_PAD + 2 * MARGIN) return { width: 0 };
  const width = crisp(Math.min(h * ASPECT, w - 2 * (MIN_PAD + 2 * MARGIN - OVERLAP)));
  const pad = clamp((w - width) / 2 - 2 * MARGIN, MIN_PAD, Math.min(MAX_PAD, h - SYSTEM_ROW - 2 * MARGIN));
  return { place: 'beside', left: (w - width) / 2, top: (h - width / ASPECT) / 2, width, pad };
}

/** The picture on top, the controls in the corners below it. */
function layOutBelow(w, h, crisp) {
  const rest = 2 * SYSTEM_ROW + MIN_PAD + 2 * MARGIN; // the second row is for the link buttons
  const width = crisp(Math.min(w, (h - rest) * ASPECT));
  if (width <= 0) return { width: 0 };
  const spare = h - rest - width / ASPECT;
  const pad = clamp(MIN_PAD + spare, MIN_PAD, Math.min(MAX_PAD, (w - 3 * MARGIN) / 2));
  // An upright phone has height to spare: the picture near the eyes, the controls near the thumbs.
  return { place: 'below', left: (w - width) / 2, top: Math.max(0, spare - (pad - MIN_PAD)) * 0.35, width, pad };
}

/** Controls over the edges of the picture. */
function layOutOver(w, h, crisp) {
  const width = crisp(Math.min(w, h * ASPECT));
  const pad = clamp(h - SYSTEM_ROW - 2 * MARGIN, 110, MIN_PAD);
  return { place: 'over', left: (w - width) / 2, top: (h - width / ASPECT) / 2, width, pad };
}
