// A pretend pedal for the calibration page's "Simulated pedal" mode and for the
// tests. Pure: no Web Audio, no MIDI.
//
// Its effects are toy models with made-up knob curves (a shelf EQ, a tanh drive,
// a comb-filter reverb, ...). They are NOT how the B2 Four sounds: they exist so
// the whole run (choose effect, set knobs, play, record, measure, save) can be
// tried without hardware, and so the tests can check that each measurement finds
// a value the model is known to have.

import { gridOf, linkValues } from './param-grid.js';
import { findLag, syncSignal } from './calibration-dsp.js';
import { createRng } from './random.js';

const norm = (param, value) => {
  if (param.type === 'list') return param.values.length > 1 ? param.values.indexOf(value) / (param.values.length - 1) : 0;
  return (value - param.min) / (param.max - param.min || 1);
};

// The normalised (0..1) value of the first knob whose name is in names, or fallback.
function knob(effect, values, names, fallback) {
  for (const name of names) {
    const param = effect.params.find((p) => p.name === name);
    if (param && values[name] !== undefined) return Math.min(1, Math.max(0, norm(param, values[name])));
  }
  return fallback;
}

// The defaults the simulated pedal loads with an effect: the middle of each range
// (on a value the knob really has) and the first entry of each list.
export function simulatedDefaults(effect) {
  const values = {};
  for (const param of effect.params) {
    if (param.type === 'list') values[param.name] = param.values[0];
    else {
      const grid = gridOf(param);
      values[param.name] = grid[Math.floor((grid.length - 1) / 2)];
    }
  }
  return linkValues(effect, values);
}

// --- Building blocks ----------------------------------------------------------

