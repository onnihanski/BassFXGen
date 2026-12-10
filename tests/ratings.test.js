import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  makeRating, ratingOf, rateRecipe, effectWeights, loadRatings, saveRatings,
  RATINGS_KEY, MAX_RATINGS,
} from '../js/ratings.js';
import { generateRandom, generateFromStyle, weightedShuffle, weightedPick, recipeToText } from '../js/generator.js';
import { createRng } from '../js/random.js';
import { validateChain } from '../js/rules.js';

const { effects } = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8'));
const styles = JSON.parse(readFileSync(new URL('../data/styles.json', import.meta.url), 'utf8'));
const byId = new Map(effects.map((e) => [e.id, e]));
const NOW = new Date('2026-12-08T12:00:00Z');

const recipe = (seed, ...ids) => ({
  seed,
  slots: ids.map((id) => ({ effectId: id, name: byId.get(id).name, category: byId.get(id).category, values: {} })),
});

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    data,
  };
}

// --- ratings list ---

test('makeRating keeps seed, effects, categories and value', () => {
  const r = makeRating(recipe(7, 'dynamic-compressor', 'ag-750'), 1, NOW);
  assert.deepEqual(r, {
    seed: 7, effects: ['dynamic-compressor', 'ag-750'], categories: ['DYNAMICS', 'BASS AMP'],
    values: [{}, {}], value: 1, at: NOW.toISOString(),
  });
  assert.throws(() => makeRating(recipe(7, 'ag-750'), 2), RangeError);
});

test('rating the same recipe again replaces the old rating; 0 removes it', () => {
  const rec = recipe(7, 'ag-750');
  let list = rateRecipe([], rec, 1, NOW);
  assert.equal(ratingOf(list, rec), 1);
  list = rateRecipe(list, rec, -1, NOW);
  assert.equal(list.length, 1);
  assert.equal(ratingOf(list, rec), -1);
  list = rateRecipe(list, rec, 0, NOW);
  assert.deepEqual(list, []);
  assert.equal(ratingOf(list, rec), 0);
});

test('same effects with another seed is another rating', () => {
  const list = rateRecipe(rateRecipe([], recipe(1, 'ag-750'), 1), recipe(2, 'ag-750'), 1);
  assert.equal(list.length, 2);
});

test('the list keeps only the newest MAX_RATINGS', () => {
  let list = [];
  for (let seed = 0; seed < MAX_RATINGS + 5; seed++) list = rateRecipe(list, recipe(seed, 'ag-750'), 1);
  assert.equal(list.length, MAX_RATINGS);
  assert.equal(list[0].seed, 5);
});

// --- weights ---

test('no ratings means every weight is 1', () => {
  const w = effectWeights([], effects);
  assert.equal(w.size, effects.length);
  for (const v of w.values()) assert.equal(v, 1);
});

test('liked effects get heavier, disliked lighter, and the category follows by half', () => {
  const list = [makeRating(recipe(1, 'ag-750'), 1), makeRating(recipe(2, 'dynamic-compressor'), -1)];
  const w = effectWeights(list, effects);
  assert.equal(w.get('ag-750'), 2 ** 0.75);            // effect +1, category +1 × ½
  assert.equal(w.get('dynamic-compressor'), 2 ** -0.75);
  const otherAmp = effects.find((e) => e.category === 'BASS AMP' && e.id !== 'ag-750');
  assert.equal(w.get(otherAmp.id), 2 ** 0.25);         // category only
  const reverb = effects.find((e) => e.category === 'REVERB');
  assert.equal(w.get(reverb.id), 1);
});

test('weights stay between 0.25 and 4', () => {
  const many = (v, id) => Array.from({ length: 50 }, (_, i) => makeRating(recipe(i, id), v));
  const w = effectWeights([...many(1, 'ag-750'), ...many(-1, 'dynamic-compressor')], effects);
  assert.equal(w.get('ag-750'), 4);
  assert.equal(w.get('dynamic-compressor'), 0.25);
});

// --- storage ---

test('save and load round trip', () => {
  const store = memoryStorage();
  const list = rateRecipe([], recipe(3, 'ag-750'), 1, NOW);
  assert.equal(saveRatings(store, list), true);
  assert.deepEqual(loadRatings(store), { ratings: list, ok: true });
});

test('load: empty storage, broken JSON, invalid entries, throwing storage', () => {
  assert.deepEqual(loadRatings(memoryStorage()), { ratings: [], ok: true });
  assert.deepEqual(loadRatings(memoryStorage({ [RATINGS_KEY]: '{oops' })), { ratings: [], ok: false });
  assert.deepEqual(loadRatings(memoryStorage({ [RATINGS_KEY]: '{}' })), { ratings: [], ok: false });
  const good = makeRating(recipe(1, 'ag-750'), -1, NOW);
  const mixed = JSON.stringify([good, { seed: 1, value: 5 }, null, 'x']);
  assert.deepEqual(loadRatings(memoryStorage({ [RATINGS_KEY]: mixed })), { ratings: [good], ok: true });
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.deepEqual(loadRatings(broken), { ratings: [], ok: false });
  assert.equal(saveRatings(broken, []), false);
});

