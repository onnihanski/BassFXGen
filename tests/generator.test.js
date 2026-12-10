import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom, formatValue, recipeToText } from '../js/generator.js';
import { validateChain, MAX_EFFECTS } from '../js/rules.js';

const { effects } = JSON.parse(
  readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8')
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

test('formatValue keeps the PDF decimals', () => {
  assert.equal(formatValue({ type: 'range', min: -20, max: 20, decimals: 1 }, -3), '-3.0');
  assert.equal(formatValue({ type: 'range', min: 0, max: 100 }, 42), '42');
  assert.equal(formatValue({ type: 'list', values: ['OFF', 'ON'] }, 'ON'), 'ON');
});

test('recipeToText lists every slot and knob', () => {
  const recipe = generateRandom(effects, 7, { size: 3 });
  const lines = recipeToText(recipe, byId).split('\n');
  assert.equal(lines[0], 'B2 Four recipe (seed 7)');
  assert.equal(lines.length, 1 + 3 * 2);
  recipe.slots.forEach((slot, i) => {
    assert.ok(lines[1 + i * 2].startsWith(`${i + 1}. ${slot.name}`));
    for (const name of Object.keys(slot.values)) assert.ok(lines[2 + i * 2].includes(name));
  });
});

// A seed only recreates a recipe with the same effect data, so this check uses
// the first 10 effects the data had when the expected recipe was recorded.
const FIRST_TEN = [
  'dynamic-compressor', 'envelope-filter', 'bass-over-drive', 'dark-overdrive', 'bass-driver-preamp',
  'chorus-one', 'analog-delay', 'room-reverb', 'fliptop', 'ag-750',
].map((id) => byId.get(id));

test('seed 42 still gives the same recipe as before locking existed', () => {
  const { slots } = generateRandom(FIRST_TEN, 42);
  assert.deepEqual(slots.map((s) => s.effectId), ['dynamic-compressor', 'bass-over-drive', 'ag-750', 'analog-delay']);
  assert.deepEqual(slots[0].values, { SENSE: 2, ATTACK: 'FAST', TONE: 75, VOL: 31 });
  // Was 743 before #27: above 600 ms the pedal's delay TIME moves in 10 ms steps.
  assert.equal(slots[3].values.TIME, 175);
  assert.ok(slots.every((s) => s.locked === false));
});

// Locks a pseudo-random subset of a recipe's slots, chosen by `mask` bits.
function lockSome(recipe, mask) {
  return recipe.slots.filter((_, i) => mask & (1 << i));
}

test('locked slots are kept with the same values', () => {
  for (const seed of SEEDS.slice(0, 300)) {
    const first = generateRandom(effects, seed);
    const locked = lockSome(first, seed);
    const next = generateRandom(effects, seed + 1, { locked });
    for (const lockedSlot of locked) {
      const kept = next.slots.find((s) => s.effectId === lockedSlot.effectId);
      assert.ok(kept, `seed ${seed}: ${lockedSlot.effectId} missing`);
      assert.equal(kept.locked, true);
      assert.deepEqual(kept.values, lockedSlot.values);
    }
    assert.equal(next.slots.filter((s) => s.locked).length, locked.length);
  }
});

test('re-rolls with locks still follow the rules and never repeat an effect', () => {
  for (const seed of SEEDS) {
    const locked = lockSome(generateRandom(effects, seed), seed >> 3);
    const { slots } = generateRandom(effects, seed + 99, { locked });
    assert.deepEqual(validateChain(slots, byId), [], `seed ${seed}`);
    assert.equal(new Set(slots.map((s) => s.effectId)).size, slots.length, `seed ${seed}`);
    assert.ok(slots.length >= locked.length);
  }
});

test('same seed and same locks give the same recipe', () => {
  const locked = generateRandom(effects, 5).slots.slice(0, 2);
  assert.deepEqual(generateRandom(effects, 77, { locked }), generateRandom(effects, 77, { locked }));
});

test('locked slots are not changed by the generator', () => {
  const locked = generateRandom(effects, 5).slots.slice(0, 2);
  const before = structuredClone(locked);
  const result = generateRandom(effects, 77, { locked });
  result.slots[0].values.VOL = -1;
  assert.deepEqual(locked, before);
});

test('impossible locks are rejected', () => {
  const amp = (id) => ({ effectId: id, name: id, category: 'BASS AMP', values: {} });
  assert.throws(() => generateRandom(effects, 1, { locked: [amp('fliptop'), amp('ag-750')] }), RangeError);
  const two = generateRandom(effects, 9, { size: 2 }).slots;
  assert.throws(() => generateRandom(effects, 1, { locked: two, size: 1 }), RangeError);
  assert.throws(() => generateRandom(effects, 1, { locked: [two[0], two[0]] }), RangeError);
});

test('recipeToText notes locked slots', () => {
  const locked = generateRandom(effects, 5).slots.slice(0, 2);
  const text = recipeToText(generateRandom(effects, 77, { locked }), byId);
  assert.ok(text.startsWith('B2 Four recipe (seed 77, 2 locked)'));
});

test('PEDAL effects are left out unless includePedal is set', () => {
  const wah = {
    id: 'test-wah', name: 'TEST WAH', category: 'PEDAL',
    params: [{ name: 'FREQ', type: 'range', min: 0, max: 100 }],
  };
  const withPedal = [...effects, wah];
  const has = (recipe) => recipe.slots.some((s) => s.category === 'PEDAL');

  assert.ok(SEEDS.every((seed) => !has(generateRandom(withPedal, seed))));
  assert.ok(SEEDS.some((seed) => has(generateRandom(withPedal, seed, { includePedal: true }))));
});

test('copy text says when a recipe was edited by hand (#38)', () => {
  const effectsById = new Map(effects.map((e) => [e.id, e]));
  const recipe = { ...generateRandom(effects, 5), seed: null, edited: true };
  const text = recipeToText(recipe, effectsById);
  assert.match(text.split('\n')[0], /\(edited\)/);
  assert.doesNotMatch(text, /seed null/);
});

test('copy text marks an effect that is off (#38)', () => {
  const effectsById = new Map(effects.map((e) => [e.id, e]));
  const recipe = generateRandom(effects, 5);
  recipe.slots[0].off = true;
  const lines = recipeToText(recipe, effectsById).split('\n');
  assert.match(lines[1], /\(off\)$/);
  assert.doesNotMatch(lines[3], /\(off\)/);
});

test('copy text includes the patch name and level when set (#38)', () => {
  const effectsById = new Map(effects.map((e) => [e.id, e]));
  const recipe = { ...generateRandom(effects, 5), patchName: 'Dub', level: 90 };
  assert.equal(recipeToText(recipe, effectsById).split('\n')[1], 'Patch name: Dub · Level: 90');
  assert.doesNotMatch(recipeToText(generateRandom(effects, 5), effectsById), /Patch name|Level:/);
});