// RBJ biquad, processed in place. type: lowshelf, highshelf, peaking, lowpass, highpass.
function biquad(x, sr, type, hz, gainDb = 0, q = 0.707) {
  const A = 10 ** (gainDb / 40);
  const w = (2 * Math.PI * Math.min(hz, sr * 0.45)) / sr;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0; let b1; let b2; let a0; let a1; let a2;
  if (type === 'lowpass') {
    [b0, b1, b2, a0, a1, a2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  } else if (type === 'highpass') {
    [b0, b1, b2, a0, a1, a2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  } else if (type === 'peaking') {
    [b0, b1, b2, a0, a1, a2] = [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  } else {
    const s = 2 * Math.sqrt(A) * alpha;
    const sign = type === 'lowshelf' ? -1 : 1;
    b0 = A * ((A + 1) + sign * (A - 1) * cos + s);
    b1 = -2 * sign * A * ((A - 1) + sign * (A + 1) * cos);
    b2 = A * ((A + 1) + sign * (A - 1) * cos - s);
    a0 = (A + 1) - sign * (A - 1) * cos + s;
    a1 = 2 * sign * ((A - 1) - sign * (A + 1) * cos);
    a2 = (A + 1) - sign * (A - 1) * cos - s;
  }
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

function scale(x, gain) {
  for (let i = 0; i < x.length; i++) x[i] *= gain;
  return x;
}

function readFrac(buf, pos) {
  const i = Math.floor(pos);
  const f = pos - i;
  const a = i >= 0 && i < buf.length ? buf[i] : 0;
  const b = i + 1 >= 0 && i + 1 < buf.length ? buf[i + 1] : 0;
  return a + f * (b - a);
}

// --- The toy effects ------------------------------------------------------------

// The model's knob curves, exported so the tests can compare against them.
export const SIM = {
  volumeDb: (n) => (n <= 0 ? -60 : Math.max(-60, 40 * Math.log10(n / 0.8))),
  driveGain: (n) => 1 + 40 * n * n,
  toneDb: (n) => (n - 0.5) * 24,
  thresholdDb: (n) => -12 - 30 * n,
  rt60: (n) => 0.3 + 4 * n,
  delayFeedback: (n) => 0.9 * n,
  modRateHz: (n) => 0.3 + 6 * n,
};

function toneStack(effect, values, x, sr) {
  const bass = knob(effect, values, ['BASS', 'LO'], null);
  const mid = knob(effect, values, ['MID', 'MIDDLE'], null);
  const treble = knob(effect, values, ['TREBLE', 'HI', 'TONE'], null);
  if (bass !== null) biquad(x, sr, 'lowshelf', 120, SIM.toneDb(bass));
  if (mid !== null) biquad(x, sr, 'peaking', 600, SIM.toneDb(mid), 0.9);
  if (treble !== null) biquad(x, sr, 'highshelf', 2000, SIM.toneDb(treble));
  return x;
}

function drive(effect, values, x) {
  const amount = knob(effect, values, ['GAIN', 'DRIVE', 'DIST', 'FUZZ', 'BOOST'], 0.3);
  const g = SIM.driveGain(amount);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(g * 4 * x[i]) / (4 * Math.sqrt(g));
  return x;
}

function compressor(effect, values, x, sr) {
  const amount = knob(effect, values, ['SENSE', 'COMP', 'THRSHLD', 'LOCOMP'], 0.5);
  const threshold = SIM.thresholdDb(amount);
  const ratioParam = effect.params.find((p) => p.name === 'RATIO');
  const ratio = ratioParam && typeof values.RATIO === 'number' ? Math.max(1, values.RATIO) : 4;
  const fast = values.ATTACK === 'FAST' || (typeof values.ATTACK === 'number' && knob(effect, values, ['ATTACK'], 0.5) > 0.5);
  const attack = Math.exp(-1 / ((fast ? 0.003 : 0.02) * sr));
  const release = Math.exp(-1 / (0.15 * sr));
  let env = 0;
  for (let i = 0; i < x.length; i++) {
    const level = Math.abs(x[i]);
    env = level > env ? attack * env + (1 - attack) * level : release * env + (1 - release) * level;
    // The detector follows the peak of a sine, so compare against peak levels.
    const envDb = 20 * Math.log10(Math.max(env * 1.11, 1e-9));
    const over = envDb - threshold;
    const reduce = over > 0 ? over * (1 - 1 / ratio) : 0;
    x[i] *= 10 ** (-reduce / 20);
  }
  return x;
}

function modulation(effect, values, x, sr) {
  const rate = SIM.modRateHz(knob(effect, values, ['RATE', 'SPEED'], 0.3));
  const depth = knob(effect, values, ['DEPTH'], 0.5);
  if (/TREMOLO/.test(effect.name)) {
    for (let i = 0; i < x.length; i++) x[i] *= 1 - depth * 0.5 * (1 + Math.sin((2 * Math.PI * rate * i) / sr));
    return x;
  }
  // A single modulated delay (vibrato), so the pitch wobble is easy to see.
  const dry = Float32Array.from(x);
  const base = 0.007 * sr;
  const swing = 0.003 * sr * depth;
  for (let i = 0; i < x.length; i++) x[i] = readFrac(dry, i - base - swing * Math.sin((2 * Math.PI * rate * i) / sr));
  return x;
}

function delayLine(effect, values, x, sr) {
  const time = typeof values.TIME === 'number' ? values.TIME : 300;
  const feedback = SIM.delayFeedback(knob(effect, values, ['REPEAT', 'F.B', 'REP A'], 0.4));
  const mix = knob(effect, values, ['MIX'], 0.5);
  const d = Math.max(1, Math.round((time / 1000) * sr));
  const line = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const back = i - d >= 0 ? x[i - d] + feedback * line[i - d] : 0;
    line[i] = back;
  }
  for (let i = 0; i < x.length; i++) x[i] += mix * line[i];
  return x;
}

function reverb(effect, values, x, sr) {
  const rt60 = SIM.rt60(knob(effect, values, ['DECAY', 'TAIL', 'SIZE'], 0.4));
  const mix = knob(effect, values, ['MIX'], 0.4);
  const dry = Float32Array.from(x);
  const wet = new Float32Array(x.length);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const d = Math.round((ms / 1000) * sr);
    const g = 10 ** ((-3 * ms) / 1000 / rt60);
    const buf = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      buf[i] = dry[i] + (i >= d ? g * buf[i - d] : 0);
      wet[i] += 0.25 * buf[i];
    }
  }
  for (let i = 0; i < x.length; i++) x[i] = dry[i] + mix * wet[i];
  return x;
}

function semitonesOf(effect, values) {
  // SHIFT is in semitones; octavers (OCT = how loud the octave is) go down 12.
  const v = values.SHIFT;
  if (typeof v === 'number') return v;
  const m = /^[+-]?\d+/.exec(String(v ?? ''));
  return m ? Number(m[0]) : -12;
}

function pitchShift(effect, values, x, sr) {
  const ratio = 2 ** (semitonesOf(effect, values) / 12);
  const mix = knob(effect, values, ['BALANCE', 'MIX', 'BLEND', 'OCT', 'OCT1'], 1);
  const dry = Float32Array.from(x);
  // Two read heads sweeping through a 400 ms window, crossfaded.
  const win = 0.4 * sr;
  let phase = 0;
  for (let i = 0; i < x.length; i++) {
    phase = (phase + (1 - ratio) / win + 1) % 1;
    const p2 = (phase + 0.5) % 1;
    const a = readFrac(dry, i - phase * win) * Math.sin(Math.PI * phase);
    const b = readFrac(dry, i - p2 * win) * Math.sin(Math.PI * p2);
    x[i] = (1 - mix) * dry[i] + mix * (a + b) * 0.75;
  }
  return x;
}

function filterSweep(effect, values, x, sr) {
  const freq = knob(effect, values, ['FREQ', 'FREQ1'], 0.5);
  const reso = knob(effect, values, ['RESO', 'Q'], 0.3);
  biquad(x, sr, 'lowpass', 200 * 20 ** freq, 0, 0.7 + 6 * reso);
  return x;
}

// Process signal (Float32Array, a fresh copy is returned) as the toy version of
// effect with values. on = false passes the signal through.
export function simulateEffect(effect, values, signal, sr, on = true) {
  const x = Float32Array.from(signal);
  if (on) {
    switch (effect.category) {
      case 'DYNAMICS': compressor(effect, values, x, sr); toneStack(effect, values, x, sr); break;
      case 'DRIVE': drive(effect, values, x); toneStack(effect, values, x, sr); break;
      case 'PREAMP':
      case 'BASS AMP':
      case 'AMP':
        toneStack(effect, values, x, sr);
        if (effect.params.some((p) => ['GAIN', 'DRIVE'].includes(p.name))) drive(effect, values, x);
        break;
      case 'MODULATION': modulation(effect, values, x, sr); break;
      case 'DELAY': delayLine(effect, values, x, sr); break;
      case 'REVERB': reverb(effect, values, x, sr); break;
      case 'PITCH SHIFT':
      case 'SYNTH': pitchShift(effect, values, x, sr); break;
      case 'FILTER':
      case 'PEDAL':
      case 'SFX':
        if (effect.params.some((p) => ['FREQ', 'FREQ1', 'RESO'].includes(p.name))) filterSweep(effect, values, x, sr);
        else toneStack(effect, values, x, sr);
        break;
      default: break;
    }
    const vol = knob(effect, values, ['VOL', 'OUTPUT', 'LEVEL'], null);
    if (vol !== null) scale(x, 10 ** (SIM.volumeDb(vol) / 20));
  }
  return x;
}

// --- The simulated rig -------------------------------------------------------------

// The same interface as the real rig in calibration-rig.js:
// selectEffect, setKnobs, setOn, measureLatency, play, inputLevelDb, finish.
export function createSimulatedRig({ sampleRate = 48000, latencySamples = 1517, noiseDb = -92, seed = 3 } = {}) {
  const rng = createRng(seed);
  const noise = 10 ** (noiseDb / 20) * Math.sqrt(3);
  let effect = null;
  let values = {};
  let on = false;
  let latency = 0;

  // What the pretend pedal and audio interface return for a signal: the effect,
  // a fixed delay and a little hiss, plus a gentle high-pass for the signal path.
  function throughPedal(signal, extraSeconds) {
    const padded = new Float32Array(signal.length + latencySamples + Math.round(extraSeconds * sampleRate));
    padded.set(signal);
    const wet = effect ? simulateEffect(effect, values, padded, sampleRate, on) : padded;
    biquad(wet, sampleRate, 'highpass', 25);
    const out = new Float32Array(wet.length);
    for (let i = 0; i < out.length; i++) {
      const j = i - latencySamples;
      out[i] = (j >= 0 ? wet[j] : 0) + noise * (rng.next() * 2 - 1);
    }
    return out;
  }

  return {
    simulated: true,
    sampleRate,
    async selectEffect(next) {
      effect = next;
      values = simulatedDefaults(next);
      on = true;
      return { defaults: { ...values }, zoomId: null };
    },
    async setKnobs(_effect, next) {
      values = { ...next };
    },
    async setOn(next) {
      on = next;
    },
    async measureLatency(levelDb) {
      const sync = syncSignal(sampleRate, levelDb);
      const recorded = throughPedal(sync, 0.1);
      const { lag, confidence } = findLag(recorded, sync, Math.round(0.5 * sampleRate));
      latency = lag;
      return { latencyMs: (lag / sampleRate) * 1000, confidence };
    },
    async play(signal) {
      const recorded = throughPedal(signal, 0.05);
      return recorded.slice(latency, latency + signal.length);
    },
    async inputLevelDb() {
      return noiseDb;
    },
    async finish() {},
  };
}