// --- weighted helpers ---

test('weightedPick and weightedShuffle follow the weights', () => {
  const rng = createRng(5);
  const counts = { a: 0, b: 0 };
  const weight = (x) => (x === 'a' ? 4 : 1);
  for (let i = 0; i < 5000; i++) counts[weightedPick(['a', 'b'], weight, rng)]++;
  assert.ok(counts.a / 5000 > 0.75 && counts.a / 5000 < 0.85, JSON.stringify(counts));

  let firsts = 0;
  for (let i = 0; i < 5000; i++) if (weightedShuffle(['a', 'b', 'c'], weight, rng)[0] === 'a') firsts++;
  assert.ok(firsts / 5000 > 0.6 && firsts / 5000 < 0.73, String(firsts)); // 4/6 ≈ 0.67
  assert.deepEqual(weightedShuffle(['a', 'b', 'c'], weight, rng).sort(), ['a', 'b', 'c']);
});

// --- generator with weights ---

test('without weights the generator gives the same recipes as before ratings', () => {
  // Snapshot taken from the generator before ratings were added.
  const ids = (r) => r.slots.map((s) => s.effectId);
  assert.deepEqual(ids(generateRandom(effects, 42)), ['1176-limiter', 'phaser-distortion', 'ts-boost-drive', 'analog-delay']);
  assert.deepEqual(ids(generateRandom(effects, 1234)), ['bass-graphic-eq', 'bass-auto-wah', 'dark-overdrive']);
});

test('same seed and same ratings give the same recipe', () => {
  const weights = effectWeights([makeRating(recipe(1, 'ag-750', 'hd-hall-reverb'), 1)], effects);
  for (const seed of [0, 42, 4294967295]) {
    assert.deepEqual(generateRandom(effects, seed, { weights }), generateRandom(effects, seed, { weights }));
    const choice = { genre: 'funk', playingStyle: 'slap', tone: '' };
    assert.deepEqual(
      generateFromStyle(effects, styles, seed, choice, { weights }),
      generateFromStyle(effects, styles, seed, choice, { weights }),
    );
  }
});

test('mode B: liked effects come up more often, and rules still hold', () => {
  const liked = Array.from({ length: 10 }, (_, i) => makeRating(recipe(i, 'hd-hall-reverb'), 1));
  const weights = effectWeights(liked, effects);
  let plain = 0;
  let biased = 0;
  for (let seed = 0; seed < 500; seed++) {
    if (generateRandom(effects, seed).slots.some((s) => s.effectId === 'hd-hall-reverb')) plain++;
    const r = generateRandom(effects, seed, { weights });
    assert.deepEqual(validateChain(r.slots, byId), [], `seed ${seed}`);
    if (r.slots.some((s) => s.effectId === 'hd-hall-reverb')) biased++;
  }
  assert.ok(biased > plain * 2, `plain ${plain}, biased ${biased}`);
});

test('mode A: weights steer the choice inside a template slot', () => {
  const slot = styles.genres.flatMap((g) => g.slots).find((s) => s.choices.length >= 2);
  const genre = styles.genres.find((g) => g.slots.includes(slot));
  const [a, b] = slot.choices.map((c) => c.effect);
  // Two likes each: few enough that the shared category score doesn't hit the cap.
  const count = (weights, id) => {
    let n = 0;
    for (let seed = 0; seed < 300; seed++) {
      const r = generateFromStyle(effects, styles, seed, { genre: genre.id }, { weights });
      assert.deepEqual(validateChain(r.slots, byId), []);
      if (r.slots.some((s) => s.effectId === id)) n++;
    }
    return n;
  };
  const likeA = effectWeights(Array.from({ length: 2 }, (_, i) => makeRating(recipe(i, a), 1)), effects);
  const likeB = effectWeights(Array.from({ length: 2 }, (_, i) => makeRating(recipe(i, b), 1)), effects);
  assert.ok(count(likeA, a) > count(likeB, a), `${a} vs ${b}`);
});

test('copied text says when the recipe was leaned to ratings', () => {
  const r = generateRandom(effects, 42);
  assert.match(recipeToText(r, byId).split('\n')[0], /\(seed 42\)$/);
  assert.match(recipeToText({ ...r, biased: true }, byId).split('\n')[0], /\(seed 42, leaned to ratings\)$/);
});
