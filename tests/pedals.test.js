// Pedal profiles (js/pedals.js): the fields the app reads instead of checking pedal ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PEDALS, DEFAULT_PEDAL, getPedal, pedalLabel } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

for (const pedal of Object.values(PEDALS)) {
  test(`${pedal.id}: profile has the fields the app reads`, () => {
    assert.equal(PEDALS[pedal.id], pedal, 'key and id match');
    assert.ok(['bass', 'guitar'].includes(pedal.instrument), 'instrument is bass or guitar');
    assert.equal(typeof pedal.family, 'string');
    assert.equal(typeof pedal.pedalEffects, 'boolean');
    assert.equal(typeof pedal.calibration, 'boolean');
    assert.ok(pedal.maxOtherEffects <= pedal.maxEffects);
    assert.ok(pedal.categoryOrder.length > 0);
  });

  test(`${pedal.id}: every effect category is in the chain order, PEDAL only if the pedal has pedal effects`, () => {
    const categories = new Set(read(pedal.effectsPath).effects.map((e) => e.category));
    for (const category of categories) assert.ok(pedal.categoryOrder.includes(category), `${category} has no place in the order`);
    assert.equal(categories.has('PEDAL'), pedal.pedalEffects);
  });
}

test('only the B2 Four can be calibrated (calibrate.html measures it)', () => {
  assert.deepEqual(Object.values(PEDALS).filter((p) => p.calibration).map((p) => p.id), ['b2four']);
});

test('getPedal and pedalLabel', () => {
  assert.equal(getPedal('b2four'), DEFAULT_PEDAL);
  assert.throws(() => getPedal('nope'), RangeError);
  assert.equal(pedalLabel(PEDALS.b2four), 'B2 Four (bass)');
  assert.equal(pedalLabel(PEDALS.g2four), 'G2 Four (guitar)');
});
