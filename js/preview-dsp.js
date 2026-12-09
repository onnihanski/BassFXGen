// "Listen" (#94): sample-by-sample effects that plain Web Audio nodes can't do
// well: a tracking octave down, a noise gate, a slow-attack swell and a simple
// pitch-following synth. Pure (no Web Audio), so node --test can check them;
// js/preview-worklet.js runs them in the browser's audio thread.
//
// They imitate the kind of effect, not Zoom's version. Times, thresholds and
// filter settings are GUESSES.

const dbToGain = (db) => 10 ** (db / 20);
// One-pole smoothing coefficient for a time constant in ms.
const coef = (ms, sr) => Math.exp(-1 / Math.max(1e-6, (ms / 1000) * sr));

// Peak follower: rises in attackMs, falls in releaseMs.
export class Envelope {
  constructor(sr, attackMs = 2, releaseMs = 80) {
    this.sr = sr;
    this.value = 0;
    this.set(attackMs, releaseMs);
  }
  set(attackMs, releaseMs) {
    this.a = coef(attackMs, this.sr);
    this.r = coef(releaseMs, this.sr);
  }
  next(x) {
    const v = Math.abs(x);
    const c = v > this.value ? this.a : this.r;
    this.value = c * this.value + (1 - c) * v;
    return this.value;
  }
}

// Finds the pitch of a single line of notes: low-pass the signal, then time
// the rising zero crossings (with some hysteresis so harmonics don't count).
export class PitchTracker {
  constructor(sr, { cutoffHz = 300 } = {}) {
    this.sr = sr;
    this.lp = Math.exp((-2 * Math.PI * cutoffHz) / sr);
    this.s1 = 0;
    this.s2 = 0;
    this.env = new Envelope(sr, 1, 60);
    this.high = false;
    this.sinceCross = 0;
    this.period = 0; // samples, 0 = no pitch yet
  }
  // Returns true on a rising crossing (one per cycle of the note).
  next(x) {
    this.s1 = this.lp * this.s1 + (1 - this.lp) * x;
    this.s2 = this.lp * this.s2 + (1 - this.lp) * this.s1;
    const y = this.s2;
    const h = 0.2 * this.env.next(y);
    this.sinceCross++;
    if (!this.high && y > h && h > 1e-5) {
      this.high = true;
      // 20 Hz .. 2 kHz counts as a pitch; anything else is a glitch.
      if (this.sinceCross > this.sr / 2000 && this.sinceCross < this.sr / 20) {
        this.period = this.period ? 0.7 * this.period + 0.3 * this.sinceCross : this.sinceCross;
      }
      this.sinceCross = 0;
      return true;
    }
    if (this.high && y < -h) this.high = false;
    return false;
  }
  get hz() {
    return this.period ? this.sr / this.period : 0;
  }
}

// Analog-style octaver: a flip-flop flips on every cycle of the note (one
// octave down) and a second one on every other flip (two octaves down). The
// square waves follow the playing level and are rounded off by a low-pass.
export class OctaveDivider {
  constructor(sr, { cutoffHz = 300 } = {}) {
    this.sr = sr;
    this.tracker = new PitchTracker(sr, { cutoffHz });
    this.env = new Envelope(sr, 3, 120);
    this.flip1 = 1;
    this.flip2 = 1;
    this.smooth1 = 0;
    this.smooth2 = 0;
    this.set({});
  }
  // sub1, sub2: levels of one and two octaves down; dry: the played note; toneHz: rounding.
  set({ sub1 = 1, sub2 = 0, dry = 1, toneHz = 500 }) {
    this.sub1 = sub1;
    this.sub2 = sub2;
    this.dry = dry;
    this.tone = Math.exp((-2 * Math.PI * toneHz) / this.sr);
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      if (this.tracker.next(x)) {
        this.flip1 = -this.flip1;
        if (this.flip1 > 0) this.flip2 = -this.flip2;
      }
      const e = this.env.next(x);
      this.smooth1 = this.tone * this.smooth1 + (1 - this.tone) * this.flip1 * e;
      this.smooth2 = this.tone * this.smooth2 + (1 - this.tone) * this.flip2 * e;
      output[i] = this.dry * x + 1.4 * (this.sub1 * this.smooth1 + this.sub2 * this.smooth2);
    }
  }
}

