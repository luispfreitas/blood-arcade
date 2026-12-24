/* Football: Bloody Hell! — jitter buffer between the game loop and the audio device.
 *
 * The game produces one small chunk per 1/60 s tick; the device takes blocks of its own size on its
 * own clock. This buffer absorbs the difference. Used by audio-worklet.js and by the ScriptProcessor
 * fallback in app.js.
 *
 *  - Starts (and restarts) only once START frames are queued, so ordinary timing wobble never
 *    reaches the speakers.
 *  - Holds latency steady: playback runs up to MAX_TRIM faster or slower (about 5 cents, inaudible)
 *    to follow drift between the game clock and the device clock.
 *  - If it really does run dry it fades from the last sample instead of cutting off, then keeps a
 *    larger reserve from then on.
 *  - Goes silent while `quiet` is set, with a short fade each way. Running dry is expected then (a hidden
 *    tab makes no sound to queue), so it does not add to the reserve, which would delay the sound for good.
 *  - Resamples with cubic interpolation when the device rate differs from the game's.
 */

export const SOURCE_RATE = 32768;
const CAPACITY = 16384; // stereo frames; a power of two
const MASK = CAPACITY - 1;
const START = 2048; // 62 ms queued before playback starts
const RESERVE = 512; // frames that should still be queued at the lowest point
const MAX_RESERVE = 3072;
const MAX_FILL = 8192; // 250 ms; beyond this, jump forward to fresh audio
const MAX_TRIM = 0.003;
const WINDOW = SOURCE_RATE; // output frames between speed corrections
const FADE = 256; // about 8 ms

export class AudioFifo {
  constructor(deviceRate) {
    this.baseRatio = SOURCE_RATE / (deviceRate > 0 ? deviceRate : SOURCE_RATE);
    this.left = new Float32Array(CAPACITY);
    this.right = new Float32Array(CAPACITY);
    this.write = 0; // frames ever queued
    this.read = 0; // fractional position, on the same scale as `write`
    this.playing = false;
    this.reserve = RESERVE;
    this.trim = 0;
    this.lowest = Infinity;
    this.windowLeft = WINDOW;
    this.quiet = false; // set by the page while the player is away
    this.level = 1; // volume; moves to 0 or 1 over FADE frames
    this.jumpFrom = 0; // where the old position was while crossfading after a jump
    this.jumpLeft = 0;
    this.lastL = 0;
    this.lastR = 0;
    this.underruns = 0;
  }

  /** Queues one interleaved stereo Int16Array. */
  push(samples) {
    const all = samples.length >> 1;
    for (let i = Math.max(0, all - CAPACITY / 2); i < all; i++) {
      const at = this.write++ & MASK;
      this.left[at] = samples[i * 2] / 32768;
      this.right[at] = samples[i * 2 + 1] / 32768;
    }
    const start = START + this.reserve - RESERVE;
    if (!this.playing) {
      if (this.write - this.read < start) return;
      this.playing = true;
      this.read = this.write - start;
      this.level = 0;
      this.restartWindow();
    } else if (this.write - this.read > MAX_FILL) {
      this.jumpFrom = this.read;
      this.jumpLeft = FADE;
      this.read = this.write - start;
      this.restartWindow();
    }
  }

  restartWindow() {
    this.trim = 0;
    this.lowest = Infinity;
    this.windowLeft = WINDOW;
  }

  /** Fills both channels; whatever the queue cannot cover fades to silence. */
  pull(outL, outR) {
    const n = outL.length;
    let i = 0;
    if (this.playing) {
      const ratio = this.baseRatio * (1 + this.trim);
      for (; i < n && this.write - this.read >= 3; i++) {
        let l = this.sample(this.left, this.read);
        let r = this.sample(this.right, this.read);
        if (this.jumpLeft > 0) {
          const old = this.jumpLeft-- / FADE;
          l += (this.sample(this.left, this.jumpFrom) - l) * old;
          r += (this.sample(this.right, this.jumpFrom) - r) * old;
          this.jumpFrom += ratio;
        }
        outL[i] = this.lastL = l * this.level;
        outR[i] = this.lastR = r * this.level;
        this.level = this.quiet ? Math.max(0, this.level - 1 / FADE) : Math.min(1, this.level + 1 / FADE);
        this.read += ratio;
      }
      if (i < n) {
        this.playing = false;
        if (!this.quiet) {
          this.underruns++;
          this.reserve = Math.min(this.reserve * 2, MAX_RESERVE);
        }
      }
      this.steer(n);
    }
    for (; i < n; i++) {
      this.lastL *= 0.97;
      this.lastR *= 0.97;
      outL[i] = this.lastL;
      outR[i] = this.lastR;
    }
  }

  /** Once per window, picks the speed that brings the lowest fill back to the reserve. */
  steer(n) {
    this.lowest = Math.min(this.lowest, this.write - this.read);
    this.windowLeft -= n;
    if (this.windowLeft > 0) return;
    const excess = this.lowest - this.reserve;
    this.restartWindow();
    if (Math.abs(excess) > RESERVE / 4) {
      this.trim = Math.max(-MAX_TRIM, Math.min(MAX_TRIM, excess / WINDOW));
    }
  }

  /** Cubic Hermite interpolation around a fractional position. */
  sample(channel, position) {
    const at = Math.floor(position);
    const f = position - at;
    const b = channel[at & MASK];
    if (f === 0) return b;
    const a = channel[(at - 1) & MASK];
    const c = channel[(at + 1) & MASK];
    const d = channel[(at + 2) & MASK];
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
}
