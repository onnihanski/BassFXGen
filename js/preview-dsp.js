// "Listen" (#94): sample-by-sample effects that plain Web Audio nodes can't do
// well: a tracking octave down, a noise gate, a slow-attack swell, moving
// filters, a note-following pitch shifter and a simple synth. Pure (no Web Audio),
// so node --test can check them; js/preview-worklet.js runs them in the browser's
// audio thread.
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

// Octaver. A flip-flop flips on every cycle of the note (one octave down) and a
// second one on every other flip (two octaves down) (#182).
// style 'analog' (BASS ANALOG OCTAVER): as in the Boss OC-2 type circuit (Valve
//   Wizard's U-Boat write-up): the flip-flops switch the polarity of the
//   low-passed input, so the sub keeps the note's own shape and dynamics. MOD
//   (Zoom: "how much the octave below sound is modulated") is a slow chorus on
//   the sub; its rate and depth are GUESSES. Below minHz the sub drops out: one
//   user report says the pedal's analog octaver doesn't track at or below low E
//   (GUESS from that report).
// style 'clean' (BASS OCTAVER): rounded square waves that follow the playing
//   level, with Zoom's LO and HI knobs as low and high shelves (5 = flat, GUESS).
export class OctaveDivider {
  constructor(sr, { cutoffHz = 300 } = {}) {
    this.sr = sr;
    this.tracker = new PitchTracker(sr, { cutoffHz });
    this.env = new Envelope(sr, 3, 120);
    this.flip1 = 1;
    this.flip2 = 1;
    this.smooth1 = 0;
    this.smooth2 = 0;
    this.in1 = 0;
    this.in2 = 0;
    this.on = 0; // sub level while the tracker holds a usable pitch
    this.onCoef = coef(15, sr);
    this.lpIn = Math.exp((-2 * Math.PI * 1000) / sr); // the input filter before the switch
    this.buf = new Float32Array(Math.ceil(sr * 0.03));
    this.w = 0;
    this.phase = 0;
    this.lo = 0;
    this.hi = 0;
    this.loC = Math.exp((-2 * Math.PI * 150) / sr);
    this.hiC = Math.exp((-2 * Math.PI * 2000) / sr);
    this.set({});
  }
  // sub1, sub2: levels of one and two octaves down; dry: the played note; toneHz: rounding.
  set({ sub1 = 1, sub2 = 0, dry = 1, toneHz = 500, style = 'clean', minHz = 0, mod = 0, loDb = 0, hiDb = 0 }) {
    this.sub1 = sub1;
    this.sub2 = sub2;
    this.dry = dry;
    this.tone = Math.exp((-2 * Math.PI * toneHz) / this.sr);
    this.style = style;
    this.minHz = minHz;
    this.mod = mod;
    this.loGain = dbToGain(loDb) - 1;
    this.hiGain = dbToGain(hiDb) - 1;
  }
  // The sub through a slow modulated delay (MOD), mixed with itself.
  chorus(x) {
    const n = this.buf.length;
    this.buf[this.w] = x;
    this.phase += (2 * Math.PI * 0.7) / this.sr;
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
    const d = (0.008 + 0.006 * this.mod * Math.sin(this.phase)) * this.sr;
    let r = this.w - d;
    while (r < 0) r += n;
    const i = Math.floor(r);
    const f = r - i;
    const y = this.buf[i] * (1 - f) + this.buf[(i + 1) % n] * f;
    this.w = (this.w + 1) % n;
    return x * (1 - 0.5 * this.mod) + y * 0.5 * this.mod;
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      if (this.tracker.next(x)) {
        this.flip1 = -this.flip1;
        if (this.flip1 > 0) this.flip2 = -this.flip2;
      }
      const hz = this.tracker.hz;
      const target = hz > 0 && hz >= this.minHz ? 1 : 0;
      this.on = this.onCoef * this.on + (1 - this.onCoef) * target;
      let sub;
      if (this.style === 'analog') {
        this.in1 = this.lpIn * this.in1 + (1 - this.lpIn) * x;
        this.in2 = this.lpIn * this.in2 + (1 - this.lpIn) * this.in1;
        const v = this.in2;
        this.smooth1 = this.tone * this.smooth1 + (1 - this.tone) * this.flip1 * v;
        this.smooth2 = this.tone * this.smooth2 + (1 - this.tone) * this.flip2 * v;
        sub = 2 * (this.sub1 * this.smooth1 + this.sub2 * this.smooth2) * this.on;
        if (this.mod > 0) sub = this.chorus(sub);
      } else {
        const e = this.env.next(x);
        this.smooth1 = this.tone * this.smooth1 + (1 - this.tone) * this.flip1 * e;
        this.smooth2 = this.tone * this.smooth2 + (1 - this.tone) * this.flip2 * e;
        sub = 1.4 * (this.sub1 * this.smooth1 + this.sub2 * this.smooth2) * this.on;
      }
      let y = this.dry * x + sub;
      if (this.loGain || this.hiGain) {
        this.lo = this.loC * this.lo + (1 - this.loC) * y;
        this.hi = this.hiC * this.hi + (1 - this.hiC) * y;
        y += this.loGain * this.lo + this.hiGain * (y - this.hi);
      }
      output[i] = y;
    }
  }
}