// Noise gate: closes when the playing falls under the threshold.
export class Gate {
  constructor(sr) {
    this.sr = sr;
    this.env = new Envelope(sr, 1, 30);
    this.gain = 1;
    this.set({});
  }
  set({ thresholdDb = -50, releaseMs = 80 }) {
    this.threshold = dbToGain(thresholdDb);
    this.open = coef(2, this.sr);
    this.close = coef(releaseMs, this.sr);
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      const target = this.env.next(input[i]) > this.threshold ? 1 : 0;
      const c = target > this.gain ? this.open : this.close;
      this.gain = c * this.gain + (1 - c) * target;
      output[i] = input[i] * this.gain;
    }
  }
}

// Slow attack (violin-like swell): every new note fades in over attackMs.
// A note is new when the quick level jumps well above the slow level.
export class Swell {
  constructor(sr) {
    this.sr = sr;
    this.fast = new Envelope(sr, 1, 20);
    this.slow = new Envelope(sr, 40, 200);
    this.ramp = 1;
    this.armed = true;
    this.set({});
  }
  set({ attackMs = 300, curve = 2 }) {
    this.step = 1 / Math.max(1, (attackMs / 1000) * this.sr);
    this.curve = curve;
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      const f = this.fast.next(input[i]);
      const s = this.slow.next(input[i]);
      if (this.armed && f > 1e-3 && f > 2 * s) {
        this.ramp = 0;
        this.armed = false;
      }
      if (f < 1.3 * s) this.armed = true;
      this.ramp = Math.min(1, this.ramp + this.step);
      output[i] = input[i] * this.ramp ** this.curve;
    }
  }
}

// Pitch-following synth: a saw or square wave at the played pitch (moved by
// `octave`), through a resonant low-pass that opens with the playing level.
export class MonoSynth {
  constructor(sr, { cutoffHz = 300 } = {}) {
    this.sr = sr;
    this.tracker = new PitchTracker(sr, { cutoffHz });
    this.env = new Envelope(sr, 3, 150);
    this.phase = 0;
    this.hz = 0;
    this.low = 0;
    this.band = 0;
    this.set({});
  }
  set({ wave = 'saw', octave = 0, baseHz = 200, rangeHz = 2500, reso = 0.5, wet = 1, dry = 0 }) {
    this.wave = wave;
    this.octave = octave;
    this.baseHz = baseHz;
    this.rangeHz = rangeHz;
    this.damp = 2 - 1.9 * Math.min(1, Math.max(0, reso)); // state-variable filter damping
    this.wet = wet;
    this.dry = dry;
  }
  process(input, output) {
    const glide = coef(5, this.sr);
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      this.tracker.next(x);
      const e = this.env.next(x);
      const target = this.tracker.hz * 2 ** this.octave;
      if (target) this.hz = this.hz ? glide * this.hz + (1 - glide) * target : target;
      this.phase = (this.phase + this.hz / this.sr) % 1;
      const osc = this.wave === 'square' ? (this.phase < 0.5 ? 1 : -1) : 2 * this.phase - 1;
      // Chamberlin state-variable filter; cutoff follows the playing level.
      const fc = Math.min(this.sr / 6, this.baseHz + this.rangeHz * Math.min(1, e * 4));
      const f = 2 * Math.sin((Math.PI * fc) / this.sr);
      const high = osc - this.low - this.damp * this.band;
      this.band += f * high;
      this.low += f * this.band;
      output[i] = this.dry * x + this.wet * this.low * e * 1.5;
    }
  }
}

// The processors the worklet can run, by name.
export const DSP = {
  octave: OctaveDivider,
  gate: Gate,
  swell: Swell,
  synth: MonoSynth,
};
