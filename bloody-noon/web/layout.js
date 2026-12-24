/* Bloody Noon — where the picture goes, and how much room the thumbs get.
 *
 * Pure geometry for app.js, in CSS px. By touch the picture gets as large as it can with the controls beside it or
 * below it, whichever leaves it larger; they never cover it. style.css places them for each `place`.
 */

const FRAME_W = 512;
const ASPECT = 16 / 9;
const SIDE = 104; // the least a thumb needs on each side of the picture
const ROW = 52; // hour, points and the small buttons, under an upright picture
const THUMBS = 156; // the least height for the thumbs below that

/**
 * w, h: the page. dpr: device pixels per CSS pixel. Returns `place` ('alone', 'beside' or 'below'), and left, top,
 * width and height of the picture.
 */
export function layOut(w, h, isTouch, dpr) {
  if (!isTouch) return centered('alone', w, h, crisp(Math.min(w, h * ASPECT), dpr));
  const beside = crisp(Math.max(0, Math.min(w - 2 * SIDE, h * ASPECT)), dpr);
  const below = crisp(Math.max(0, Math.min(w, (h - ROW - THUMBS) * ASPECT)), dpr);
  if (beside >= below) return centered('beside', w, h, beside);
  // An upright phone has height to spare: the picture goes nearer to the eyes, and the thumbs stay at the bottom.
  const spare = h - below / ASPECT - ROW - THUMBS;
  return { ...centered('below', w, h, below), top: Math.round(Math.min(spare * 0.2, 90)) };
}

function centered(place, w, h, width) {
  const height = width / ASPECT;
  return { place, left: Math.round((w - width) / 2), top: Math.round((h - height) / 2), width, height };
}

/** Down to a whole number of device pixels per game pixel where that costs little size, so that all of them are equal. */
function crisp(width, dpr) {
  const scale = (width * dpr) / FRAME_W;
  const whole = Math.floor(scale + 0.001);
  return whole >= 1 && whole / scale >= 0.88 ? (whole * FRAME_W) / dpr : Math.floor(width);
}
