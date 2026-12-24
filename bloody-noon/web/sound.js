/* Bloody Noon — carries the core's sound to the speakers.
 *
 * An AudioWorklet plays it, or a ScriptProcessor where there is none (pages that are not on https or localhost).
 * Browsers want a gesture before a page makes a sound, so nothing starts until unlock() is called from one.
 */

import { AudioFifo, SOURCE_RATE } from './audio-fifo.js';

const WORKLET = new URL('./audio-worklet.js', import.meta.url).href;
const LOADING_TICKS = 12; // sound kept while the worklet loads

export class Speakers {
  constructor() {
    this.context = null;
    this.deliver = null; // (samples) => void, once there is something that plays
    this.waiting = [];
    this.hush = () => {};
    this.quiet = false;
  }

  /** Whether sound has been allowed. Until then the page need not make any. */
  get isOpen() {
    return this.context !== null;
  }

  /** Call it from a key, a click or a touch: every time, because a browser may have put the sound to sleep. */
  unlock() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try { this.context = new Context({ sampleRate: SOURCE_RATE, latencyHint: 'interactive' }); } catch { this.context = new Context(); }
      this.start();
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  async start() {
    try {
      await this.context.audioWorklet.addModule(WORKLET);
      const node = new AudioWorkletNode(this.context, 'noon-audio', { numberOfInputs: 0, outputChannelCount: [2] });
      node.onprocessorerror = () => {
        node.disconnect();
        this.startWithoutWorklet();
      };
      node.connect(this.context.destination);
      this.deliver = (samples) => node.port.postMessage(samples, [samples.buffer]);
      this.hush = (quiet) => node.port.postMessage(quiet);
    } catch {
      this.startWithoutWorklet();
    }
    this.setQuiet(this.quiet);
    for (const samples of this.waiting.splice(0)) this.deliver(samples);
  }

  startWithoutWorklet() {
    const node = this.context.createScriptProcessor(1024, 0, 2);
    const fifo = new AudioFifo(this.context.sampleRate);
    node.onaudioprocess = ({ outputBuffer }) => fifo.pull(outputBuffer.getChannelData(0), outputBuffer.getChannelData(1));
    node.connect(this.context.destination);
    this.deliver = (samples) => fifo.push(samples);
    this.hush = (quiet) => { fifo.quiet = quiet; };
  }

  /** One tick of sound, which now belongs to the speakers. */
  push(samples) {
    if (this.deliver) this.deliver(samples);
    else if (this.waiting.push(samples) > LOADING_TICKS) this.waiting.shift();
  }

  /** Silent while the player is away or has turned the sound off, with a short fade both ways. */
  setQuiet(quiet) {
    this.quiet = quiet;
    this.hush(quiet);
  }
}
