// "Listen" (#94): runs the sample-by-sample effects of js/preview-dsp.js in
// the browser's audio thread. One node per effect; its plan arrives as
// processorOptions and later changes as port messages.

import { DSP } from './preview-dsp.js';

class BfxProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { kind, cutoffHz, params } = options.processorOptions;
    this.dsp = new DSP[kind](sampleRate, { cutoffHz });
    this.dsp.set(params ?? {});
    this.port.onmessage = (event) => this.dsp.set(event.data);
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0][0];
    if (input) this.dsp.process(input, output);
    else output.fill(0);
    // Same sound on every output channel (the node is mono in).
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(output);
    return true;
  }
}

registerProcessor('bfx-dsp', BfxProcessor);
