import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { validateChain, MAX_EFFECTS } from '../js/rules.js';

const { effects } = JSON.parse(
  readFileSync(new URL('../data/effects.json', import.meta.url), 'utf8')
);
const byId = new Map(effects.map((e) => [e.id, e]));
const SEEDS = Array.from({ length: 1000 }, (_, i) => i * 7919 + 1);

test('random recipes always follow the rules', () => {
  for (const seed of SEEDS) {
    const { slots } = generateRandom(effects, seed);
    assert.ok(slots.length >= 1 && slots.length <= MAX_EFFECTS, `seed ${seed}`);
    assert.deepEqual(validateChain(slots, byId), [], `seed ${seed}`);
  }
});

test('never more than one amp', () => {
  for (const seed of SEEDS) {
    const amps = generateRandom(effects, seed, { size: 5 }).slots.filter((s) => s.category === 'BASS AMP');
    assert.ok(amps.length <= 1, `seed ${seed}`);
  }
});

test('same seed gives the same recipe', () => {
  for (const seed of [0, 1, 42, 4294967295]) {
    assert.deepEqual(generateRandom(effects, seed), generateRandom(effects, seed));
  }
});

test('different seeds give different recipes', () => {
  const recipes = new Set(SEEDS.slice(0, 50).map((s) => JSON.stringify(generateRandom(effects, s).slots)));
  assert.ok(recipes.size > 45);
});

test('size option sets the number of effects', () => {
  for (let size = 1; size <= MAX_EFFECTS; size++) {
    assert.equal(generateRandom(effects, 123, { size }).slots.length, size);
  }
  assert.throws(() => generateRandom(effects, 1, { size: 6 }), RangeError);
  assert.throws(() => generateRandom(effects, 1, { size: 0 }), RangeError);
});
