/* Blood Count — takes the sound that the core makes to the speakers.
 *
 * Browsers want a click or a key before they play anything, so nothing is set up until `unlock()`. The AudioWorklet
 * is there only on https and localhost; elsewhere the older ScriptProcessor does the same job.
 */

import { AudioFifo, SOURCE_RATE } from './audio-fifo.js';

export class Sound {
  constructor() {
    this.context = null;
    this.node = null; // the worklet's node, once it runs
    this.fifo = null; // the queue of the fallback; the worklet has its own
    this.isQuiet = false;
  }

  /** What the browser test looks at. */
  get state() {
    if (!this.context) return 'locked';
    return `${this.context.state}:${this.node ? 'worklet' : this.fifo ? 'script' : 'none'}`;
  }

  /** Call it from a click, a touch or a key. */
  unlock() {
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      return;
    }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    try {
      this.context = new Context({ sampleRate: SOURCE_RATE, latencyHint: 'interactive' });
    } catch {
      this.context = new Context(); // this device cannot run at the game's rate; the queue resamples
    }
    this.start().catch((error) => console.warn('No sound:', error));
  }

  async start() {
    const { context } = this;
    if (context.audioWorklet) {
      try {
        await context.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
        const node = new AudioWorkletNode(context, 'blood-count', { numberOfInputs: 0, outputChannelCount: [2] });
        node.connect(context.destination);
        this.node = node;
        this.setQuiet(this.isQuiet);
        return;
      } catch (error) {
        console.warn('AudioWorklet failed, using ScriptProcessor:', error);
      }
    }
    const node = context.createScriptProcessor(1024, 0, 2);
    this.fifo = new AudioFifo(context.sampleRate);
    this.fifo.quiet = this.isQuiet;
    node.onaudioprocess = ({ outputBuffer: out }) => this.fifo.pull(out.getChannelData(0), out.getChannelData(1));
    node.connect(context.destination);
  }

  /** One tick of interleaved stereo samples, as a view of the core's memory. */
  push(samples) {
    if (this.node) {
      const copy = samples.slice();
      this.node.port.postMessage(copy, [copy.buffer]);
    } else {
      this.fifo?.push(samples);
    }
  }

  /** Silence while the player is away. The game's own sound setting is another matter. */
  setQuiet(isQuiet) {
    this.isQuiet = isQuiet;
    this.node?.port.postMessage(isQuiet);
    if (this.fifo) this.fifo.quiet = isQuiet;
  }
}
