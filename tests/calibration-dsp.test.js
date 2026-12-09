// The calibration page's measurements: each one must find what a known signal holds.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  rmsDb, toneAmplitude, sine, logSweep, noiseBurst, concat, findLag, impulseResponse, bandLevels, BANDS_HZ,
  harmonicDistortion, spectralPeaks, decayMeasures, modulationMeasures, settleTimeMs, PROBES, dbToGain,
} from '../js/calibration-dsp.js';
import { createRng } from '../js/random.js';

const SR = 48000;
const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);

test('rmsDb and toneAmplitude read a sine', () => {
  const x = sine(110, 1, -6, SR);
  near(rmsDb(x, SR * 0.2, SR * 0.8), -9.03, 0.05, 'RMS of a -6 dB peak sine');
  near(toneAmplitude(x, SR * 0.2, SR * 0.8, 110, SR), dbToGain(-6), 0.002, 'amplitude at 110 Hz');
  assert.ok(toneAmplitude(x, SR * 0.2, SR * 0.8, 330, SR) < 1e-3, 'nothing at 330 Hz');
});

test('findLag finds where a burst starts in a delayed, noisy copy', () => {
  const burst = concat([0.05, noiseBurst(0.15, -20, SR, 99), 0.3], SR);
  const rng = createRng(5);
  const delayed = new Float32Array(burst.length + 3000);
  delayed.set(burst.map((v) => 0.5 * v), 1234);
  for (let i = 0; i < delayed.length; i++) delayed[i] += 0.001 * (rng.next() - 0.5);
  const { lag, confidence } = findLag(delayed, burst, 5000);
  assert.equal(lag, 1234);
  assert.ok(confidence > 8, `confidence ${confidence}`);
});

test('sweep deconvolution gives a flat response for a plain gain, and finds an echo-free filter', () => {
  const sweep = logSweep(20, 20000, 2, -12, SR);
  const padded = concat([sweep, 0.5], SR);
  const halved = padded.map((v) => v * 0.5);
  const bands = bandLevels(impulseResponse(halved, sweep, SR), SR);
  for (const [i, db] of bands.entries()) {
    if (BANDS_HZ[i] < 40 || BANDS_HZ[i] > 12500) continue;
    near(db, -6.02, 0.3, `${BANDS_HZ[i]} Hz`);
  }
  // One-pole low-pass at about 500 Hz: low bands near 0 dB, high bands well down.
  const a = Math.exp((-2 * Math.PI * 500) / SR);
  let y = 0;
  const lowpassed = padded.map((v) => (y = (1 - a) * v + a * y));
  const lp = bandLevels(impulseResponse(lowpassed, sweep, SR), SR);
  near(lp[BANDS_HZ.indexOf(100)], 0, 0.5, '100 Hz');
  near(lp[BANDS_HZ.indexOf(5000)], -20, 1.5, '5 kHz (a decade above the corner)');
});

test('the sweep ignores harmonic distortion', () => {
  const sweep = logSweep(20, 20000, 2, -12, SR);
  const padded = concat([sweep, 0.5], SR);
  const soft = padded.map((v) => Math.tanh(3 * v) / 3);
  const bands = bandLevels(impulseResponse(soft, sweep, SR), SR);
  // The harmonics would show up as a rising top end; the fundamental's own
  // squash (about 1 dB here) is the same at every frequency.
  for (const hz of [125, 500, 4000]) near(bands[BANDS_HZ.indexOf(hz)], bands[BANDS_HZ.indexOf(1000)], 0.5, `${hz} Hz against 1 kHz`);
});

test('harmonicDistortion: a clean sine has none, a clipped one a lot', () => {
  const clean = sine(110, 1, -6, SR);
  assert.ok(harmonicDistortion(clean, SR * 0.2, SR * 0.9, 110, SR).thdPct < 0.1);
  const clipped = clean.map((v) => Math.max(-0.2, Math.min(0.2, v)));
  const h = harmonicDistortion(clipped, SR * 0.2, SR * 0.9, 110, SR);
  assert.ok(h.thdPct > 20, `THD ${h.thdPct}`);
  assert.ok(h.h3Db > h.h2Db + 20, 'symmetric clipping makes odd harmonics');
});

