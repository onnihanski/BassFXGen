// "Listen" (#94): the sample-by-sample effects in js/preview-dsp.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchTracker, OctaveDivider, Vibe, MonoShifter, Gate, Swell, MonoSynth, DSP } from '../js/preview-dsp.js';
import { LOOPS, renderLoop } from '../js/preview-loops.js';

const SR = 16000;
const BEAT = 0.6; // the loops run at 100 BPM

// A plucked-ish note: fundamental plus two harmonics, fading.
const note = (hz, seconds = 1) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => {
  const t = i / SR;
  return 0.5 * Math.exp(-2 * t) * (Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(4 * Math.PI * hz * t) + 0.3 * Math.sin(6 * Math.PI * hz * t));
});
// Frequency from rising zero crossings (good enough for a square or saw).
function crossingsHz(x) {
  const ups = [];
  for (let i = 1; i < x.length; i++) if (x[i - 1] <= 0 && x[i] > 0) ups.push(i);
  return ups.length > 2 ? SR / ((ups.at(-1) - ups[0]) / (ups.length - 1)) : 0;
}
const run = (dsp, x) => {
  const y = new Float32Array(x.length);
  dsp.process(x, y);
  return y;
};
const cents = (a, b) => Math.abs(1200 * Math.log2(a / b));

test('pitch tracker follows the bass loops note by note', () => {
  for (const id of ['bass-fingers', 'bass-pick']) {
    const loop = LOOPS.find((l) => l.id === id);
    const x = renderLoop(id, SR);
    const tracker = new PitchTracker(SR, { cutoffHz: 100 });
    const hz = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { tracker.next(x[i]); hz[i] = tracker.hz; }
    let right = 0;
    for (const [n, beat, len] of loop.notes) {
      const i = Math.round((beat + Math.min(len, 0.5) * 0.8) * BEAT * SR);
      if (cents(hz[i], 440 * 2 ** ((n - 69) / 12)) < 50) right++;
    }
    assert.ok(right / loop.notes.length > 0.9, `${id}: ${right} of ${loop.notes.length}`);
  }
});

test('octave divider plays one and two octaves down', () => {
  const x = note(82.4);
  const one = new OctaveDivider(SR, { cutoffHz: 100 });
  one.set({ sub1: 1, sub2: 0, dry: 0 });
  assert.ok(cents(crossingsHz(run(one, x).subarray(3000, 12000)), 41.2) < 30);
  const two = new OctaveDivider(SR, { cutoffHz: 100 });
  two.set({ sub1: 0, sub2: 1, dry: 0 });
  assert.ok(cents(crossingsHz(run(two, x).subarray(3000, 14000)), 20.6) < 30);
});

// Energy of x at hz (Goertzel), relative to its RMS.
function at(x, hz) {
  const w = (2 * Math.PI * hz) / SR;
  let re = 0, im = 0, sq = 0;
  for (let i = 0; i < x.length; i++) { re += x[i] * Math.cos(w * i); im -= x[i] * Math.sin(w * i); sq += x[i] * x[i]; }
  return Math.hypot(re, im) / x.length / Math.sqrt(sq / x.length);
}

test('analog octaver (#182): switching the input gives one and two octaves down', () => {
  const x = note(82.4);
  const one = new OctaveDivider(SR, { cutoffHz: 100 });
  one.set({ sub1: 1, sub2: 0, dry: 0, style: 'analog', toneHz: 700 });
  const y1 = run(one, x).subarray(3000, 12000);
  assert.ok(at(y1, 41.2) > 2 * at(y1, 82.4), 'one octave down is the strongest');
  const two = new OctaveDivider(SR, { cutoffHz: 100 });
  two.set({ sub1: 0, sub2: 1, dry: 0, style: 'analog', toneHz: 700 });
  const y2 = run(two, x).subarray(3000, 14000);
  assert.ok(at(y2, 20.6) > at(y2, 82.4), 'two octaves down');
});

test('analog octaver: the sub follows how hard the note is played', () => {
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const play = (level) => {
    const o = new OctaveDivider(SR, { cutoffHz: 100 });
    o.set({ sub1: 1, dry: 0, style: 'analog' });
    return rms(run(o, note(82.4).map((v) => v * level)).subarray(3000, 12000));
  };
  const ratio = play(0.5) / play(0.1);
  assert.ok(ratio > 3.5 && ratio < 6.5, `ratio ${ratio}`);
});

test('analog octaver drops the sub below minHz (the low B on a five-string)', () => {
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const sub = (hz) => {
    const o = new OctaveDivider(SR, { cutoffHz: 100 });
    o.set({ sub1: 1, dry: 0, style: 'analog', minHz: 42 });
    return rms(run(o, note(hz, 1.5)).subarray(8000, 20000));
  };
  assert.ok(sub(30.9) < 0.1 * sub(55), `${sub(30.9)} vs ${sub(55)}`);
});

