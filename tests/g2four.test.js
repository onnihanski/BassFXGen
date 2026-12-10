import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom, recipeToText } from '../js/generator.js';
import { validateChain, categoryRank } from '../js/rules.js';
import { PEDALS, getPedal } from '../js/pedals.js';
import { makeFavourite, checkFavourite, storageKey, STORAGE_KEY } from '../js/favourites.js';

const G2 = PEDALS.g2four;
const B2 = PEDALS.b2four;
const data = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/g2four/effects.json', import.meta.url), 'utf8'));
const effects = data.effects;
const byId = new Map(effects.map((e) => [e.id, e]));
const b2ById = new Map(
  JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8')).effects.map((e) => [e.id, e])
);

// Categories as named in the G2 FOUR Effects List PDF.
const G2_CATEGORIES = ['DYNAMICS', 'FILTER', 'DRIVE', 'MODULATION', 'DELAY', 'REVERB', 'SFX', 'AMP', 'PEDAL'];

test('G2 data: ids unique, PDF categories, well-formed params', () => {
  assert.equal(new Set(effects.map((e) => e.id)).size, effects.length);
  for (const e of effects) {
    assert.match(e.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(G2_CATEGORIES.includes(e.category), e.category);
    assert.ok(categoryRank(e.category, G2) !== -1, `${e.category} has no place in the G2 order`);
    for (const p of e.params) {
      if (p.type === 'range') assert.ok(p.min < p.max, `${e.id} ${p.name}`);
      else assert.ok(p.type === 'list' && p.values.length >= 1, `${e.id} ${p.name}`);
    }
  }
});

test('G2 order covers every G2 category exactly once', () => {
  assert.deepEqual([...G2.categoryOrder].sort(), [...G2_CATEGORIES].sort());
});

test('getPedal finds pedals and rejects unknown ids', () => {
  assert.equal(getPedal('g2four'), G2);
  assert.throws(() => getPedal('nope'), RangeError);
});

test('G2 random recipes follow the G2 rules', () => {
  for (let seed = 0; seed < 500; seed++) {
    for (const includePedal of [false, true]) {
      const recipe = generateRandom(effects, seed, { pedal: G2, includePedal });
      const { slots } = recipe;
      assert.equal(recipe.pedal, 'g2four');
      const others = slots.filter((s) => s.category !== 'PEDAL');
      assert.ok(slots.length >= 1 && slots.length <= 7, `seed ${seed}`);
      assert.ok(others.length <= 6, `seed ${seed}: ${others.length} effects besides the pedal`);
      assert.ok(slots.filter((s) => s.category === 'AMP').length <= 1);
      assert.ok(slots.filter((s) => s.category === 'PEDAL').length <= (includePedal ? 1 : 0));
      assert.deepEqual(validateChain(slots, byId, G2), [], `seed ${seed}`);
    }
  }
});

test('G2 recipes can have 6 effects plus a pedal effect', () => {
  let sawSeven = false;
  for (let seed = 0; seed < 200 && !sawSeven; seed++) {
    const { slots } = generateRandom(effects, seed, { pedal: G2, includePedal: true, size: 7 });
    if (slots.length === 7) {
      sawSeven = true;
      assert.equal(slots.filter((s) => s.category === 'PEDAL').length, 1);
    }
  }
  assert.ok(sawSeven);
});

test('G2: same seed gives the same recipe', () => {
  assert.deepEqual(generateRandom(effects, 1234, { pedal: G2 }), generateRandom(effects, 1234, { pedal: G2 }));
});

test('G2: seven effects without a pedal effect are rejected', () => {
  const slot = (id) => ({ effectId: id, values: Object.fromEntries(byId.get(id).params.map((p) => [p.name, p.type === 'list' ? p.values[0] : p.min])) });
  const seven = ['compressor', 'noise-gate', 'auto-wah', 'zen-o-drive', 'distortion-one', 'ms-800', 'delay'].map(slot);
  assert.ok(validateChain(seven, byId, G2).some((e) => e.includes('besides the pedal effect')));
  const twoAmps = ['ms-800', 'fd-b-man'].map(slot);
  assert.ok(validateChain(twoAmps, byId, G2).some((e) => e.includes('too many AMP')));
});

test('G2 recipe text names the G2 Four', () => {
  const recipe = generateRandom(effects, 7, { pedal: G2 });
  assert.match(recipeToText(recipe, byId, G2), /^G2 Four recipe/);
});

test('favourites are stored per pedal and the B2 key is unchanged', () => {
  assert.equal(storageKey(B2), STORAGE_KEY);
  assert.equal(storageKey(G2), 'g2four.favourites');
});

test('a G2 favourite is valid for the G2 and rejected for the B2', () => {
  const fav = makeFavourite(generateRandom(effects, 5, { pedal: G2 }), 'G2 test');
  assert.equal(fav.recipe.pedal, 'g2four');
  assert.ok(checkFavourite(fav, byId, { pedal: G2 }).favourite);
  assert.equal(checkFavourite(fav, b2ById, { pedal: B2 }).favourite, null);
});

test('an old favourite without a pedal is read as B2 Four', () => {
  const fav = makeFavourite(generateRandom([...b2ById.values()], 5), 'Old');
  delete fav.recipe.pedal;
  assert.equal(checkFavourite(fav, b2ById).favourite.recipe.pedal, 'b2four');
  assert.equal(checkFavourite(fav, byId, { pedal: G2 }).favourite, null);
});

test('G2 add-on effects are skipped unless installed', () => {
  const addons = effects.filter((e) => e.addon).map((e) => e.id);
  assert.ok(addons.length > 0);
  const seen = new Set();
  for (let seed = 0; seed < 300; seed++) {
    for (const s of generateRandom(effects, seed, { pedal: G2 }).slots) {
      assert.ok(!addons.includes(s.effectId), `seed ${seed}: ${s.effectId} is not installed`);
    }
    const installed = ['chorus', 'spot-booster'];
    for (const s of generateRandom(effects, seed, { pedal: G2, installedAddons: installed }).slots) {
      if (byId.get(s.effectId).addon) {
        assert.ok(installed.includes(s.effectId), `seed ${seed}: ${s.effectId}`);
        seen.add(s.effectId);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['chorus', 'spot-booster']);
});
