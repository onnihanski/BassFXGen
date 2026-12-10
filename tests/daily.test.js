import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PEDALS } from '../js/pedals.js';
import { validateChain } from '../js/rules.js';
import { checkPatchName } from '../js/zoom-sysex.js';
import { encodeRecipe, decodeRecipe } from '../js/share-link.js';
import { dayKey, dailySeed, dailyName, patchOfTheDay } from '../js/daily.js';

const load = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const b2 = { pedal: PEDALS.b2four, effects: load('vendor/msplus-kit/data/b2four/effects.json').effects, styles: load('data/styles.json') };
const g2 = { pedal: PEDALS.g2four, effects: load('vendor/msplus-kit/data/g2four/effects.json').effects, styles: load('data/g2four-styles.json') };

// 60 days from 2026-12-01, as day keys.
const DAYS = Array.from({ length: 60 }, (_, i) => dayKey(new Date(2026, 11, 1 + i)));

test('dayKey is the local calendar date', () => {
  assert.equal(dayKey(new Date(2026, 11, 9, 0, 0, 1)), '2026-12-09');
  assert.equal(dayKey(new Date(2026, 11, 9, 23, 59, 59)), '2026-12-09');
  assert.equal(dayKey(new Date(2027, 0, 1)), '2027-01-01');
  assert.equal(new Set(DAYS).size, 60);
});

test('dailySeed is a fixed 32-bit number for a day and pedal', () => {
  // Fixed value: if this changes, everyone's patch of the day changes too.
  assert.equal(dailySeed('2026-12-09', 'b2four'), 2595406248);
  assert.equal(dailySeed('2026-12-09', 'g2four'), 95816573);
  assert.notEqual(dailySeed('2026-12-09', 'b2four'), dailySeed('2026-12-09', 'g2four'));
  assert.notEqual(dailySeed('2026-12-09', 'b2four'), dailySeed('2026-12-10', 'b2four'));
  for (const day of DAYS) {
    const seed = dailySeed(day, 'b2four');
    assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32, `${day}: ${seed}`);
  }
});

test('the same day gives the same patch; days differ', () => {
  for (const p of [b2, g2]) {
    const recipes = DAYS.map((day) => patchOfTheDay(p.effects, p.styles, p.pedal, day));
    assert.deepEqual(patchOfTheDay(p.effects, p.styles, p.pedal, DAYS[8]), recipes[8]);
    const chains = new Set(recipes.map((r) => JSON.stringify(r.slots)));
    assert.ok(chains.size > 50, `${p.pedal.id}: only ${chains.size} different patches in 60 days`);
    // Over two months the style picks should cover most genres.
    const genres = new Set(recipes.map((r) => r.style.genre));
    assert.ok(genres.size >= Math.min(5, p.styles.genres.length), `${p.pedal.id}: ${genres.size} genres`);
  }
});

test('every patch of the day follows the pedal rules and leaves out pedal effects and add-ons', () => {
  for (const p of [b2, g2]) {
    const byId = new Map(p.effects.map((e) => [e.id, e]));
    for (const day of DAYS) {
      const recipe = patchOfTheDay(p.effects, p.styles, p.pedal, day);
      assert.equal(recipe.daily, day);
      assert.equal(recipe.pedal, p.pedal.id);
      assert.ok(recipe.slots.length >= 1);
      assert.deepEqual(validateChain(recipe.slots, byId, p.pedal), [], `${p.pedal.id} ${day}`);
      for (const slot of recipe.slots) {
        const effect = byId.get(slot.effectId);
        assert.notEqual(effect.category, 'PEDAL', `${day}: ${effect.name}`);
        assert.ok(!effect.addon, `${day}: add-on ${effect.name}`);
      }
    }
  }
});

test('without style templates the patch is a random chain', () => {
  const recipe = patchOfTheDay(b2.effects, null, b2.pedal, '2026-12-09');
  assert.equal(recipe.style, undefined);
  assert.equal(recipe.seed, dailySeed('2026-12-09', 'b2four'));
  assert.ok(recipe.slots.length >= 3);
});

test('the patch name fits the pedal', () => {
  assert.equal(dailyName('2026-12-09'), 'Day 2026-12-09');
  assert.equal(checkPatchName(dailyName('2026-12-09'), 14), null);
});

test('a patch of the day survives a share link', () => {
  for (const p of [b2, g2]) {
    const byId = new Map(p.effects.map((e) => [e.id, e]));
    for (const day of DAYS.slice(0, 10)) {
      const recipe = patchOfTheDay(p.effects, p.styles, p.pedal, day);
      const { recipe: back, error } = decodeRecipe(`#${encodeRecipe(recipe, byId, p.pedal)}`, byId, p.pedal);
      assert.equal(error, undefined);
      assert.equal(back.patchName, recipe.patchName);
      assert.equal(back.seed, recipe.seed);
      assert.deepEqual(back.slots.map((s) => [s.effectId, s.values]), recipe.slots.map((s) => [s.effectId, s.values]));
    }
  }
});
