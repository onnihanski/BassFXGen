// Listen compressors (#174): the sample-by-sample compressor in js/preview-dsp.js
// and the compressor plans in js/preview-plan.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gainComputer, Compressor } from '../js/preview-dsp.js';
import { planFor } from '../js/preview-plan.js';

const SR = 48000;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const byId = (id) => b2.find((e) => e.id === id);
const near = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);
const db = (x) => 20 * Math.log10(x);

function sine(amp, seconds, hz = 110) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}
const peak = (x, from = 0, to = x.length) => x.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
function run(params, input) {
  const c = new Compressor(SR);
  c.set(params);
  const out = new Float32Array(input.length);
  c.process(input, out);
  return out;
}

test('gain computer: nothing below the threshold, 1/ratio above, smooth knee', () => {
  assert.equal(gainComputer(-30, -20, 4, 0), 0);
  near(gainComputer(-8, -20, 4, 0), -9, 1e-9, 'hard knee');
  near(gainComputer(-20 - 3, -20, 4, 6), 0, 1e-9, 'knee bottom');
  near(gainComputer(-20 + 3, -20, 4, 6), -2.25, 1e-9, 'knee top');
  assert.ok(gainComputer(-20, -20, 4, 6) < 0 && gainComputer(-20, -20, 4, 6) > -2.25);
});

test('steady level above the threshold comes out at about the ratio, with no make-up', () => {
  // Sine peaking at -6 dB, threshold -20, ratio 4 -> about -16.5 dB.
  const out = run({ thresholdDb: -20, ratio: 4, kneeDb: 0, attackMs: 5, releaseMs: 100 }, sine(0.5, 1));
  near(db(peak(out, SR / 2)), -16.5, 1.5, 'settled peak');
  const quiet = run({ thresholdDb: -20, ratio: 4, kneeDb: 0 }, sine(0.01, 0.2));
  near(peak(quiet), 0.01, 1e-6, 'below the threshold: untouched');
});

test('no look-ahead: a pluck\'s first milliseconds get through a slow attack', () => {
  const input = sine(0.5, 0.3);
  const out = run({ thresholdDb: -30, ratio: 10, kneeDb: 0, attackMs: 30, releaseMs: 100 }, input);
  const first = peak(out, 0, SR * 0.003);
  const settled = peak(out, SR * 0.25);
  assert.ok(first > 0.3, `first 3 ms mostly through (${first})`);
  assert.ok(first > 2.5 * settled, `pluck stands out over the squeezed body (${first} vs ${settled})`);
});

test('two bands add back up to the input when neither compresses', () => {
  const input = sine(0.01, 0.2, 400);
  const out = run({ splitHz: 500, lowThresholdDb: 0, highThresholdDb: 0 }, input);
  for (let i = 0; i < input.length; i += 97) near(out[i], input[i], 1e-6, `sample ${i}`);
});

test('dbx-style release climbs at about 125 dB per second', () => {
  const loud = sine(0.9, 0.5);
  const c2 = new Compressor(SR);
  c2.set({ thresholdDb: -40, ratio: 10, kneeDb: 0, style: 'rms' });
  c2.process(loud, new Float32Array(loud.length));
  const start = c2.low.reduction;
  c2.process(new Float32Array(SR / 10), new Float32Array(SR / 10));
  near(c2.low.reduction - start, 12.5, 0.5, 'recovered in 100 ms');
});

test('compressor plans: each original\'s detector and the knob directions', () => {
  assert.equal(planFor(byId('160-compressor'), { THRSHLD: -22, RATIO: 4, KNEE: 'HARD', VOL: 80 }).style, 'rms');
  const fet = (r) => planFor(byId('1176-limiter'), { INPUT: 40, RATIO: '4:1', RELEASE: r, OUTPUT: 38 });
  assert.equal(fet(20).style, 'fet');
  assert.ok(fet(70).release < fet(10).release, '1176: higher RELEASE is faster');
  assert.equal(planFor(byId('black-optical-compressor'), { COMP: 50, LO: 50, HI: 50, VOL: 76 }).style, 'opto');
  const dual = planFor(byId('dual-compressor'), { FREQ: '1.5 kHz', LOCOMP: 15, HICOMP: 24, VOL: 75 });
  assert.equal(dual.splitHz, 1500);
  assert.ok(dual.highThreshold < dual.lowThreshold, 'more HICOMP, lower threshold');
  const glam = (shape) => planFor(byId('glam-compressor'), { COMP: 91, SHAPE: shape, VOL: 73, DRY: 51 }).bands;
  assert.equal(glam(0).length, glam(10).length, 'same bands, so knob turns update in place');
  assert.ok(glam(10).some((b) => b.type === 'lowshelf' && b.gain > 10));
});
