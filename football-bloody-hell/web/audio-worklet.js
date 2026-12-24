/* Football: Bloody Hell! — AudioWorklet processor "fbh-audio".
 *
 * The shell posts one interleaved stereo Int16Array (L, R, L, R, ...) per game tick, synthesised by
 * the Blood core at 32768 Hz. AudioFifo turns that uneven stream into continuous sound. A boolean sets
 * AudioFifo's `quiet` instead.
 */

import { AudioFifo } from './audio-fifo.js';

class FBHAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.fifo = new AudioFifo(sampleRate);
    this.port.onmessage = ({ data }) => {
      if (data instanceof Int16Array) this.fifo.push(data);
      else this.fifo.quiet = data;
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (out && out.length > 1) this.fifo.pull(out[0], out[1]);
    return true;
  }
}

registerProcessor('fbh-audio', FBHAudioProcessor);
