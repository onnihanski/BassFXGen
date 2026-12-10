import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom, generateFromStyle, cappedParam, GAIN_CAP, GAIN_PARAMS } from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const SETUPS = [
  { pedal: PEDALS.b2four, effects: read('../vendor/msplus-kit/data/b2four/effects.json').effects, styles: read('../data/styles.json') },
  { pedal: PEDALS.g2four, effects: read('../vendor/msplus-kit/data/g2four/effects.json').effects, styles: read('../data/g2four-styles.json') },
];
const SEEDS = Array.from({ length: 300 }, (_, i) => i * 104729 + 11);

// Every gain-type knob in the recipe, as [where, value].
function gainKnobs(recipe) {
  return recipe.slots.flatMap((s) => Object.entries(s.values)
    .filter(([name, v]) => GAIN_PARAMS.includes(name) && typeof v === 'number')
    .map(([name, v]) => [`${s.effectId} ${name}`, v]));
}

test('cappedParam cuts gain ranges and lists, leaves the rest alone', () => {
  const gain = { name: 'GAIN', type: 'range', min: 0, max: 100 };
  assert.deepEqual(cappedParam(gain), { ...gain, max: GAIN_CAP });
  // EQ gain in dB never goes over the cap anyway.
  const eq = { name: 'GAIN', type: 'range', min: -20, max: 20 };
  assert.equal(cappedParam(eq), eq);
  // 1073 Preamp GAIN starts at 20, so it becomes 20–25.
  assert.deepEqual(cappedParam({ name: 'GAIN', type: 'range', min: 20, max: 50 }).max, 25);
  const tone = { name: 'TONE', type: 'range', min: 0, max: 100 };
  assert.equal(cappedParam(tone), tone);
  const dist = { name: 'DIST', type: 'list', values: ['OFF', 0, 10, 25, 26, 100] };
  assert.deepEqual(cappedParam(dist).values, ['OFF', 0, 10, 25]);
  assert.equal(cappedParam(gain, null), gain);
});

test('mode B keeps every gain knob at or below the cap', () => {
  for (const { pedal, effects } of SETUPS) {
    const installedAddons = effects.filter((e) => e.addon).map((e) => e.id);
    for (const seed of SEEDS) {
      const recipe = generateRandom(effects, seed, { pedal, includePedal: true, installedAddons });
      for (const [where, v] of gainKnobs(recipe)) assert.ok(v <= GAIN_CAP, `${pedal.id} seed ${seed} ${where} = ${v}`);
      assert.deepEqual(validateChain(recipe.slots, new Map(effects.map((e) => [e.id, e])), pedal), []);
    }
  }
});

test('the cap changes only gain knobs: same effects and other values as without it', () => {
  const { effects } = SETUPS[0];
  let higher = 0;
  for (const seed of SEEDS) {
    const capped = generateRandom(effects, seed);
    const free = generateRandom(effects, seed, { gainCap: null });
    assert.deepEqual(capped.slots.map((s) => s.effectId), free.slots.map((s) => s.effectId));
    capped.slots.forEach((slot, i) => {
      for (const [name, v] of Object.entries(slot.values)) {
        if (!GAIN_PARAMS.includes(name)) assert.equal(v, free.slots[i].values[name], `seed ${seed} ${name}`);
      }
    });
    higher += gainKnobs(free).filter(([, v]) => v > GAIN_CAP).length;
  }
  assert.ok(higher > 0, 'without the cap some gain knobs go above it');
});

test('mode A keeps every gain knob at or below the cap, even with Dirty and big variation', () => {
  for (const { pedal, effects, styles } of SETUPS) {
    for (const genre of styles.genres) {
      for (const tone of ['', ...styles.tones.map((t) => t.id)]) {
        for (const seed of SEEDS.slice(0, 20)) {
          const recipe = generateFromStyle(effects, styles, seed, { genre: genre.id, tone }, { pedal, variation: 0.5 });
          for (const [where, v] of gainKnobs(recipe)) {
            assert.ok(v <= GAIN_CAP, `${pedal.id} ${genre.id}/${tone} seed ${seed} ${where} = ${v}`);
          }
        }
      }
    }
  }
});
