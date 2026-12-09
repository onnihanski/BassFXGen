import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rms, matchGains, recipeLabel, soundKey, blindOrder, MAX_DB } from '../js/ab-compare.js';

const db = (x) => 20 * Math.log10(x);

test('rms over one or more channels', () => {
  assert.equal(rms([new Float32Array([1, -1, 1, -1])]), 1);
  assert.ok(Math.abs(rms([new Float32Array([0.5, 0.5]), new Float32Array([0, 0])]) - Math.sqrt(0.125)) < 1e-9);
  assert.equal(rms([]), 0);
});

test('matched gains meet in the middle', () => {
  const { a, b } = matchGains(0.1, 0.4); // B is 12 dB louder
  assert.ok(Math.abs(db(a) - 6.02) < 0.01);
  assert.ok(Math.abs(db(b) + 6.02) < 0.01);
  assert.ok(Math.abs(0.1 * a - 0.4 * b) < 1e-9);
  assert.deepEqual(matchGains(0.2, 0.2), { a: 1, b: 1 });
});

test('matched gains are capped and ignore silence', () => {
  const { a, b } = matchGains(0.001, 1);
  assert.ok(Math.abs(db(a) - MAX_DB) < 1e-9 && Math.abs(db(b) + MAX_DB) < 1e-9);
  assert.deepEqual(matchGains(0, 0.3), { a: 1, b: 1 });
  assert.deepEqual(matchGains(NaN, 0.3), { a: 1, b: 1 });
});

test('recipe labels', () => {
  assert.equal(recipeLabel({ style: { label: 'Funk, Slap' }, seed: 12, slots: [] }), 'Funk, Slap, seed 12');
  assert.equal(recipeLabel({ patchName: 'GIG 1', seed: null, slots: [] }), 'GIG 1');
  assert.equal(recipeLabel({ seed: null, slots: [{ name: 'OptComp' }, { name: 'SVT' }] }), 'OptComp + SVT');
  assert.equal(recipeLabel(null), '');
});

test('the sound key changes with knobs, footswitches and level, not with names', () => {
  const r = { patchName: 'X', level: 80, slots: [{ effectId: 'a', values: { VOL: 50 } }] };
  const k = soundKey(r);
  assert.equal(soundKey({ ...r, patchName: 'Y' }), k);
  assert.notEqual(soundKey({ ...r, level: 70 }), k);
  assert.notEqual(soundKey({ ...r, slots: [{ effectId: 'a', values: { VOL: 51 } }] }), k);
  assert.notEqual(soundKey({ ...r, slots: [{ effectId: 'a', off: true, values: { VOL: 50 } }] }), k);
});

test('blind order', () => {
  assert.deepEqual(blindOrder(0.2), { 1: 'A', 2: 'B' });
  assert.deepEqual(blindOrder(0.7), { 1: 'B', 2: 'A' });
});
