/* Football: Bloody Hell! — AudioWorklet processor "fbh-audio" (no imports).
 *
 * The shell posts freshly copied interleaved stereo Int16Array chunks (L, R, L, R, ...)
 * synthesised by the Blood core at 32768 Hz. This processor owns them in a bounded FIFO
 * and renders float32 stereo to its single output.
 *
 *  - Latency cap: MAX_FRAMES = 16384 stereo frames = 0.5 s at 32768 Hz. When a push would
 *    overrun the cap, the OLDEST queued audio is dropped (fresh audio wins, no drift).
 *  - Underrun: missing audio is zero-filled (never stalls, never throws).
 *  - Declick: a short fade-in is applied only when audio resumes after silence, and a short
 *    fade-out only over the final frames before an impending underrun. Steady-state chunks
 *    are passed through untouched so continuous tones are not modulated.
 *  - Rate safety: processorOptions { sourceRate, targetRate } drive linear resampling from
 *    the core's 32768 Hz to the real AudioContext rate (ratio 1 when the context honoured it).
 *  - Transfer/detach safety: every incoming chunk is copied into a private buffer; detached or
 *    malformed messages are ignored.
 */

const SOURCE_RATE = 32768;
const MAX_FRAMES = 16384; // 0.5 s backpressure cap (stereo frames); oldest audio is dropped first
const RAMP_FRAMES = 24; // ~0.73 ms declick ramp

class FBHAudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // The shell passes { sourceRate: 32768, targetRate: ctx.sampleRate }. If the AudioContext
    // refused 32768 Hz, targetRate differs and we resample linearly so pitch stays correct.
    const po = (options && options.processorOptions) || {};
    const globalRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : SOURCE_RATE;
    const sourceRate = Number(po.sourceRate) > 0 ? Number(po.sourceRate) : SOURCE_RATE;
    const targetRate = Number(po.targetRate) > 0 ? Number(po.targetRate) : globalRate;
    this.sourceRate = sourceRate;
    this.targetRate = targetRate;
    this.ratio = sourceRate / targetRate; // source frames consumed per output frame
    this.queue = []; // [{ data: Int16Array, frames: number }], queue[0] is the head chunk
    this.headPos = 0; // fractional source-frame position inside queue[0]
    this.frames = 0; // sum of full chunk sizes in the queue; unconsumed = frames - headPos
    this.silent = true; // last render ended in silence -> fade the next audio in
    this.underruns = 0;
    this.droppedFrames = 0;
    this.port.onmessage = (event) => this.push(event.data);
    this.port.postMessage({
      type: 'ready',
      sourceRate: this.sourceRate,
      targetRate: this.targetRate,
      ratio: this.ratio,
      maxFrames: MAX_FRAMES,
    });
  }

  /** Accept { type: 'samples', samples: Int16Array | ArrayBuffer }, a bare view or a bare buffer. */
  push(message) {
    let src = null;
    if (message && typeof message === 'object') {
      src = message.samples !== undefined ? message.samples : message;
    }
    if (!src) return;

    let data = null;
    try {
      if (src instanceof Int16Array) {
        if (src.length < 2) return; // empty or detached
        data = new Int16Array(src); // private copy: robust if the sender reuses/detaches its buffer
      } else if (src instanceof ArrayBuffer) {
        if (src.byteLength < 4) return;
        data = new Int16Array(src.slice(0));
      } else {
        return;
      }
    } catch (err) {
      return; // detached buffer or hostile input
    }

    let frames = data.length >> 1;
    if (frames <= 0) return;

    // Overrun: drop the oldest audio until the new chunk fits inside the latency cap.
    // Invariant: this.frames = sum of the full sizes of all queued chunks, so the unconsumed
    // amount is (this.frames - this.headPos) because only the head chunk can be partially played.
    while (this.queue.length > 0 && this.frames - this.headPos + frames > MAX_FRAMES) {
      const old = this.queue.shift(); // always the head chunk, positioned at this.headPos
      this.droppedFrames += Math.max(0, old.frames - Math.floor(this.headPos));
      this.frames -= old.frames;
      this.headPos = 0;
      // A partially consumed head was dropped mid-chunk: fade back in when audio resumes.
      this.silent = true;
    }
    if (frames > MAX_FRAMES) {
      // Single oversized chunk: keep only its newest frames.
      data = data.subarray((frames - MAX_FRAMES) * 2);
      frames = MAX_FRAMES;
      this.silent = true;
    }
    this.queue.push({ data, frames });
    this.frames += frames;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const left = out[0];
    const right = out.length > 1 ? out[1] : null;
    const n = left.length;
    left.fill(0);
    if (right) right.fill(0);

    if (this.queue.length === 0) {
      this.silent = true;
      return true;
    }

    const ratio = this.ratio;
    let fadeIn = this.silent ? RAMP_FRAMES : 0;
    const remainingSource = Math.max(0, this.frames - this.headPos);
    const availOut = Math.floor(remainingSource / ratio);
    // Only fade out when the queue cannot cover this quantum plus a ramp; i.e. an underrun looms.
    const fadeOutStart = availOut <= n + RAMP_FRAMES ? Math.max(0, availOut - RAMP_FRAMES) : Infinity;
    let produced = 0;

    for (let i = 0; i < n; i++) {
      const head = this.queue[0];
      if (!head) break;
      const pos = this.headPos;
      if (pos >= head.frames) {
        // Defensive: consume an exhausted head chunk.
        this.frames -= head.frames;
        this.queue.shift();
        this.headPos = 0;
        continue;
      }

      const d = head.data;
      let sL;
      let sR;
      if (ratio === 1) {
        const idx = (pos | 0) * 2;
        sL = d[idx];
        sR = d[idx + 1];
      } else {
        const f0 = Math.floor(pos);
        const frac = pos - f0;
        const i0 = f0 * 2;
        const i1 = Math.min(f0 + 1, head.frames - 1) * 2;
        sL = d[i0] + (d[i1] - d[i0]) * frac;
        sR = d[i0 + 1] + (d[i1 + 1] - d[i0 + 1]) * frac;
      }

      let gain = 1;
      if (fadeIn > 0) {
        gain *= 1 - fadeIn / (RAMP_FRAMES + 1);
        fadeIn--;
      }
      if (i >= fadeOutStart) {
        gain *= Math.max(0, (availOut - i - 1) / RAMP_FRAMES);
      }

      const k = gain / 32768;
      left[i] = sL * k;
      if (right) right[i] = sR * k;
      produced++;

      const next = pos + ratio;
      if (next >= head.frames) {
        this.frames -= head.frames;
        this.queue.shift();
        this.headPos = 0;
      } else {
        this.headPos = next;
      }
    }

    if (produced < n) {
      this.silent = true;
      this.underruns++;
    } else {
      this.silent = false;
    }
    if (this.queue.length === 0) {
      this.frames = 0;
      this.headPos = 0;
    } else if (this.frames < 0) {
      this.frames = 0;
    }
    return true;
  }
}

registerProcessor('fbh-audio', FBHAudioProcessor);
