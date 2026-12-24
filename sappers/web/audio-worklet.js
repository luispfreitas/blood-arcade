/* Sappers: plays the sound on the audio thread.
 *
 * The page posts one interleaved stereo Int16Array per tick, made by the Blood core at 32768 Hz. AudioFifo turns that
 * uneven stream into steady sound. A boolean sets its `quiet` instead.
 */

import { AudioFifo } from './audio-fifo.js';

class SappersAudio extends AudioWorkletProcessor {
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

registerProcessor('sappers-audio', SappersAudio);
