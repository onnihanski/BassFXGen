// Synthetic test signals for tests/audio-analysis.test.js: plucked strings
// (Karplus-Strong) and simple versions of the effects the analyser looks for.

import { createRng } from '../../js/random.js';

export const SR = 22050;

// One plucked note: f0 in Hz, length in seconds. Returns Float32Array.
// The noise burst that starts the string is low-passed at `pluckHz` (softer
// fingers = lower), and the note fades by `fadeDbPerSec`, like a real string.
export function pluck(f0, seconds, { sr = SR, seed = 1, decay = 0.999, brightness = 0.5, pluckHz = 500, fadeDbPerSec = 18, velocity = 1 } = {}) {
  const rng = createRng(seed);
  const period = Math.max(2, Math.round(sr / f0));
  const a = Math.exp((-2 * Math.PI * pluckHz) / sr);
  let lp = 0;
  const buf = Float64Array.from({ length: period * 3 }, () => (lp = (1 - a) * (rng.next() * 2 - 1) + a * lp)).slice(period * 2);
  const out = new Float32Array(Math.round(seconds * sr));
  const fade = 10 ** (-fadeDbPerSec / 20 / sr);
  let gain = velocity * 4;
  let prev = 0;
  for (let i = 0; i < out.length; i++) {
    const j = i % period;
    const v = buf[j];
    out[i] = v * gain;
    gain *= fade;
    // Averaging filter: brightness 0.5 = classic, lower = darker.
    const next = decay * (brightness * v + (1 - brightness) * prev);
    prev = v;
    buf[j] = next;
  }
  return out;
}

// A line of notes. notes: [{ f0, at, length }] in seconds. Returns Float32Array.
export function line(notes, seconds, sr = SR, options = {}) {
  const out = new Float32Array(Math.round(seconds * sr));
  notes.forEach((n, i) => {
    const note = pluck(n.f0, n.length, { sr, seed: i + 1, velocity: n.velocity ?? 1, ...options });
    const start = Math.round(n.at * sr);
    // Short fade at the end, like a player muting the string.
    const fade = Math.round(0.008 * sr);
    for (let k = 0; k < note.length && start + k < out.length; k++) {
      const g = k > note.length - fade ? (note.length - k) / fade : 1;
      out[start + k] += note[k] * g;
    }
  });
  return out;
}

// A simple bass line: one note every `gap` seconds, each `length` long.
// Accents vary like a player's: loud, soft, medium, soft.
const ACCENTS = [1, 0.45, 0.75, 0.5];

export function bassLine({ seconds = 6, gap = 0.6, length = 0.35, notes = [55, 41.2, 73.4, 61.7], sr = SR, ...options } = {}) {
  const list = [];
  for (let t = 0.1, i = 0; t < seconds - length; t += gap, i++) list.push({ f0: notes[i % notes.length], at: t, length, velocity: ACCENTS[i % ACCENTS.length] });
  return line(list, seconds, sr, options);
}

export function normalise(x, peak = 0.8) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  return m ? x.map((v) => (v / m) * peak) : x;
}

export function drive(x, amount) {
  return normalise(x.map((v) => Math.tanh(v * amount)));
}

export function hardClip(x, amount) {
  return normalise(x.map((v) => Math.max(-1, Math.min(1, v * amount))));
}

// A compressor: above the threshold, the level rises only 1/ratio as fast.
export function squash(x, sr = SR, { thresholdDb = -30, ratio = 8 } = {}) {
  const out = new Float32Array(x.length);
  let envelope = 0;
  const attack = Math.exp(-1 / (0.003 * sr));
  const release = Math.exp(-1 / (0.1 * sr));
  for (let i = 0; i < x.length; i++) {
    const a = x[i] * x[i];
    envelope = a > envelope ? attack * envelope + (1 - attack) * a : release * envelope + (1 - release) * a;
    const levelDb = 10 * Math.log10(envelope + 1e-12);
    const over = Math.max(0, levelDb - thresholdDb);
    out[i] = x[i] * 10 ** ((over / ratio - over) / 20);
  }
  return normalise(out);
}

export function tremolo(x, rateHz, depth, sr = SR) {
  return x.map((v, i) => v * (1 - depth / 2 + (depth / 2) * Math.sin((2 * Math.PI * rateHz * i) / sr)));
}

// Mix with a copy whose delay sweeps between 2 and 2 + sweepMs ms (chorus/flanger).
export function chorus(x, rateHz, sweepMs, sr = SR, mix = 0.5) {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const d = ((2 + (sweepMs / 2) * (1 + Math.sin((2 * Math.PI * rateHz * i) / sr))) / 1000) * sr;
    const j = i - d;
    const k = Math.floor(j);
    const f = j - k;
    const wet = k >= 0 ? x[k] * (1 - f) + (x[k + 1] ?? 0) * f : 0;
    out[i] = x[i] * (1 - mix) + wet * mix;
  }
  return out;
}

export function echo(x, ms, feedback, mix, sr = SR) {
  const d = Math.round((ms / 1000) * sr);
  const wet = new Float32Array(x.length);
  for (let i = d; i < x.length; i++) wet[i] = x[i - d] + feedback * wet[i - d];
  return x.map((v, i) => v + mix * wet[i]);
}

// A rough reverb: parallel feedback combs, tuned for the given decay time (RT60).
export function reverb(x, rt60, mix, sr = SR) {
  const delays = [1116, 1188, 1277, 1356, 1422, 1491].map((d) => Math.round((d * sr) / 44100));
  const wet = new Float32Array(x.length);
  for (const d of delays) {
    const g = 10 ** ((-3 * d) / (rt60 * sr));
    const line = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) line[i] = x[i] + (i >= d ? g * line[i - d] : 0);
    for (let i = 0; i < x.length; i++) wet[i] += line[i] / delays.length;
  }
  return x.map((v, i) => v * (1 - mix) + wet[i] * mix * 2);
}

// One-pole low-pass (dark) or high-pass mix (bright).
export function lowpass(x, hz, sr = SR) {
  const a = Math.exp((-2 * Math.PI * hz) / sr);
  let y = 0;
  return x.map((v) => (y = (1 - a) * v + a * y));
}

export function brighten(x, hz, amount, sr = SR) {
  const low = lowpass(x, hz, sr);
  return normalise(x.map((v, i) => v + amount * (v - low[i])));
}

export function input(mono, sr = SR) {
  return { mono: Float32Array.from(mono), side: null, sampleRate: sr };
}
