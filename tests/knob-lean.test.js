// Ratings lean knob values, not only effects (#120).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  makeRating, rateRecipe, knobLeanings, knobWeight, likedCentre, topLeanings, forgetKnob,
  loadRatings, saveRatings, LEAN_SHRINK,
} from '../js/ratings.js';
import { generateRandom, generateFromStyle, GAIN_CAP } from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { isOnGrid } from '../js/param-grid.js';

const { effects } = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8'));
const styles = JSON.parse(readFileSync(new URL('../data/styles.json', import.meta.url), 'utf8'));
const byId = new Map(effects.map((e) => [e.id, e]));
const NOW = new Date('2026-12-09T12:00:00Z');

// A one-slot recipe with the given knob values.
const slotRecipe = (seed, id, values) => ({
  seed,
  slots: [{ effectId: id, name: byId.get(id).name, category: byId.get(id).category, values }],
});
const rated = (value, n, id, values) =>
  Array.from({ length: n }, (_, i) => makeRating(slotRecipe(i, id, values), value, NOW));

// A range knob and a list knob to test with.
const rangeEffect = effects.find((e) => e.params.some((p) => p.name === 'TONE' && p.type === 'range' && p.max - p.min >= 50));
const rangeParam = rangeEffect.params.find((p) => p.name === 'TONE');
const listEffect = effects.find((e) => e.params.some((p) => p.type === 'list' && p.values.length >= 3));
const listParam = listEffect.params.find((p) => p.type === 'list' && p.values.length >= 3);

test('a rating keeps the knob values of every slot', () => {
  const r = makeRating(slotRecipe(1, rangeEffect.id, { TONE: 12 }), 1, NOW);
  assert.deepEqual(r.values, [{ TONE: 12 }]);
});

test('old ratings without knob values still load; broken values are dropped, not the rating', () => {
  const store = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } };
  const old = { seed: 1, effects: ['ag-750'], categories: ['BASS AMP'], value: 1, at: NOW.toISOString() };
  const broken = { ...old, seed: 2, values: [1, 2] };
  saveRatings(store, [old, broken], 'b2four');
  const { ratings, ok } = loadRatings(store, 'b2four');
  assert.ok(ok);
  assert.equal(ratings.length, 2);
  assert.ok(!('values' in ratings[0]) && !('values' in ratings[1]));
  assert.equal(knobLeanings(ratings, effects).size, 0);
});

test('knobLeanings keeps range positions 0..1 and list values, likes and dislikes apart', () => {
  const tone = rangeParam.min + 0.25 * (rangeParam.max - rangeParam.min);
  const list = [
    ...rated(1, 2, rangeEffect.id, { TONE: tone }),
    ...rated(-1, 1, rangeEffect.id, { TONE: rangeParam.max }),
    ...rated(1, 1, listEffect.id, { [listParam.name]: listParam.values[1] }),
    ...rated(1, 1, listEffect.id, { [listParam.name]: 'not a value' }),
  ];
  const l = knobLeanings(list, effects);
  const r = l.get(`${rangeEffect.id}|TONE`);
  assert.deepEqual(r.liked, [0.25, 0.25]);
  assert.deepEqual(r.disliked, [1]);
  assert.deepEqual(l.get(`${listEffect.id}|${listParam.name}`).liked, [listParam.values[1]]);
});

test('knobWeight: no ratings means no lean; likes raise nearby values, dislikes lower them, never to 0', () => {
  assert.equal(knobWeight(new Map(), rangeEffect.id, 'TONE'), null);
  assert.equal(knobWeight(null, rangeEffect.id, 'TONE'), null);
  const low = rangeParam.min + 0.1 * (rangeParam.max - rangeParam.min);
  const w = knobWeight(knobLeanings([...rated(1, 3, rangeEffect.id, { TONE: low }), ...rated(-1, 3, rangeEffect.id, { TONE: rangeParam.max })], effects), rangeEffect.id, 'TONE');
  assert.ok(w(low) > 4, `liked value weight ${w(low)}`);
  assert.ok(w(low) > w((rangeParam.min + rangeParam.max) / 2));
  assert.ok(w(rangeParam.max) < 1 && w(rangeParam.max) >= 0.1);
  const lw = knobWeight(knobLeanings(rated(1, 3, listEffect.id, { [listParam.name]: listParam.values[2] }), effects), listEffect.id, listParam.name);
  assert.ok(lw(listParam.values[2]) > lw(listParam.values[0]));
});

test('more ratings lean harder (strength n / (n + 3))', () => {
  const low = rangeParam.min;
  const weightAt = (n) => knobWeight(knobLeanings(rated(1, n, rangeEffect.id, { TONE: low }), effects), rangeEffect.id, 'TONE')(low);
  assert.ok(weightAt(1) < weightAt(3) && weightAt(3) < weightAt(12));
  assert.equal(LEAN_SHRINK, 3);
  const c = likedCentre(knobLeanings(rated(1, 3, rangeEffect.id, { TONE: low }), effects), rangeEffect.id, 'TONE');
  assert.equal(c.value, low);
  assert.equal(c.strength, 0.5);
});

