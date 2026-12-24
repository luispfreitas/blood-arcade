/* Sappers: the way of the samples from the core to the speakers.
 *
 * Browsers only play sound after a key, a click or a touch, so unlock() has to be called from one. Where there is no
 * AudioWorklet, an old ScriptProcessor does the same with the same buffer.
 */

import { AudioFifo, SOURCE_RATE } from './audio-fifo.js';

const WORKLET = new URL('./audio-worklet.js', import.meta.url).href;
const MOST_WAITING = 12; // ticks kept while the worklet loads

export class Sound {
  constructor() {
    this.context = null;
    this.node = null; // once it can play
    this.fifo = null; // only without a worklet
    this.waiting = [];
    this.isQuiet = false;
  }

  /** What the browser test looks at: locked, suspended, running, or none. */
  get state() {
    if (!this.context) return 'locked';
    return this.node ? this.context.state : 'none';
  }

  unlock() {
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      return;
    }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    try { this.context = new Context({ sampleRate: SOURCE_RATE, latencyHint: 'interactive' }); } catch { this.context = new Context(); }
    this.context.resume().catch(() => {});
    this.connect();
  }

  async connect() {
    const { context } = this;
    let node;
    try {
      await context.audioWorklet.addModule(WORKLET);
      node = new AudioWorkletNode(context, 'sappers-audio', { numberOfInputs: 0, outputChannelCount: [2] });
    } catch {
      if (!context.createScriptProcessor) return;
      const fifo = new AudioFifo(context.sampleRate);
      node = context.createScriptProcessor(1024, 1, 2);
      node.onaudioprocess = ({ outputBuffer: out }) => fifo.pull(out.getChannelData(0), out.getChannelData(1));
      this.fifo = fifo;
    }
    node.connect(context.destination);
    this.node = node;
    this.setQuiet(this.isQuiet);
    for (const samples of this.waiting.splice(0)) this.push(samples);
  }

  /** Takes over one tick's samples. */
  push(samples) {
    if (!this.context) return;
    if (!this.node) {
      this.waiting.push(samples);
      if (this.waiting.length > MOST_WAITING) this.waiting.shift();
    } else if (this.fifo) this.fifo.push(samples);
    else this.node.port.postMessage(samples, [samples.buffer]);
  }

  /** Silence while the player is away. That is not the same as sound off, which is up to the player. */
  setQuiet(isQuiet) {
    this.isQuiet = isQuiet;
    if (this.fifo) this.fifo.quiet = isQuiet;
    else this.node?.port.postMessage(isQuiet);
  }
}