// Pitch shifter for single notes (#186). It reads the last moments of the sound
// faster or slower than they came in; when it runs out of room it jumps back or
// ahead by whole cycles of the note, found by comparing the sound with itself
// (the well-known WSOLA idea), so the seams line up and the note stays in tune.
// About 20 ms late on average. Chords have no single cycle to line up: those use
// the Signalsmith Stretch library (js/preview-audio.js).
export class MonoShifter {
  constructor(sr) {
    this.sr = sr;
    this.level = new Envelope(sr, 1, 60);
    this.note = null; // the pitch class the harmony follows now
    this.heard = null; // a new one, waiting to be sure
    this.agreed = 0;
    this.minLag = Math.round(0.006 * sr);
    this.maxLag = Math.round(0.042 * sr); // a bit over one cycle of 24 Hz
    this.compare = Math.round(0.03 * sr); // how much sound each comparison looks at
    this.stride = Math.max(1, Math.round(sr / 8000)); // coarse search first
    let n = 1;
    while (n < sr * 0.25) n *= 2;
    this.buf = new Float32Array(n);
    this.mask = n - 1;
    this.w = 0;
    this.fade = 0; // samples left of the current cross-fade
    this.fadeLength = 1;
    this.delay = this.maxLag;
    this.from = this.delay; // the tap being faded out
    this.set({});
  }
  // harmony { root, minor, steps }: the shift follows the played note in a scale (#188);
  // semitones is used until a note is recognised.
  set({ semitones = 0, harmony = null }) {
    this.semitones = semitones;
    this.harmony = harmony;
    this.tune();
  }
  tune() {
    const semis = this.harmony && this.note !== null ? scaleShift(this.note, this.harmony) : this.semitones;
    this.ratio = 2 ** (semis / 12);
  }
  // Every 10 ms: which note is this? A new one counts when two looks in a row agree.
  follow(x) {
    const loud = this.level.next(x) > 0.004;
    if (this.w % Math.round(0.01 * this.sr) || !loud) return;
    const period = this.findPeriod();
    if (!period) return;
    const pitch = 69 + 12 * Math.log2(this.sr / period / 440);
    const near = Math.round(pitch);
    if (Math.abs(pitch - near) > 0.4) return; // between two notes: a slide or a bend
    const pc = ((near % 12) + 12) % 12;
    this.agreed = pc === this.heard ? this.agreed + 1 : 1;
    this.heard = pc;
    if (this.agreed >= 2 && pc !== this.note) {
      this.note = pc;
      this.tune();
    }
  }
  // The length of one cycle in samples, or 0 when the sound doesn't repeat (28 to 700 Hz).
  findPeriod() {
    const step = this.stride;
    const lo = Math.floor(this.sr / 700 / step);
    const hi = Math.ceil(this.maxLag / step);
    const scores = (this.scores ??= new Float32Array(hi + 1));
    let top = 0;
    for (let i = lo; i <= hi; i++) {
      scores[i] = this.likeness(this.w, this.w - i * step, step);
      // The falling start is the sound being like itself, not a repeat.
      if (i > lo && scores[i] > top && scores[i] >= scores[i - 1]) top = scores[i];
    }
    if (top < 0.8) return 0;
    // Two or three cycles match as well as one: take the first good match.
    let first = 0;
    for (let i = lo + 1; i < hi && !first; i++) {
      if (scores[i] > top - 0.06 && scores[i] >= scores[i - 1] && scores[i] >= scores[i + 1]) first = i * step;
    }
    if (!first) return 0;
    // Measure finely over one cycle, then over as many as fit, for accuracy.
    const fine = (about, reach) => {
      let best = about;
      let score = -Infinity;
      for (let lag = about - reach; lag <= about + reach; lag++) {
        const v = this.likeness(this.w, this.w - lag, step);
        if (v > score) { score = v; best = lag; }
      }
      return best;
    };
    let period = fine(first, step);
    for (let n = 2; n * period <= this.maxLag; n *= 2) period = fine(Math.round(n * period), n) / n;
    return period;
  }
  read(delay) {
    const at = this.w - delay;
    const i = Math.floor(at);
    const f = at - i;
    const a = this.buf[i & this.mask];
    return a + f * (this.buf[(i + 1) & this.mask] - a);
  }
  // How alike the sound just before two points is (1 = the same).
  likeness(a, b, step) {
    let ab = 0;
    let aa = 1e-9;
    let bb = 1e-9;
    for (let j = 0; j < this.compare; j += step) {
      const x = this.buf[(a - j) & this.mask];
      const y = this.buf[(b - j) & this.mask];
      ab += x * y;
      aa += x * x;
      bb += y * y;
    }
    return ab / Math.sqrt(aa * bb);
  }
  // The jump that lands on the most similar spot. sign: +1 ahead, -1 back.
  bestLag(sign) {
    const at = Math.round(this.w - this.delay);
    let best = this.minLag;
    let score = -Infinity;
    for (let lag = this.minLag; lag <= this.maxLag; lag += this.stride) {
      const v = this.likeness(at, at + sign * lag, this.stride);
      if (v > score) { score = v; best = lag; }
    }
    const centre = best;
    for (let lag = centre - this.stride + 1; lag < centre + this.stride; lag++) {
      const v = this.likeness(at, at + sign * lag, this.stride);
      if (v > score) { score = v; best = lag; }
    }
    return best;
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      if (this.harmony) this.follow(input[i]);
      const drift = 1 - this.ratio; // how the delay changes per sample
      const speed = Math.abs(drift);
      this.buf[this.w & this.mask] = input[i];
      if (this.fade <= 0 && speed > 1e-6) {
        const length = Math.round(Math.min(0.008 * this.sr, (0.5 * this.minLag) / speed));
        const ahead = drift > 0 && this.delay >= this.maxLag + 2;
        const back = drift < 0 && this.delay <= length * speed + 3;
        if (ahead || back) {
          const lag = this.bestLag(ahead ? 1 : -1);
          this.from = this.delay;
          this.delay += ahead ? -lag : lag;
          this.fade = length;
          this.fadeLength = length;
        }
      }
      let y = this.read(this.delay);
      if (this.fade > 0) {
        const g = this.fade / this.fadeLength;
        y += g * (this.read(this.from) - y);
        this.from += drift;
        this.fade--;
      }
      this.delay = Math.min(this.mask - this.compare - this.maxLag, Math.max(1, this.delay + drift));
      output[i] = y;
      this.w++;
    }
  }
}

