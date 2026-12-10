// Turning the knobs on the recipe card (issue #38): the value helpers in pedal.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stepValue, valueAtPosition, pageSteps, stepSize, knobPosition } from '../js/pedal.js';
import { isValidValue } from '../js/rules.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const params = [...read('../vendor/msplus-kit/data/b2four/effects.json').effects, ...read('../vendor/msplus-kit/data/g2four/effects.json').effects]
  .flatMap((e) => e.params);

const whole = { name: 'GAIN', type: 'range', min: 0, max: 100 };
const tenths = { name: 'RATIO', type: 'range', min: 1, max: 10, decimals: 1 };
const list = { name: 'MODE', type: 'list', values: ['SHORT', 'LONG'] };

test('stepValue moves one step and stays in range', () => {
  assert.equal(stepValue(whole, 50, 1), 51);
  assert.equal(stepValue(whole, 100, 1), 100);
  assert.equal(stepValue(whole, 0, -5), 0);
  assert.equal(stepValue(tenths, 3.4, 1), 3.5);
  assert.equal(stepValue(tenths, 9.95, 1), 10);
  assert.equal(stepValue(list, 'SHORT', 1), 'LONG');
  assert.equal(stepValue(list, 'LONG', 1), 'LONG');
  assert.equal(stepValue(list, 'LONG', 1, { wrap: true }), 'SHORT');
  assert.equal(stepValue(list, 'SHORT', -1, { wrap: true }), 'LONG');
});

test('valueAtPosition maps 0..1 to the range and back', () => {
  assert.equal(valueAtPosition(whole, 0), 0);
  assert.equal(valueAtPosition(whole, 1), 100);
  assert.equal(valueAtPosition(whole, 0.5), 50);
  assert.equal(valueAtPosition(whole, 2), 100);
  assert.equal(valueAtPosition(tenths, 0.5), 5.5);
  assert.equal(valueAtPosition(list, 0.4), 'SHORT');
  assert.equal(valueAtPosition(list, 0.6), 'LONG');
  assert.equal(stepSize(tenths), 0.1);
  assert.equal(pageSteps(whole), 10);
  assert.equal(pageSteps(list), 1);
});

test('every knob of every effect only ever turns to a valid value', () => {
  for (const param of params) {
    for (let i = 0; i <= 40; i++) {
      const v = valueAtPosition(param, i / 40);
      assert.ok(isValidValue(param, v), `${param.name} at ${i / 40}: ${v}`);
      for (const steps of [1, -1, pageSteps(param), -pageSteps(param)]) {
        const next = stepValue(param, v, steps);
        assert.ok(isValidValue(param, next), `${param.name} ${v} + ${steps}: ${next}`);
      }
    }
    // The ends of the travel are the ends of the range.
    assert.equal(knobPosition(param, valueAtPosition(param, 0)), 0);
    assert.equal(knobPosition(param, valueAtPosition(param, 1)), param.type === 'list' && param.values.length < 2 ? 0 : 1);
  }
});
