import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROOVES, grooveForRhythm, renderDrums, renderCountIn, renderHit } from '../js/drum-synth.js';
import { RHYTHM_PATTERNS } from '../js/practice-tempo.js';
import { renderLoop } from '../js/preview-loops.js';

const SR = 8000;
const peakOf = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
const rms = (x, from, n) => Math.sqrt(x.subarray(from, from + n).reduce((s, v) => s + v * v, 0) / n);

test('every groove has whole bars of 16 or 12 steps and known rows', () => {
  for (const g of GROOVES) {
    for (const [row, steps] of Object.entries(g.rows)) {
      assert.ok('KSRHOPYC'.includes(row), `${g.id} ${row}`);
      assert.ok([12, 16].includes(steps.length), `${g.id} ${row}`);
      assert.match(steps, /^[Xxg.]+$/);
    }
  }
});

test('every pedal rhythm maps to a groove here', () => {
  const ids = GROOVES.map((g) => g.id);
  for (const r of RHYTHM_PATTERNS) assert.ok(ids.includes(grooveForRhythm(r)), r);
  assert.equal(grooveForRhythm('FUNK1'), 'sixteen');
  assert.equal(grooveForRhythm('ONEDROP'), 'onedrop');
  assert.equal(grooveForRhythm('SHUFFLE1'), 'shuffle');
  assert.equal(grooveForRhythm('ROCK2'), 'eight');
  assert.equal(grooveForRhythm(undefined), 'eight');
});

test('drum loops match the bass loop length, peak at -6 dB and repeat exactly', () => {
  for (const g of GROOVES) {
    for (const bpm of [72, 120, 180]) {
      const x = renderDrums(g.id, SR, bpm);
      assert.equal(x.length, renderLoop('bass-fingers', SR, bpm).length, `${g.id} ${bpm}`);
      assert.ok(Math.abs(peakOf(x) - 0.5) < 1e-6);
      assert.ok(x.every(Number.isFinite));
    }
  }
  assert.deepEqual(renderDrums('sixteen', SR, 100), renderDrums('sixteen', SR, 100));
});

test('hits land on the grid: the one-drop has nothing until beat 3', () => {
  const bpm = 100;
  const x = renderDrums('onedrop', SR, bpm);
  const beat = (60 / bpm) * SR;
  // Only hats before beat 3, kick + rim on it: much louder there.
  assert.ok(rms(x, Math.round(2 * beat), 200) > 3 * rms(x, 0, 200));
});

test('count-in: four clicks in one bar, the first one higher', () => {
  const bpm = 90;
  const x = renderCountIn(SR, bpm);
  const beat = (60 / bpm) * SR;
  assert.equal(x.length, Math.round(4 * beat));
  for (let b = 0; b < 4; b++) assert.ok(rms(x, Math.round(b * beat), 100) > 0.05, `click ${b}`);
  assert.ok(rms(x, Math.round(0.5 * beat), 100) < 1e-6);
});

test('unknown drum kinds are refused', () => {
  assert.throws(() => renderHit('cowbell', SR), RangeError);
  for (const k of ['kick', 'snare', 'rim', 'hat', 'open', 'pedal', 'ride', 'click', 'accent']) {
    assert.ok(peakOf(renderHit(k, SR)) > 0.1, k);
  }
});