test('Random mode: the lean changes knob values but not which effects a seed picks', () => {
  // Like many different recipes so plenty of knobs have a lean.
  let list = [];
  for (let seed = 1; seed <= 40; seed++) list = rateRecipe(list, generateRandom(effects, seed), seed % 3 ? 1 : -1, NOW);
  const lean = knobLeanings(list, effects);
  let differentValues = 0;
  for (let seed = 100; seed < 160; seed++) {
    const plain = generateRandom(effects, seed);
    const leaned = generateRandom(effects, seed, { lean });
    assert.deepEqual(leaned.slots.map((s) => s.effectId), plain.slots.map((s) => s.effectId), `seed ${seed}`);
    assert.deepEqual(generateRandom(effects, seed, { lean }), leaned, 'same seed, same ratings, same recipe');
    assert.deepEqual(validateChain(leaned.slots, byId), []);
    if (JSON.stringify(leaned) !== JSON.stringify(plain)) differentValues++;
  }
  assert.ok(differentValues > 10, `${differentValues} of 60 changed`);
});

test('Random mode: liked knob settings come up more often, on the grid and under the gain cap', () => {
  const muff = byId.get('bass-muff') ?? effects.find((e) => e.params.some((p) => p.name === 'GAIN'));
  const gain = muff.params.find((p) => ['GAIN', 'DRIVE', 'FUZZ', 'SUSTAIN', 'BOOST', 'DIST'].includes(p.name) && p.type === 'range');
  const liked = gain.min + 2;
  const lean = knobLeanings(rated(1, 6, muff.id, { [gain.name]: liked }), effects);
  let plainNear = 0;
  let leanNear = 0;
  for (let seed = 0; seed < 400; seed++) {
    // Only this effect to pick from, so every roll has it.
    const a = generateRandom([muff], seed, { size: 1 });
    const b = generateRandom([muff], seed, { size: 1, lean });
    const va = a.slots[0].values[gain.name];
    const vb = b.slots[0].values[gain.name];
    assert.ok(vb <= GAIN_CAP && isOnGrid(gain, vb), `seed ${seed}: ${vb}`);
    if (Math.abs(va - liked) <= 3) plainNear++;
    if (Math.abs(vb - liked) <= 3) leanNear++;
  }
  assert.ok(leanNear > plainNear * 2, `plain ${plainNear}, leaned ${leanNear}`);
});

test('Style mode: template values move toward the liked centre, effects stay the same', () => {
  const genre = styles.genres[0];
  const base = generateFromStyle(effects, styles, 5, { genre: genre.id });
  const slot = base.slots.find((s) => byId.get(s.effectId).params.some((p) => p.type === 'range' && p.max - p.min >= 50));
  const param = byId.get(slot.effectId).params.find((p) => p.type === 'range' && p.max - p.min >= 50);
  const target = slot.values[param.name] > (param.min + param.max) / 2 ? param.min : param.max;
  const lean = knobLeanings(rated(1, 9, slot.effectId, { [param.name]: target }), effects);
  const leaned = generateFromStyle(effects, styles, 5, { genre: genre.id }, { lean });
  assert.deepEqual(leaned.slots.map((s) => s.effectId), base.slots.map((s) => s.effectId));
  const before = Math.abs(slot.values[param.name] - target);
  const after = Math.abs(leaned.slots.find((s) => s.effectId === slot.effectId).values[param.name] - target);
  assert.ok(after < before, `${param.name}: ${before} -> ${after}`);
});

test('topLeanings lists the strongest knobs first, and forgetKnob clears one knob only', () => {
  const list = [
    ...rated(1, 5, rangeEffect.id, { TONE: rangeParam.min }),
    ...rated(1, 1, listEffect.id, { [listParam.name]: listParam.values[1] }),
  ];
  const top = topLeanings(knobLeanings(list, effects));
  assert.equal(top[0].effectId, rangeEffect.id);
  assert.equal(top[0].param, 'TONE');
  assert.equal(top[0].centre, rangeParam.min);
  assert.equal(top.at(-1).centre, listParam.values[1]);
  const forgot = forgetKnob(list, rangeEffect.id, 'TONE');
  assert.equal(forgot.length, list.length);
  assert.ok(!knobLeanings(forgot, effects).has(`${rangeEffect.id}|TONE`));
  assert.ok(knobLeanings(forgot, effects).has(`${listEffect.id}|${listParam.name}`));
  assert.equal(forgetKnob(list, 'nothing', 'TONE'), list);
});
