/* Football: Bloody Hell! — where the picture and the touch controls go.
 *
 * Pure geometry for app.js, in CSS px. The picture gets as large as it can with the controls beside it
 * or below it, whichever leaves it larger. Only when both would make it too small to play do the
 * controls go over the pitch, between the goals. style.css places the controls for each `place`.
 */

/* Parts of the 512x288 picture that controls must not cover, as shares of its width. Outside CLEAR
 * there is only crowd; GOAL_LINE is where the goals end and the pitch begins. */
const CLEAR_LEFT = 20 / 512;
const CLEAR_WIDTH = 472 / 512;
const GOAL_LINE = 38 / 512;
const ASPECT = 512 / 288;

/* style.css uses the same margin and gap. */
const MARGIN = 8;
const GAP = 4;
const MIN_BUTTON = 44;
const MAX_BUTTON = 68;
const SYSTEM_ROW = 44 + MARGIN; // PAUSE, MUTE and START
const WIDE = 640; // from here the system buttons fit between the d-pad and the action buttons
const SYSTEM_WIDTH = 72; // one system button, where nothing limits it
const MIN_PICTURE = 320; // narrower than this, the players are too small to follow

const dpadSize = (button) => 3 * button + 2 * GAP;
const actionsWidth = (button) => 2 * button + GAP;
const clampButton = (size) => Math.max(MIN_BUTTON, Math.min(MAX_BUTTON, Math.floor(size)));

/**
 * w, h: the free space. fill: use all of it (the game has the screen) or only the height needed.
 * crisp: rounds a picture width to one that scales cleanly, never up.
 *
 * Returns place ('beside', 'below', 'below-wide' or 'over'), button and arrow (sizes), left, top and
 * width of the picture, height (used in total), system (width of a system button), and side and lift:
 * how far the controls sit from the side and bottom.
 */
export function layOutTouch(w, h, fill, crisp) {
  const beside = layOutBeside(w, h, fill, crisp);
  const below = layOutBelow(w, h, fill, crisp);
  const best = beside.width >= below.width ? beside : below;
  return best.width >= MIN_PICTURE ? { ...best, arrow: best.button } : layOutOver(w, h, crisp);
}

/** D-pad left, action buttons right, system buttons above them. They may overlap the crowd at the edges. */
function layOutBeside(w, h, fill, crisp) {
  const margins = 4 * MARGIN;
  const tallest = SYSTEM_ROW + dpadSize(MIN_BUTTON) + 2 * MARGIN;
  if (h < tallest) return { width: 0 };
  const room = w - margins - dpadSize(MIN_BUTTON) - actionsWidth(MIN_BUTTON);
  const width = crisp(Math.min(w, h * ASPECT, room / CLEAR_WIDTH));
  const button = clampButton(Math.min(
    MIN_BUTTON + (room - width * CLEAR_WIDTH) / 5,
    (h - SYSTEM_ROW - 2 * MARGIN - 2 * GAP) / 3,
  ));
  const slack = w - margins - dpadSize(button) - actionsWidth(button) - width * CLEAR_WIDTH;
  const height = fill ? h : Math.max(width / ASPECT, SYSTEM_ROW + dpadSize(button) + 2 * MARGIN);
  const left = 2 * MARGIN + dpadSize(button) + slack / 2 - width * CLEAR_LEFT;
  return {
    place: 'beside',
    button,
    system: Math.min(SYSTEM_WIDTH, (left - MARGIN - 2 * GAP) / 2), // up to the picture: the meters start at its edge
    left,
    top: (height - width / ASPECT) / 2,
    width,
    height,
    side: MARGIN,
    lift: MARGIN,
  };
}

/** Picture on top, d-pad and action buttons in the corners below it. */
function layOutBelow(w, h, fill, crisp) {
  const wide = w >= WIDE;
  const rest = (button) => dpadSize(button) + 2 * MARGIN + (wide ? 0 : SYSTEM_ROW);
  const width = crisp(Math.min(w, Math.max(0, h - rest(MIN_BUTTON)) * ASPECT));
  const button = clampButton(Math.min(
    MIN_BUTTON + (h - rest(MIN_BUTTON) - width / ASPECT) / 3,
    (w - 3 * MARGIN - 3 * GAP) / 5,
  ));
  // An upright phone has height to spare: keep the controls near the thumbs and the picture near the eyes.
  const spare = fill ? h - width / ASPECT - rest(button) : 0;
  return {
    place: wide ? 'below-wide' : 'below',
    button,
    system: SYSTEM_WIDTH,
    left: (w - width) / 2,
    top: spare * 0.4,
    width,
    height: width / ASPECT + rest(button) + spare,
    side: MARGIN,
    lift: MARGIN + spare * 0.2,
  };
}

/** Controls over the picture: inside the goal lines, with the system buttons between meters and score. */
function layOutOver(w, h, crisp) {
  const width = crisp(Math.min(w, h * ASPECT));
  const left = (w - width) / 2;
  return {
    place: 'over',
    button: MIN_BUTTON,
    // The d-pad ends below PAUSE. Smaller arrows are fine: the pad is one big target.
    arrow: Math.min(MIN_BUTTON, Math.floor((h - MIN_BUTTON - 4 * GAP) / 3)),
    system: MIN_BUTTON,
    left,
    top: 0,
    width,
    height: h,
    side: left + width * GOAL_LINE,
    lift: GAP,
  };
}
