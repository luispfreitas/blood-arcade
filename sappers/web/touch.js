/* Sappers: the controls on a touch screen, a pad to steer and two buttons, and where they go. */

import { BTN } from './keys.js';

const { UP, DOWN, LEFT, RIGHT } = BTN;
const WAYS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFT, LEFT, LEFT | UP, UP, UP | RIGHT];
const DEAD_ZONE = 0.12; // round the middle of the pad, as a share of its width

const ASPECT = 16 / 9;
const MARGIN = 6;
const SMALLEST_PAD = 112;
const LARGEST_PAD = 176;
const TOP_ROW = 44; // pause and sound

/**
 * Makes the picture as large as it can be with the controls at its sides or below it, whichever leaves it larger.
 * Returns where they go ('beside' or 'below'), the size of the picture and that of the pad, in CSS pixels.
 */
export function layOut(w, h) {
  const besideWidth = Math.min(w - 2 * (SMALLEST_PAD + 2 * MARGIN), h * ASPECT);
  const belowWidth = Math.min(w, (h - SMALLEST_PAD - TOP_ROW - 3 * MARGIN) * ASPECT);
  const clamp = (size) => Math.floor(Math.max(SMALLEST_PAD, Math.min(LARGEST_PAD, size)));
  if (besideWidth >= belowWidth) {
    const pad = clamp(Math.min((w - besideWidth) / 2 - 2 * MARGIN, h - TOP_ROW - 3 * MARGIN));
    return { place: 'beside', width: besideWidth, pad };
  }
  return { place: 'below', width: belowWidth, pad: clamp(Math.min(h - belowWidth / ASPECT - TOP_ROW - 3 * MARGIN, w * 0.42)) };
}

export class Touch {
  constructor(root) {
    this.pad = root.querySelector('.steer');
    this.buttons = [...root.querySelectorAll('[data-bit]')];
    this.steering = null; // the finger on the pad
    this.way = 0;
    this.taps = 0;
    this.fingers = new Map(); // on the buttons: finger to bit
    this.pad.addEventListener('pointerdown', (e) => this.startSteering(e));
    this.pad.addEventListener('pointermove', (e) => { if (e.pointerId === this.steering) this.steer(e); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.pad.addEventListener(type, (e) => { if (e.pointerId === this.steering) this.stopSteering(); });
    }
    for (const button of this.buttons) {
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const bit = Number(button.dataset.bit);
        this.fingers.set(e.pointerId, bit);
        this.taps |= bit;
        button.classList.add('is-down');
      });
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
        button.addEventListener(type, (e) => {
          this.fingers.delete(e.pointerId);
          button.classList.remove('is-down');
        });
      }
    }
  }

  startSteering(e) {
    e.preventDefault();
    this.steering = e.pointerId;
    this.pad.setPointerCapture?.(e.pointerId); // the thumb may leave the pad
    this.steer(e);
  }

  steer(e) {
    const box = this.pad.getBoundingClientRect();
    const dx = (e.clientX - box.left) / box.width - 0.5;
    const dy = (e.clientY - box.top) / box.height - 0.5;
    this.way = Math.hypot(dx, dy) < DEAD_ZONE ? 0 : WAYS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
    this.taps |= this.way;
    this.pad.dataset.way = this.way;
  }

  stopSteering() {
    this.steering = null;
    this.way = 0;
    this.pad.dataset.way = 0;
  }

  /** The bits for one tick. */
  take() {
    let bits = this.way | this.taps;
    // A quick flick to one side must not add up with the way back.
    if ((bits & (LEFT | RIGHT)) === (LEFT | RIGHT) || (bits & (UP | DOWN)) === (UP | DOWN)) bits = this.way | (this.taps & ~(LEFT | RIGHT | UP | DOWN));
    for (const bit of this.fingers.values()) bits |= bit;
    this.taps = 0;
    return bits;
  }

  clear() {
    this.stopSteering();
    this.taps = 0;
    this.fingers.clear();
    for (const button of this.buttons) button.classList.remove('is-down');
  }
}
