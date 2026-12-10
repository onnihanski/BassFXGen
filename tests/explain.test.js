import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { explainRecipe, recipeIntro, orderReasons, CAVEAT } from '../js/explain.js';
import { generateFromStyle, generateRandom, GAIN_CAP } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const learn = load('../data/learn.json');
const effects = load('../vendor/msplus-kit/data/b2four/effects.json').effects;
const styles = load('../data/styles.json');
const effectsById = new Map(effects.map((e) => [e.id, e]));
const opts = { effectsById, styles, learn };
const slot = (id, extra = {}) => {
  const e = effectsById.get(id);
  return { effectId: id, name: e.name, category: e.category, values: {}, ...extra };
};

test('order rules name real categories', () => {
  const cats = new Set([...effects, ...load('../vendor/msplus-kit/data/g2four/effects.json').effects].map((e) => e.category));
  for (const rule of learn.order) {
    for (const c of [...(rule.first ?? []), ...(rule.before ?? []), ...(rule.after ?? [])]) assert.ok(cats.has(c), c);
    assert.ok(rule.text.includes('{a}'));
  }
});

test('every style recipe gets an intro, reasons and the caveat, without placeholders', () => {
  for (const genre of styles.genres) {
    for (let seed = 1; seed <= 5; seed++) {
      const recipe = generateFromStyle(effects, styles, seed, { genre: genre.id, playingStyle: 'slap', tone: 'warm' });
      const why = explainRecipe(recipe, opts);
      assert.match(why.intro, new RegExp(genre.label));
      assert.ok(why.reasons.length > 0, genre.id);
      assert.equal(why.caveat, CAVEAT);
      for (const r of why.reasons) assert.doesNotMatch(r.text, /\{a\}|\{b\}|undefined/);
    }
  }
});

test('the gain cap is explained when a capped knob is in a generated chain', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const recipe = generateRandom(effects, seed);
    const why = explainRecipe(recipe, opts);
    const hasGain = recipe.slots.some((s) => effectsById.get(s.effectId).params.some((p) => p.name === 'GAIN' && p.type === 'range' && p.max > GAIN_CAP));
    if (hasGain) assert.ok(why.reasons.some((r) => r.text.includes(`at ${GAIN_CAP} or below`)), `seed ${seed}`);
  }
  const edited = { ...generateRandom(effects, 3), edited: true };
  assert.ok(!explainRecipe(edited, opts).reasons.some((r) => r.text.includes('or below')), 'hand edits may go higher');
});

test('order reasons follow the chain', () => {
  const chain = [slot('dynamic-compressor'), slot('bass-auto-wah'), slot('ag-750'), slot('delay'), slot('hall-reverb')];
  const reasons = orderReasons(chain, learn).map((r) => r.text);
  assert.match(reasons[0], /^DYNAMIC COMPRESSOR is first/);
  assert.ok(reasons.some((t) => t.startsWith('BASS AUTO WAH comes before AG 750')));
  assert.ok(reasons.length <= 3);
  const swapped = orderReasons([slot('ag-750'), slot('dynamic-compressor')], learn);
  assert.equal(swapped.length, 1);
  assert.match(swapped[0].text, /not the usual one/);
});

test('switched-off effects are left out of the order and mentioned', () => {
  const recipe = { seed: 1, slots: [slot('ag-750'), slot('dynamic-compressor', { off: true })] };
  const why = explainRecipe(recipe, opts);
  assert.ok(!why.reasons.some((r) => /not the usual/.test(r.text)));
  assert.ok(why.reasons.some((r) => r.text.startsWith('Switched off: DYNAMIC COMPRESSOR')));
});

test('tone and playing style say what they did to knobs in the chain', () => {
  const recipe = { seed: 1, style: { genre: 'funk', playingStyle: '', tone: 'warm', label: 'Funk, Warm' }, slots: [slot('ag-750')] };
  const why = explainRecipe(recipe, opts);
  assert.ok(why.reasons.some((r) => r.text === 'The Warm tone turns BASS up and TREBLE down.'), JSON.stringify(why.reasons));
});

test('intros for each way a recipe is made', () => {
  assert.match(recipeIntro({ seed: 4, slots: [] }), /^Rolled at random/);
  assert.match(recipeIntro({ seed: null, preset: 'x' }), /Sounds like/);
  assert.match(recipeIntro({ seed: null }), /Read from the pedal/);
  assert.match(recipeIntro({ seed: 2, edited: true }), /^Edited by hand/);
  assert.match(recipeIntro({ seed: 2, style: { genre: 'funk', label: '"slap funk" (Funk, Slap)', description: 'slap funk' } }), /read as the Funk, Slap template/);
  assert.equal(explainRecipe({ slots: [] }, opts).reasons.length, 0);
});

test('works without styles or learn data', () => {
  const recipe = generateFromStyle(effects, styles, 1, { genre: 'rock' });
  const why = explainRecipe(recipe, { effectsById, pedal: PEDALS.b2four });
  assert.ok(why.intro);
});