test('spectralPeaks finds two tones and their levels', () => {
  const x = sine(110, 1, -6, SR).map((v, i) => v + 0.5 * dbToGain(-6) * Math.sin((2 * Math.PI * 55 * i) / SR));
  const peaks = spectralPeaks(x, SR * 0.1, SR * 0.9, SR);
  near(peaks[0].hz, 110, 0.3, 'loudest');
  near(peaks[1].hz, 55, 0.3, 'second');
  near(peaks[1].db, -6, 0.3, 'second level');
});

test('decayMeasures: RT60 of an exponential tail and the time of an echo', () => {
  const rng = createRng(2);
  const rt60 = 1.2;
  const tail = new Float32Array(SR * 5);
  for (let i = 0; i < tail.length; i++) tail[i] = 0.1 * (rng.next() * 2 - 1) * 10 ** ((-3 * i) / SR / rt60);
  const x = concat([0.3, tail], SR);
  for (let i = 0; i < x.length; i++) x[i] += 1e-5 * (rng.next() - 0.5);
  const m = decayMeasures(x, SR, { burstAt: 0.3, noiseSec: 0.3 });
  near(m.rt60, rt60, 0.1, 'RT60');
  assert.equal(m.selfOscillates, false);

  const burst = noiseBurst(0.02, -12, SR);
  const echo = concat([0.3, burst, 0.23, burst.map((v) => v * 0.5), 0.23, burst.map((v) => v * 0.25), 2], SR);
  for (let i = 0; i < echo.length; i++) echo[i] += 1e-5 * (rng.next() - 0.5);
  const e = decayMeasures(echo, SR, { burstAt: 0.3, noiseSec: 0.3 });
  near(e.echoMs, 250, 6, 'first echo');
  near(e.echoRatioDb, -6, 1, 'second echo against the first');
});

test('modulationMeasures: tremolo rate and depth, vibrato rate and depth', () => {
  const tone = sine(220, 5, -6, SR);
  const trem = tone.map((v, i) => v * (1 - 0.25 * (1 + Math.sin((2 * Math.PI * 4 * i) / SR))));
  const t = modulationMeasures(trem, SR, SR * 0.5, SR * 4.9, 220);
  near(t.ampRateHz, 4, 0.1, 'tremolo rate');
  near(t.ampDepthDb, 6, 1, 'tremolo depth (1 down to 0.5)');

  // Vibrato: ±20 cents at 2 Hz.
  let phase = 0;
  const vib = new Float32Array(SR * 5);
  for (let i = 0; i < vib.length; i++) {
    phase += (2 * Math.PI * 220 * 2 ** ((20 * Math.sin((2 * Math.PI * 2 * i) / SR)) / 1200)) / SR;
    vib[i] = 0.5 * Math.sin(phase);
  }
  const v = modulationMeasures(vib, SR, SR * 0.5, SR * 4.9, 220);
  near(v.pitchRateHz, 2, 0.1, 'vibrato rate');
  near(v.pitchDepthCents, 20, 4, 'vibrato depth');
  assert.equal(v.ampRateHz, null, 'no level wobble');
});

test('settleTimeMs times a compressor-like overshoot', () => {
  const frameSec = 0.002;
  // Jumps to 0 dB and settles to -6 dB with a 20 ms time constant (63% at 20 ms).
  const env = Array.from({ length: 200 }, (_, i) => -6 + 6 * Math.exp((-i * frameSec) / 0.02));
  near(settleTimeMs(env, frameSec, 'down'), 20, 3, 'attack');
  assert.equal(settleTimeMs(Array(50).fill(-6), frameSec, 'down'), null, 'no movement, no time');
});

test('every probe analyses its own clean stimulus without errors', () => {
  for (const [kind, probe] of Object.entries(PROBES)) {
    const { signal, meta } = probe.make(SR, -18);
    assert.ok(signal.length > SR * 0.5, `${kind} plays long enough`);
    assert.ok(signal.every((v) => Math.abs(v) <= dbToGain(-18) + 1e-6), `${kind} stays under the test level`);
    const metrics = probe.analyse(signal, meta, SR, signal);
    assert.equal(typeof metrics, 'object', kind);
  }
  const drive = PROBES.drive.analyse(...(({ signal, meta }) => [signal, meta, SR])(PROBES.drive.make(SR, -18)));
  assert.deepEqual(drive.points.map((p) => p.inDb), [-12, -6, 0]);
  near(drive.points[2].levelDb, -21, 0.1, 'loudest drive step is the test level');
});