// How far a harmony lies from a played note, in semitones (#188). note and root are
// pitch classes (0 = C); steps counts scale steps (2 = a third up, -2 = a third down).
// Notes outside the scale take the shift of the scale note just below them (GUESS).
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
export function scaleShift(note, { root = 0, minor = false, steps = 0 }) {
  const scale = minor ? MINOR : MAJOR;
  const above = (((note - root) % 12) + 12) % 12;
  let degree = 6;
  while (scale[degree] > above) degree--;
  const to = degree + steps;
  return scale[((to % 7) + 7) % 7] + 12 * Math.floor(to / 7) - scale[degree];
}

// A filter that moves with the playing or by itself (#188): envelope filters, auto-wahs,
// sequence and LFO filters. The cutoff moves in octaves, not Hz, so a sweep sounds even.
// source 'env': playing level x sense opens it, levelling off at the top of the sweep.
// source 'lfo': wave 'sine', 'tri', 'sawup', 'sawdown', 'steps' (a list of 0..1), 'random'.
// The filter is the usual trapezoidal state-variable one, stable while it moves.
export class SweepFilter {
  constructor(sr) {
    this.sr = sr;
    this.env = new Envelope(sr);
    this.ic = new Float64Array(6); // three filters, two memories each
    this.phase = 0;
    this.step = 0;
    this.seed = 1;
    this.rand = 0.5;
    this.move = 0;
    this.tick = 0;
    this.g = 0;
    this.set({});
  }
  set({ source = 'env', type = 'lowpass', poles = 2, base = 110, octaves = 4, down = false, sense = 3, attackMs = 8, releaseMs = 160, wave = 'sine', steps = null, rate = 2, glideMs = 3, q = 2, formant = 0 }) {
    Object.assign(this, { source, type, poles, base, octaves, down, sense, wave, steps, rate, q, formant });
    this.env.set(attackMs, releaseMs);
    this.glide = coef(glideMs, this.sr);
  }
  wander() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }
  // Where the sweep is, 0..1.
  position(x) {
    if (this.source === 'env') return 1 - Math.exp(-this.sense * this.env.next(x));
    this.phase += this.rate / this.sr;
    if (this.phase >= 1) {
      this.phase -= 1;
      this.step++;
      this.rand = this.wander();
    }
    const u = this.phase;
    let to;
    if (this.wave === 'steps' && this.steps?.length) to = this.steps[this.step % this.steps.length];
    else if (this.wave === 'random') to = this.rand;
    else if (this.wave === 'tri') to = 1 - Math.abs(2 * u - 1);
    else if (this.wave === 'sawup') to = u;
    else if (this.wave === 'sawdown') to = 1 - u;
    else to = 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
    this.move = this.glide * this.move + (1 - this.glide) * to;
    return this.move;
  }
  // One state-variable filter; n picks its memories.
  filter(x, n, g, k) {
    const ic = this.ic;
    const a1 = 1 / (1 + g * (g + k));
    const v3 = x - ic[n + 1];
    const v1 = a1 * ic[n] + a1 * g * v3;
    const v2 = ic[n + 1] + g * v1;
    ic[n] = 2 * v1 - ic[n];
    ic[n + 1] = 2 * v2 - ic[n + 1];
    if (this.type === 'lowpass') return v2;
    if (this.type === 'highpass') return x - k * v1 - v2;
    return k * v1; // band-pass, as loud as the input at its peak
  }
  process(input, output) {
    const k = 1 / this.q;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const at = this.position(x);
      if (this.tick++ % 8 === 0) {
        const f = this.base * 2 ** (this.octaves * (this.down ? 1 - at : at));
        this.g = Math.tan(Math.PI * Math.min(0.45, f / this.sr));
        this.g2 = Math.tan(Math.PI * Math.min(0.45, (f * (this.formant || 1)) / this.sr));
      }
      let y = this.filter(x, 0, this.g, k);
      if (this.poles === 4) y = this.filter(y, 2, this.g, 1.4);
      if (this.formant) y += 0.6 * this.filter(x, 4, this.g2, k);
      output[i] = y;
    }
  }
}

