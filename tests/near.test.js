// "More like this" (#121): generateNear makes a recipe close to the parent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  generateRandom, generateFromStyle, generateNear, NEAR_DISTANCES, GAIN_CAP, GAIN_PARAMS, recipeToText,
} from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { isOnGrid } from '../js/param-grid.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { effects } = read('../vendor/msplus-kit/data/b2four/effects.json');
const styles = read('../data/styles.json');
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const byId = new Map(effects.map((e) => [e.id, e]));

// Mean knob move as a fraction of each range, over all kept range knobs.
function meanMove(parent, child) {
  let sum = 0;
  let n = 0;
  child.slots.forEach((slot, i) => {
    if (slot.effectId !== parent.slots[i].effectId) return;
    for (const p of byId.get(slot.effectId).params) {
      if (p.type !== 'range' || p.max === p.min || p.stepsByMode) continue;
      sum += Math.abs(slot.values[p.name] - parent.slots[i].values[p.name]) / (p.max - p.min);
      n++;
    }
  });
  return n ? sum / n : 0;
}

test('same parent and seed give the same variation', () => {
  const parent = generateRandom(effects, 7);
  assert.deepEqual(generateNear(effects, parent, 99), generateNear(effects, parent, 99));
  assert.notDeepEqual(generateNear(effects, parent, 99), generateNear(effects, parent, 100));
});

test('variations follow the rules, stay in range and on the real knob steps', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const parent = generateRandom(effects, seed);
    for (const distance of Object.values(NEAR_DISTANCES)) {
      const child = generateNear(effects, parent, seed + 1000, { distance });
      assert.deepEqual(validateChain(child.slots, byId), [], `seed ${seed}`);
      child.slots.forEach((slot, i) => {
        assert.equal(slot.category, parent.slots[i].category, 'a swap stays in its category');
        for (const p of byId.get(slot.effectId).params) {
          const v = slot.values[p.name];
          if (p.type === 'list') assert.ok(p.values.includes(v), `${slot.effectId} ${p.name}`);
          else assert.ok(isOnGrid(p, v, slot.values), `${slot.effectId} ${p.name} = ${v}`);
          if (GAIN_PARAMS.includes(p.name) && p.type === 'range') assert.ok(v <= Math.max(GAIN_CAP, p.min), `${p.name} ${v}`);
        }
      });
    }
  }
});

test('distance 0 changes nothing; a bigger distance moves knobs further', () => {
  const parent = generateRandom(effects, 3, { size: 5 });
  const same = generateNear(effects, parent, 1, { distance: 0 });
  assert.deepEqual(same.slots, parent.slots);
  let nudge = 0;
  let shake = 0;
  for (let seed = 0; seed < 40; seed++) {
    nudge += meanMove(parent, generateNear(effects, parent, seed, { distance: NEAR_DISTANCES.nudge }));
    shake += meanMove(parent, generateNear(effects, parent, seed, { distance: NEAR_DISTANCES.shake }));
  }
  assert.ok(nudge > 0 && shake > nudge * 2, `nudge ${nudge}, shake ${shake}`);
});

test('locked and switched-off slots are kept; the parent order is kept', () => {
  const parent = generateRandom(effects, 11, { size: 4 });
  parent.slots[0].locked = true;
  parent.slots[1].off = true;
  parent.slots.reverse(); // a hand-set order
  for (let seed = 0; seed < 30; seed++) {
    const child = generateNear(effects, parent, seed, { distance: NEAR_DISTANCES.shake });
    const locked = parent.slots.findIndex((s) => s.locked);
    assert.deepEqual(child.slots[locked], parent.slots[locked]);
    assert.equal(child.slots.findIndex((s) => s.off), parent.slots.findIndex((s) => s.off));
    assert.deepEqual(child.slots.map((s) => s.category), parent.slots.map((s) => s.category));
  }
});

test('a hand-set gain above the cap may stay but never climbs', () => {
  const muff = effects.find((e) => e.params.some((p) => p.name === 'GAIN' && p.type === 'range' && p.max >= 60));
  const gain = muff.params.find((p) => p.name === 'GAIN');
  const values = Object.fromEntries(muff.params.map((p) => [p.name, p.type === 'list' ? p.values[0] : p.min]));
  values.GAIN = 50;
  const parent = { seed: null, edited: true, slots: [{ effectId: muff.id, name: muff.name, category: muff.category, values }] };
  for (let seed = 0; seed < 60; seed++) {
    const v = generateNear([muff], parent, seed, { distance: NEAR_DISTANCES.shake }).slots[0].values.GAIN;
    assert.ok(v <= 50 && v >= gain.min, `${v}`);
  }
});

test('swaps happen at about the distance rate', () => {
  let swaps = 0;
  let slots = 0;
  for (let seed = 0; seed < 200; seed++) {
    const parent = generateRandom(effects, seed);
    const child = generateNear(effects, parent, seed, { distance: 0.25 });
    child.slots.forEach((s, i) => { slots++; if (s.effectId !== parent.slots[i].effectId) swaps++; });
  }
  const rate = swaps / slots;
  assert.ok(rate > 0.15 && rate < 0.3, `swap rate ${rate}`);
});

test('the variation says what it came from; a style stays', () => {
  const parent = generateFromStyle(effects, styles, 4, { genre: 'funk' });
  const child = generateNear(effects, parent, 8);
  assert.deepEqual(child.style, parent.style);
  assert.deepEqual(child.near, { distance: NEAR_DISTANCES.vary, of: 'seed 4' });
  assert.match(recipeToText(child, byId).split('\n')[0], /\(variation of seed 4, seed 8\)$/);
  assert.equal(generateNear(effects, child, 9).near.of, 'a variation');
  assert.equal(generateNear(effects, { ...parent, edited: true, seed: null }, 9).near.of, 'an edited recipe');
});

test('works for the G2 Four too', () => {
  const g2ById = new Map(g2.map((e) => [e.id, e]));
  for (let seed = 1; seed <= 40; seed++) {
    const parent = generateRandom(g2, seed, { pedal: PEDALS.g2four });
    const child = generateNear(g2, parent, seed, { pedal: PEDALS.g2four, distance: NEAR_DISTANCES.shake });
    assert.equal(child.pedal, 'g2four');
    assert.ok(child.slots.every((s) => !g2ById.get(s.effectId).addon || parent.slots.some((p) => p.effectId === s.effectId)),
      'no add-on that is not installed is swapped in');
  }
});
