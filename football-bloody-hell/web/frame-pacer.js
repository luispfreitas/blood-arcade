/* Football: Bloody Hell! — decides how many 1/60 s game steps each display frame runs.
 *
 * `owed` is how far real time is ahead of the game, in steps; each frame runs the whole steps in it.
 * What is left over matters: near 0 or 1, the tiniest timer jitter decides whether this frame or the
 * next one runs a step, and the picture stutters. Two things prevent that:
 *
 *  - Frames that come regularly count as their average length, because browsers may round the time to
 *    1 ms. Any difference from the real time is made up over the next few frames.
 *  - Every frame pulls the leftover a little towards the middle, away from both edges. Whatever the
 *    refresh rate, its repeating pattern of leftovers ends up evenly between them, so the same frames
 *    keep running the steps. The pull may change the game's speed by up to 0.2%: enough to stay at one
 *    step per frame on a 59.94 Hz screen, and little enough for audio-fifo.js to follow.
 */

const STEP_MS = 1000 / 60;
const MAX_STEPS = 5; // per frame; anything owed beyond that is dropped, so a stall never fast-forwards
const FIRST_OWED = 0.125; // clear of the edges at every common refresh rate until the pull has settled
const PULL = 0.004;
const JITTER_MS = 3; // a frame further than this from the average was late, or the refresh rate changed
const AVERAGE_OVER = 50; // frames
const CATCH_UP = 0.05; // share of the difference from the real time made up per frame

export class FramePacer {
  constructor() {
    this.restart();
  }

  /** Forgets the past: the next frame starts counting from its own time. */
  restart() {
    this.last = null;
    this.owed = FIRST_OWED;
    this.average = 0; // length of a regular frame, ms
    this.regular = 0; // frames in the average
    this.odd = 0; // frames in a row that do not fit it
    this.behind = 0; // real time that smooth() has not passed on yet, ms
  }

  /** How many steps to run in the display frame that started at `now` (ms). */
  steps(now) {
    if (this.last === null) {
      this.last = now;
      return 0;
    }
    this.owed += this.smooth(Math.max(0, now - this.last)) / STEP_MS;
    this.last = now;
    const due = Math.floor(this.owed);
    if (due > MAX_STEPS) {
      this.owed = FIRST_OWED;
      return MAX_STEPS;
    }
    this.owed -= due;
    this.owed += (0.5 - this.owed) * PULL;
    return due;
  }

  /** Takes the timer noise out of the time since the last frame. */
  smooth(elapsed) {
    this.behind += elapsed;
    let passed = this.behind;
    if (Math.abs(elapsed - this.average) <= JITTER_MS) {
      this.odd = 0;
      this.regular = Math.min(this.regular + 1, AVERAGE_OVER);
      this.average += (elapsed - this.average) / this.regular;
      passed = this.average + (this.behind - this.average) * CATCH_UP;
    } else if (++this.odd > 1) {
      this.average = elapsed;
      this.regular = 1;
    }
    this.behind -= passed;
    return passed;
  }
}