// THE VIBE (#184), modelled on the Uni-Vibe after Darabundit, Wedelich and
// Bischoff (DAFx 2019): four first-order all-pass stages with unequal
// capacitors (15 nF, 220 nF, 470 pF, 4.7 nF), each with its own light-dependent
// resistor lit by one lamp, and a sine LFO of about 0 to 7.6 Hz. Chorus mode
// mixes the result evenly with the dry sound; vibrato is the result alone.
// Facts from the paper; the lamp and LDR timing (fast on, slow off) and the
// light-to-resistance curve are GUESSES, as is Zoom's match to the original.
const VIBE_STAGES = [
  { c: 15e-9, rMin: 12.7e3, rMax: 2.59e6 },
  // The paper's table gives each LDR's own range; the middle two here are
  // placed between the first and last (GUESS where they differ).
  { c: 220e-9, rMin: 10e3, rMax: 3.2e6 },
  { c: 470e-12, rMin: 8e3, rMax: 3.7e6 },
  { c: 4.7e-9, rMin: 6.22e3, rMax: 4.16e6 },
];
export class Vibe {
  constructor(sr) {
    this.sr = sr;
    this.phase = 0;
    this.lamp = 0;
    this.on = coef(4, sr); // GUESS
    this.off = coef(40, sr); // GUESS
    this.x1 = new Float64Array(4);
    this.y1 = new Float64Array(4);
    this.set({});
  }
  // speedHz: LFO; depth 0..1: how far the lamp swings; chorus: mix with dry.
  set({ speedHz = 2, depth = 0.7, chorus = true }) {
    this.speed = speedHz;
    this.depth = depth;
    this.chorus = chorus;
  }
  process(input, output) {
    const step = (2 * Math.PI * this.speed) / this.sr;
    for (let i = 0; i < input.length; i++) {
      this.phase += step;
      if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
      // The lamp is never fully dark: depth sets how far down it swings.
      const drive = 1 - this.depth * 0.5 * (1 - Math.sin(this.phase));
      const c = drive > this.lamp ? this.on : this.off;
      this.lamp = c * this.lamp + (1 - c) * drive;
      let v = input[i];
      for (let n = 0; n < 4; n++) {
        const st = VIBE_STAGES[n];
        // Brighter lamp, lower resistance (log-linear, GUESS).
        const r = st.rMax * (st.rMin / st.rMax) ** this.lamp;
        const t = Math.tan(Math.min(1.5, Math.PI / (2 * Math.PI * r * st.c * this.sr)));
        const a = (t - 1) / (t + 1);
        const y = a * v + this.x1[n] - a * this.y1[n];
        this.x1[n] = v;
        this.y1[n] = y;
        v = y;
      }
      output[i] = this.chorus ? 0.5 * (input[i] + v) : v;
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

// --- Compressors (#174) ---------------------------------------------------------
// Feed-forward gain computer in dB with a soft knee (Giannoulis, Massberg & Reiss,
// "Digital Dynamic Range Compressor Design", JAES 2012). No look-ahead and no
// automatic make-up gain, unlike the browser's DynamicsCompressorNode: a pluck's
// first milliseconds get through, as on a pedal. The output level is the plan's
// VOL (and Listen's level match at the pedal's defaults, #168).

// Gain change in dB (<= 0) for a level in dB.
export function gainComputer(levelDb, thresholdDb, ratio, kneeDb) {
  const over = levelDb - thresholdDb;
  const slope = 1 / Math.max(1, ratio) - 1;
  if (kneeDb > 0 && Math.abs(over) <= kneeDb / 2) return (slope * (over + kneeDb / 2) ** 2) / (2 * kneeDb);
  return over > 0 ? slope * over : 0;
}

const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-9));

// One band of compression. style picks how the original's detector behaves:
//   'peak'  smooth peak detector, set attack/release (generic, Dyna Comp-like)
//   'opto'  optical cell: release starts fast and slows the longer it compressed (GUESS)
//   'rms'   dbx 160-style: RMS level, attack quicker for bigger overshoots
//           (15 ms at 10 dB, 5 at 20, 3 at 30), release at a fixed 125 dB/s (dbx cut sheet)
//   'fet'   1176-style: sub-millisecond peak attack, release faster after short peaks
export class CompressorBand {
  constructor(sr) {
    this.sr = sr;
    this.reduction = 0; // current gain change in dB (<= 0)
    this.rms = 0;
    this.held = 0; // how long it has been compressing, in samples (opto)
    this.set({});
  }
  set({ thresholdDb = -20, ratio = 4, kneeDb = 6, attackMs = 10, releaseMs = 150, style = 'peak' }) {
    Object.assign(this, { thresholdDb, ratio, kneeDb, style });
    this.attackMs = attackMs;
    this.releaseMs = releaseMs;
    this.a = coef(attackMs, this.sr);
    this.r = coef(releaseMs, this.sr);
    this.rmsCoef = coef(5, this.sr); // RMS window about 5 ms (GUESS)
    this.dbPerSample = 125 / this.sr;
  }
  // Gain (linear) for this sample of the side chain.
  next(x) {
    let levelDb;
    if (this.style === 'rms') {
      this.rms = this.rmsCoef * this.rms + (1 - this.rmsCoef) * x * x;
      levelDb = toDb(Math.sqrt(2 * this.rms)); // sine RMS * sqrt 2 = its peak
    } else {
      levelDb = toDb(Math.abs(x));
    }
    const target = gainComputer(levelDb, this.thresholdDb, this.ratio, this.kneeDb);
    if (target < this.reduction) {
      // Attack: more gain reduction wanted.
      let a = this.a;
      if (this.style === 'rms') a = coef(clampMs(150 / Math.max(5, this.reduction - target)), this.sr);
      this.reduction = a * this.reduction + (1 - a) * target;
    } else if (this.style === 'rms') {
      this.reduction = Math.min(target, this.reduction + this.dbPerSample);
    } else {
      let r = this.r;
      if (this.style === 'opto') {
        // Fast at first, up to 5x slower after a second of compression.
        r = coef(this.releaseMs * (1 + 4 * Math.min(1, this.held / this.sr)), this.sr);
      } else if (this.style === 'fet') {
        // Quicker after a short peak, slower after long heavy compression.
        r = coef(this.releaseMs * (0.5 + Math.min(1, this.held / (0.3 * this.sr))), this.sr);
      }
      this.reduction = r * this.reduction + (1 - r) * target;
    }
    this.held = this.reduction < -1 ? this.held + 1 : Math.max(0, this.held - 4);
    return 10 ** (this.reduction / 20);
  }
}
const clampMs = (ms) => Math.min(50, Math.max(1, ms));

// The compressor block: one band, or two split at a crossover (each band with
// its own threshold). The split is a pair of one-pole low-passes and the rest
// as the high band, so the bands always add back up to the input.
export class Compressor {
  constructor(sr) {
    this.sr = sr;
    this.low = new CompressorBand(sr);
    this.high = new CompressorBand(sr);
    this.lp1 = 0;
    this.lp2 = 0;
    this.set({});
  }
  set({ thresholdDb = -20, ratio = 4, kneeDb = 6, attackMs = 10, releaseMs = 150, style = 'peak', splitHz = 0, lowThresholdDb, highThresholdDb, sidechainHz = 0, makeupDb = 0 }) {
    this.makeup = dbToGain(makeupDb);
    const common = { ratio, kneeDb, attackMs, releaseMs, style };
    this.low.set({ ...common, thresholdDb: lowThresholdDb ?? thresholdDb });
    this.high.set({ ...common, thresholdDb: highThresholdDb ?? thresholdDb });
    this.splitHz = splitHz;
    this.split = splitHz > 0 ? 1 - Math.exp((-2 * Math.PI * splitHz) / this.sr) : 0;
    // Side-chain high-pass: the detector hears less of the lowest notes (GUESS for bass).
    this.sc = sidechainHz > 0 ? Math.exp((-2 * Math.PI * sidechainHz) / this.sr) : 0;
    this.scPrev = 0;
    this.scOut = 0;
  }
  process(input, output) {
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      if (this.splitHz > 0) {
        this.lp1 += this.split * (x - this.lp1);
        this.lp2 += this.split * (this.lp1 - this.lp2);
        const lo = this.lp2;
        const hi = x - lo;
        output[i] = this.makeup * (lo * this.low.next(lo) + hi * this.high.next(hi));
      } else {
        let side = x;
        if (this.sc) {
          this.scOut = this.sc * (this.scOut + x - this.scPrev);
          this.scPrev = x;
          side = this.scOut;
        }
        output[i] = this.makeup * x * this.low.next(side);
      }
    }
  }
}

// The processors the worklet can run, by name.
export const DSP = {
  octave: OctaveDivider,
  vibe: Vibe,
  shift: MonoShifter,
  envfilter: SweepFilter,
  gate: Gate,
  swell: Swell,
  synth: MonoSynth,
  comp: Compressor,
};
