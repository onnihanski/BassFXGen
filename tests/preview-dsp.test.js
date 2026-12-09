// "Listen" (#94): the sample-by-sample effects in js/preview-dsp.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchTracker, OctaveDivider, Gate, Swell, MonoSynth, DSP } from '../js/preview-dsp.js';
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
