import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateChain, isValidValue, categoryRank, CATEGORY_ORDER } from '../js/rules.js';

const { effects } = JSON.parse(
  readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8')
);
const byId = new Map(effects.map((e) => [e.id, e]));

// A slot with the lowest valid value for every param.
function slot(effectId) {
  const values = {};
  for (const p of byId.get(effectId).params) {
    values[p.name] = p.type === 'list' ? p.values[0] : p.min;
  }
  return { effectId, values };
}

test('every effect in the data has a place in the order', () => {
  for (const e of effects) assert.notEqual(categoryRank(e.category), -1, e.id);
});

test('a valid chain has no errors', () => {
  const chain = ['dynamic-compressor', 'bass-over-drive', 'fliptop', 'analog-delay', 'room-reverb'].map(slot);
  assert.deepEqual(validateChain(chain, byId), []);
});

test('more than 5 effects is rejected', () => {
  const chain = [
    'dynamic-compressor', 'envelope-filter', 'bass-over-drive', 'dark-overdrive', 'fliptop', 'room-reverb',
  ].map(slot);
  assert.ok(validateChain(chain, byId).some((e) => e.includes('too many effects')));
});

test('two amps are rejected', () => {
  const chain = ['fliptop', 'ag-750'].map(slot);
  assert.ok(validateChain(chain, byId).some((e) => e.includes('too many BASS AMP')));
});

test('wrong order is rejected', () => {
  const chain = ['room-reverb', 'dynamic-compressor'].map(slot);
  assert.ok(validateChain(chain, byId).some((e) => e.includes('out of order')));
  // A chain reordered by hand: order is not checked, everything else still is.
  assert.ok(!validateChain(chain, byId, undefined, { checkOrder: false }).some((e) => e.includes('out of order')));
});

test('out-of-range and wrong-step values are rejected', () => {
  const tone = { name: 'TONE', type: 'range', min: 0, max: 100 };
  const eq = { name: 'BASS', type: 'range', min: -20, max: 20, decimals: 1 };
  const knee = { name: 'KNEE', type: 'list', values: ['SOFT', 'HARD'] };
  assert.equal(isValidValue(tone, 50), true);
  assert.equal(isValidValue(tone, 101), false);
  assert.equal(isValidValue(tone, 2.5), false);
  assert.equal(isValidValue(eq, -12.3), true);
  assert.equal(isValidValue(eq, 1.25), false);
  assert.equal(isValidValue(knee, 'HARD'), true);
  assert.equal(isValidValue(knee, 'MEDIUM'), false);

  const bad = slot('chorus-one');
  bad.values.MIX = 150;
  assert.ok(validateChain([bad], byId).some((e) => e.includes('MIX')));
});

test('category order matches CLAUDE.md', () => {
  assert.deepEqual(CATEGORY_ORDER, [
    'DYNAMICS', 'PITCH SHIFT', 'SYNTH', 'FILTER', 'PEDAL', 'SFX',
    'DRIVE', 'PREAMP', 'BASS AMP', 'MODULATION', 'DELAY', 'REVERB',
  ]);
});