test('MOD and LO/HI change the octaver sound but stay finite', () => {
  const x = note(55);
  const base = new OctaveDivider(SR, { cutoffHz: 100 });
  base.set({ sub1: 1, dry: 0, style: 'analog' });
  const modded = new OctaveDivider(SR, { cutoffHz: 100 });
  modded.set({ sub1: 1, dry: 0, style: 'analog', mod: 1 });
  const a = run(base, x), b = run(modded, x);
  let diff = 0;
  for (let i = 4000; i < 12000; i++) { assert.ok(Number.isFinite(b[i])); diff += Math.abs(a[i] - b[i]); }
  assert.ok(diff > 1);
  const tilt = new OctaveDivider(SR, { cutoffHz: 100 });
  tilt.set({ sub1: 0, dry: 1, loDb: 12, hiDb: -12 });
  const y = run(tilt, x);
  for (const v of y) assert.ok(Number.isFinite(v));
  const rms = (a) => Math.sqrt(a.reduce((t, v) => t + v * v, 0) / a.length);
  assert.ok(rms(y.subarray(4000)) > 1.5 * rms(x.subarray(4000)), 'LO 10 lifts a 55 Hz note');
});

test('THE VIBE (#184): phase stages sweep with the lamp, chorus mixes dry, vibrato bends pitch', () => {
  const x = note(110, 2);
  const still = new Vibe(SR);
  still.set({ speedHz: 0, depth: 0 });
  const y0 = run(still, x);
  for (const v of y0) assert.ok(Number.isFinite(v) && Math.abs(v) < 2);
  // Chorus mode at a fixed lamp: an all-pass sum, same RMS order as the input.
  const rms = (a) => Math.sqrt(a.reduce((t, v) => t + v * v, 0) / a.length);
  assert.ok(rms(y0.subarray(4000)) > 0.2 * rms(x.subarray(4000)));
  // Vibrato: all-pass only keeps the level, but the sweep moves the phase (pitch wobble).
  const vib = new Vibe(SR);
  vib.set({ speedHz: 5, depth: 1, chorus: false });
  const y = run(vib, x);
  const r = rms(y.subarray(4000)) / rms(x.subarray(4000));
  assert.ok(r > 0.9 && r < 1.1, `vibrato level ${r}`);
  let diff = 0;
  for (let i = 4000; i < 20000; i++) diff += Math.abs(y[i] - x[i]);
  assert.ok(diff / 16000 > 0.05, 'the sweep changes the waveform');
});

test('synth follows the played pitch', () => {
  const synth = new MonoSynth(SR, { cutoffHz: 100 });
  synth.set({ dry: 0, wave: 'square' });
  assert.ok(cents(crossingsHz(run(synth, note(55)).subarray(4000, 12000)), 55) < 30);
});

test('gate lets playing through and shuts out quiet noise', () => {
  const x = Float32Array.from({ length: SR }, (_, i) => (i < SR / 2 ? 0.5 * Math.sin(i / 3) : 0.005 * Math.sin(i / 2)));
  const gate = new Gate(SR);
  gate.set({ thresholdDb: -30, releaseMs: 50 });
  const y = run(gate, x);
  const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak(y.subarray(1000, 7000)) > 0.45);
  assert.ok(peak(y.subarray(12000)) < 0.001);
});

test('slow attack fades each note in', () => {
  const swell = new Swell(SR);
  swell.set({ attackMs: 300, curve: 1 });
  const x = note(110);
  const y = run(swell, x);
  const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak(y.subarray(0, 300)) < 0.1 * peak(x.subarray(0, 300)));
  assert.ok(Math.abs(peak(y.subarray(6000, 6400)) - peak(x.subarray(6000, 6400))) < 0.01);
});

test('every processor takes plain settings and stays finite on silence and loud input', () => {
  for (const [name, Dsp] of Object.entries(DSP)) {
    const dsp = new Dsp(SR, { cutoffHz: 100 });
    dsp.set({});
    const y = run(dsp, Float32Array.from({ length: 4000 }, (_, i) => (i < 2000 ? 0 : Math.sign(Math.sin(i / 5)))));
    for (const v of y) assert.ok(Number.isFinite(v) && Math.abs(v) < 10, `${name} ${v}`);
  }
});

test('single-note pitch shifter (#186): in tune from the low B up, and level', () => {
  const rms = (a) => Math.sqrt(a.reduce((t, v) => t + v * v, 0) / a.length);
  for (const hz of [30.87, 41.2, 98]) {
    const x = Float32Array.from({ length: 3 * SR }, (_, i) => [1, 2, 3].reduce((s, h) => s + (0.25 / h) * Math.sin((2 * Math.PI * hz * h * i) / SR), 0));
    for (const semitones of [-12, -5, 7, 12]) {
      const shifter = new MonoShifter(SR);
      shifter.set({ semitones });
      const y = run(shifter, x).subarray(SR);
      const want = hz * 2 ** (semitones / 12);
      // 2 s of sound: 20 cents off would already lose most of the third harmonic.
      const share = Math.SQRT2 * Math.hypot(at(y, want), at(y, 2 * want), at(y, 3 * want));
      assert.ok(share > 0.95, `${hz} Hz ${semitones}: ${share}`);
      assert.ok(Math.abs(rms(y) / rms(x) - 1) < 0.1, `${hz} Hz ${semitones}: level`);
    }
  }
});

test('single-note pitch shifter: no shift passes the sound on, noise and silence are safe', () => {
  const still = new MonoShifter(SR);
  const y = run(still, note(55));
  assert.ok(y.every(Number.isFinite));
  const up = new MonoShifter(SR);
  up.set({ semitones: 24 });
  let seed = 1;
  const noise = Float32Array.from({ length: SR }, (_, i) => (i < SR / 2 ? ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5 : 0));
  assert.ok(run(up, noise).every((v) => Number.isFinite(v) && Math.abs(v) < 1));
});
