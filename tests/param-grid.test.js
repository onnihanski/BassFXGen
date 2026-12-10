import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { gridOf, snapToGrid, isOnGrid, linkValues } from '../js/param-grid.js';
import { generateRandom } from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { stepValue, valueAtPosition } from '../js/pedal.js';
import { startValues } from '../js/library.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
const byId = new Map(effects.map((e) => [e.id, e]));
const param = (id, name) => byId.get(id).params.find((p) => p.name === name);

test('plain knobs keep steps of 1, or 0.1 with decimals', () => {
  assert.deepEqual(gridOf({ min: 0, max: 3 }), [0, 1, 2, 3]);
  assert.deepEqual(gridOf({ min: 1, max: 1.3, decimals: 1 }), [1, 1.1, 1.2, 1.3]);
});

test('EQ and amp tone knobs move in 0.5 dB steps (#27)', () => {
  const eq = param('bass-graphic-eq', '50Hz');
  assert.equal(gridOf(eq).length, 49);
  assert.ok(isOnGrid(eq, 3.5));
  assert.ok(!isOnGrid(eq, 3.2));
  assert.equal(snapToGrid(eq, 3.2), 3);
  assert.ok(isOnGrid(param('fliptop', 'BASS'), -19.5));
});

test('other knob steps from #27', () => {
  assert.deepEqual(gridOf(param('1073-preamp', 'GAIN')), [20, 25, 30, 35, 40, 45, 50]);
  assert.ok(!isOnGrid(param('splitter', 'LO'), 3));
  assert.ok(isOnGrid(param('bass-detune', 'CENT'), -48));
  const q = gridOf(param('bass-parametric-eq', 'Q'));
  assert.deepEqual(q.slice(44, 48), [4.9, 5, 5.5, 6]);
  assert.equal(q.at(-1), 16);
  const shift = gridOf(param('bass-polyphonic-pitch-shifter', 'SHIFT'));
  assert.deepEqual(shift.slice(0, 3), [-24, -12, -11]);
  assert.ok(!shift.includes(0));
  assert.equal(shift.length, 25);
  assert.ok(!param('solid-preamp', 'LO-FREQ').values.includes('48 Hz'));
  assert.ok(param('solid-preamp', 'HI-FREQ').values.includes('10.0 kHz'));
});

test('delay TIME: 1 ms steps in SHORT up to 599, 10 ms steps in LONG from 600', () => {
  const time = param('delay', 'TIME');
  assert.deepEqual(gridOf(time, { MODE: 'SHORT' }).slice(-2), [598, 599]);
  assert.deepEqual(gridOf(time, { MODE: 'LONG' }).slice(0, 3), [600, 610, 620]);
  assert.equal(gridOf(time, { MODE: 'LONG' }).at(-1), 4000);
  assert.ok(!isOnGrid(time, 700, { MODE: 'SHORT' }));
  assert.ok(!isOnGrid(time, 605));
  assert.deepEqual(gridOf(param('reverse-delay', 'TIME'), { MODE: 'SHORT' })[0], 10);
  assert.equal(gridOf(param('tape-echo', 'TIME')).at(-1), 2000);
});

test('MODE follows TIME, and TIME follows a MODE change', () => {
  const delay = byId.get('delay');
  assert.equal(linkValues(delay, { TIME: 700, MODE: 'SHORT' }).MODE, 'LONG');
  assert.equal(linkValues(delay, { TIME: 300, MODE: 'LONG' }).MODE, 'SHORT');
  assert.deepEqual(linkValues(delay, { TIME: 300, MODE: 'LONG' }, 'MODE'), { TIME: 600, MODE: 'LONG' });
  assert.deepEqual(linkValues(delay, { TIME: 2000, MODE: 'SHORT' }, 'MODE'), { TIME: 599, MODE: 'SHORT' });
  assert.deepEqual(linkValues(delay, { TIME: 450, MODE: 'SHORT' }), { TIME: 450, MODE: 'SHORT' });
});

test('generated recipes only use values the pedal has, with matching delay MODE', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const recipe = generateRandom(effects, seed, { includePedal: true });
    assert.deepEqual(validateChain(recipe.slots, byId), [], `seed ${seed}`);
  }
});

test('turning a knob only lands on the pedal values', () => {
  const time = param('delay', 'TIME');
  assert.equal(stepValue(time, 599, 1), 600);
  assert.equal(stepValue(time, 600, 1), 610);
  assert.equal(stepValue(time, 610, -1), 600);
  assert.equal(stepValue(param('bass-graphic-eq', '50Hz'), 0, 1), 0.5);
  assert.equal(stepValue(param('bass-polyphonic-pitch-shifter', 'SHIFT'), -1, 1), 1);
  assert.ok(isOnGrid(time, valueAtPosition(time, 0.37)));
});

test('library start values are on the grid', () => {
  for (const effect of effects) {
    const values = startValues(effect);
    assert.deepEqual(validateChain([{ effectId: effect.id, category: effect.category, values }], byId, undefined,
      { checkOrder: false }).filter((p) => !/PEDAL|category/i.test(p)), [], effect.id);
  }
});

// isOnGrid works the answer out with arithmetic (fast); it must agree with a
// lookup in the full list for every knob of both pedals, on and off the grid.
test('isOnGrid agrees with the full grid for every range knob', () => {
  const g2 = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/g2four/effects.json', import.meta.url))).effects;
  for (const effect of [...effects, ...g2]) {
    for (const p of effect.params.filter((q) => q.type === 'range')) {
      const modes = p.stepsByMode
        ? [null, ...Object.keys(p.stepsByMode).filter((k) => k !== 'param').map((m) => ({ [p.stepsByMode.param]: m }))]
        : [null];
      for (const values of modes) {
        const grid = gridOf(p, values);
        const probes = new Set([p.min - 1, p.max + 1, NaN, Infinity]);
        for (let i = 0; i < grid.length; i += Math.max(1, Math.floor(grid.length / 40))) {
          probes.add(grid[i]);
          probes.add(grid[i] + 0.05);
          probes.add(grid[i] + 0.5);
          probes.add(Number((grid[i] + 0.1).toFixed(1)));
        }
        for (const v of probes) {
          const expected = grid.some((g) => Math.abs(g - v) < 1e-9);
          assert.equal(isOnGrid(p, v, values), expected, `${effect.id} ${p.name} ${v} ${JSON.stringify(values)}`);
        }
      }
    }
  }
});

test('gridOf gives the same list again without rebuilding it', () => {
  const time = effects.flatMap((e) => e.params).find((p) => p.stepsByMode);
  assert.equal(gridOf(time), gridOf(time));
  assert.notEqual(gridOf(time, { MODE: 'SHORT' }), gridOf(time, { MODE: 'LONG' }));
  assert.ok(Object.isFrozen(gridOf(time)));
});
