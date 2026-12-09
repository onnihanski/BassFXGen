// AudioWorklet for Listen takes (#115): passes recorded audio to the page in
// chunks of about half a second. Messages in: 'start', 'stop'.
// Out: { chunk: [Float32Array per channel] } and, after 'stop', { done: true }.

class TakeRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.parts = [];
    this.frames = 0;
    this.port.onmessage = (event) => {
      if (event.data === 'start') {
        this.recording = true;
        this.parts = [];
        this.frames = 0;
      } else if (event.data === 'stop') {
        this.flush();
        this.recording = false;
        this.port.postMessage({ done: true });
      }
    };
  }

  flush() {
    if (!this.frames) return;
    const channels = this.parts[0].length;
    const chunk = Array.from({ length: channels }, () => new Float32Array(this.frames));
    let pos = 0;
    for (const part of this.parts) {
      for (let c = 0; c < channels; c++) chunk[c].set(part[c], pos);
      pos += part[0].length;
    }
    this.port.postMessage({ chunk }, chunk.map((c) => c.buffer));
    this.parts = [];
    this.frames = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (this.recording) {
      const frames = input?.[0]?.length ?? 128;
      // Nothing connected yet: record silence, so the take keeps its timing.
      const part = [0, 1].map((c) => (input?.[c] ?? input?.[0] ? new Float32Array(input[c] ?? input[0]) : new Float32Array(frames)));
      this.parts.push(part);
      this.frames += frames;
      if (this.frames >= sampleRate / 2) this.flush();
    }
    return true;
  }
}

registerProcessor('take-recorder', TakeRecorder);
