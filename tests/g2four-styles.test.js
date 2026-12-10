import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateFromStyle } from '../js/generator.js';
import { validateChain, isValidValue } from '../js/rules.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const G2 = PEDALS.g2four;
const { effects } = read('../vendor/msplus-kit/data/g2four/effects.json');
const styles = read('../data/g2four-styles.json');
const byId = new Map(effects.map((e) => [e.id, e]));
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 5);

const allSlots = [
  ...styles.genres.flatMap((g) => g.slots),
  ...styles.playingStyles.flatMap((p) => p.add ?? []),
  ...styles.tones.flatMap((t) => t.add ?? []),
];

test('G2 profile points at its style templates', () => {
  assert.equal(G2.stylesPath, 'data/g2four-styles.json');
});

test('G2 templates use built-in G2 effects with valid values', () => {
  for (const key of ['genres', 'playingStyles', 'tones']) {
    const ids = styles[key].map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, key);
  }
  for (const slot of allSlots) {
    for (const choice of slot.choices) {
      const effect = byId.get(choice.effect);
      assert.ok(effect, `unknown G2 effect ${choice.effect}`);
      assert.ok(!effect.addon, `${choice.effect} is an add-on; templates use built-in effects only`);
      for (const [name, value] of Object.entries(choice.values)) {
        const param = effect.params.find((p) => p.name === name);
        assert.ok(param, `${choice.effect}: unknown param ${name}`);
        for (const v of Array.isArray(value) ? value : [value]) assert.ok(isValidValue(param, v), `${choice.effect} ${name}: ${v}`);
      }
    }
  }
});

test('G2 style recipes follow the G2 rules', () => {
  for (const genre of styles.genres) {
    for (const playingStyle of ['', ...styles.playingStyles.map((p) => p.id)]) {
      for (const tone of ['', ...styles.tones.map((t) => t.id)]) {
        for (const seed of SEEDS) {
          const recipe = generateFromStyle(effects, styles, seed, { genre: genre.id, playingStyle, tone }, { pedal: G2 });
          assert.equal(recipe.pedal, 'g2four');
          assert.ok(recipe.slots.length >= 1 && recipe.slots.length <= G2.maxOtherEffects);
          assert.deepEqual(validateChain(recipe.slots, byId, G2), [], `${genre.id}/${playingStyle}/${tone} seed ${seed}`);
        }
      }
    }
  }
});
