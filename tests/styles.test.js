import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateFromStyle, recipeToText } from '../js/generator.js';
import { validateChain, isValidValue, MAX_EFFECTS } from '../js/rules.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { effects } = read('../vendor/msplus-kit/data/b2four/effects.json');
const styles = read('../data/styles.json');
const byId = new Map(effects.map((e) => [e.id, e]));

// Every genre with every playing style and tone, including "no choice" ('').
const COMBOS = styles.genres.flatMap((g) =>
  ['', ...styles.playingStyles.map((p) => p.id)].flatMap((playingStyle) =>
    ['', ...styles.tones.map((t) => t.id)].map((tone) => ({ genre: g.id, playingStyle, tone }))));
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 3);

// All slots in the file: genre slots and the slots modifiers add.
const allSlots = [
  ...styles.genres.flatMap((g) => g.slots),
  ...styles.playingStyles.flatMap((p) => p.add ?? []),
  ...styles.tones.flatMap((t) => t.add ?? []),
];

test('styles.json has unique ids and labels for each list', () => {
  for (const key of ['genres', 'playingStyles', 'tones']) {
    const ids = styles[key].map((s) => s.id);
    assert.ok(ids.length > 0, key);
    assert.equal(new Set(ids).size, ids.length, key);
    for (const s of styles[key]) assert.ok(s.label, `${key} ${s.id}`);
  }
});

test('template effects, params and values exist in effects.json', () => {
  for (const slot of allSlots) {
    assert.ok(slot.choices.length > 0);
    if (slot.chance !== undefined) assert.ok(slot.chance > 0 && slot.chance <= 1);
    for (const choice of slot.choices) {
      const effect = byId.get(choice.effect);
      assert.ok(effect, `unknown effect ${choice.effect}`);
      for (const [name, value] of Object.entries(choice.values ?? {})) {
        const param = effect.params.find((p) => p.name === name);
        assert.ok(param, `${choice.effect}: unknown param ${name}`);
        for (const v of Array.isArray(value) ? value : [value]) {
          assert.ok(isValidValue(param, v, { ...choice.values, [name]: v }), `${choice.effect} ${name}: ${v}`);
        }
      }
    }
  }
});

test('modifier params exist in at least one effect', () => {
  const names = new Set(effects.flatMap((e) => e.params.map((p) => p.name)));
  for (const m of [...styles.playingStyles, ...styles.tones]) {
    for (const name of [...Object.keys(m.adjust ?? {}), ...Object.keys(m.set ?? {})]) {
      assert.ok(names.has(name), `${m.id}: ${name}`);
    }
  }
});

test('style recipes always follow the rules and stay in range', () => {
  for (const choice of COMBOS) {
    for (const seed of SEEDS) {
      const { slots } = generateFromStyle(effects, styles, seed, choice);
      const where = `${JSON.stringify(choice)} seed ${seed}`;
      assert.ok(slots.length >= 1 && slots.length <= MAX_EFFECTS, where);
      assert.ok(slots.filter((s) => s.category === 'BASS AMP').length <= 1, where);
      assert.deepEqual(validateChain(slots, byId), [], where);
      assert.equal(new Set(slots.map((s) => s.effectId)).size, slots.length, where);
    }
  }
});

test('even large variation stays in range', () => {
  for (const seed of SEEDS) {
    const { slots } = generateFromStyle(effects, styles, seed, { genre: 'metal', tone: 'dirty' }, { variation: 1 });
    assert.deepEqual(validateChain(slots, byId), []);
  }
});

test('same seed and same choices give the same recipe', () => {
  for (const choice of COMBOS) {
    assert.deepEqual(generateFromStyle(effects, styles, 42, choice), generateFromStyle(effects, styles, 42, choice));
  }
});

test('different seeds give several versions of the same style', () => {
  const versions = new Set(SEEDS.map((s) =>
    JSON.stringify(generateFromStyle(effects, styles, s, { genre: 'funk' }).slots)));
  assert.ok(versions.size > 50);
});

test('without variation the template values are used as written', () => {
  const choice = { genre: 'funk' };
  for (const seed of SEEDS) {
    const { slots } = generateFromStyle(effects, styles, seed, choice, { variation: 0 });
    const comp = slots.find((s) => s.effectId === 'dynamic-compressor');
    if (comp) assert.deepEqual(comp.values, { SENSE: 6, ATTACK: 'FAST', TONE: 60, VOL: 70 });
  }
});

test('a genre slot without chance is always used', () => {
  for (const seed of SEEDS) {
    const { slots } = generateFromStyle(effects, styles, seed, { genre: 'funk' });
    assert.ok(slots.some((s) => s.category === 'DYNAMICS'));
    assert.ok(slots.some((s) => s.category === 'BASS AMP'));
  }
});

test('playing style sets list params and adjusts ranges', () => {
  for (const seed of SEEDS) {
    const plain = generateFromStyle(effects, styles, seed, { genre: 'funk' }, { variation: 0 });
    const slap = generateFromStyle(effects, styles, seed, { genre: 'funk', playingStyle: 'slap' }, { variation: 0 });
    const amp = slap.slots.find((s) => s.effectId === 'te400smx');
    if (amp) assert.equal(amp.values.STYLE, 'SLAP');
    const before = plain.slots.find((s) => s.category === 'BASS AMP');
    const after = slap.slots.find((s) => s.category === 'BASS AMP');
    if (before.effectId === after.effectId) assert.ok(after.values.TREBLE > before.values.TREBLE);
  }
});

test('a modifier adds its slot only when the category is missing', () => {
  for (const seed of SEEDS) {
    const rock = generateFromStyle(effects, styles, seed, { genre: 'rock', tone: 'dirty' }).slots;
    assert.equal(rock.filter((s) => s.category === 'DRIVE').length, 1);
    const funk = generateFromStyle(effects, styles, seed, { genre: 'funk', tone: 'dirty' }).slots;
    assert.ok(funk.some((s) => s.effectId === 'bass-over-drive'));
  }
});

test('unknown style ids are refused', () => {
  assert.throws(() => generateFromStyle(effects, styles, 1, { genre: 'polka' }), RangeError);
  assert.throws(() => generateFromStyle(effects, styles, 1, { genre: 'funk', tone: 'x' }), RangeError);
});

test('recipeToText names the style', () => {
  const recipe = generateFromStyle(effects, styles, 7, { genre: 'funk', playingStyle: 'slap', tone: 'bright' });
  assert.equal(recipe.style.label, 'Funk, Slap, Bright');
  assert.equal(recipeToText(recipe, byId).split('\n')[0], 'B2 Four recipe: Funk, Slap, Bright (seed 7)');
});
