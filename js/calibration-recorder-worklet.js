// AudioWorklet for the calibration page: records the input from a given audio
// frame, so a recording lines up with a sound scheduled at a known time.
// Messages in: { id, startFrame (null = now), length }. Out: { id, samples }.
// The channels are averaged (the pedal sends the same signal on both for most effects).

class CalibrationRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.jobs = [];
    this.port.onmessage = (event) => {
      const { id, startFrame, length } = event.data;
      this.jobs.push({ id, start: startFrame ?? currentFrame, samples: new Float32Array(length), filled: 0 });
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const frames = outputs[0]?.[0]?.length ?? 128;
    if (this.jobs.length > 0 && input && input.length > 0) {
      for (const job of this.jobs) {
        for (let i = 0; i < frames; i++) {
          const index = currentFrame + i - job.start;
          if (index < 0 || index >= job.samples.length) continue;
          let sum = 0;
          for (const channel of input) sum += channel[i];
          job.samples[index] = sum / input.length;
          job.filled = Math.max(job.filled, index + 1);
        }
      }
      const done = this.jobs.filter((job) => job.filled >= job.samples.length);
      for (const job of done) this.port.postMessage({ id: job.id, samples: job.samples }, [job.samples.buffer]);
      this.jobs = this.jobs.filter((job) => job.filled < job.samples.length);
    }
    // Silence out: the node is only connected so the browser keeps running it.
    return true;
  }
}

registerProcessor('calibration-recorder', CalibrationRecorder);
