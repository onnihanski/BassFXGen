// MS-60B+ effects data (vendor/msplus-kit/data/ms60bplus/effects.json), from Zoom's MS-60B+ Effects List.
// Effects that are the same model as on the B2 FOUR keep the B2 id, so style
// templates, looks and presets carry over. This file pins what differs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const ms = read('vendor/msplus-kit/data/ms60bplus/effects.json').effects;
const b2 = new Map(read('vendor/msplus-kit/data/b2four/effects.json').effects.map((e) => [e.id, e]));

const PDF_CATEGORIES = [
  'DYNAMICS', 'FILTER', 'DRIVE', 'PREAMP', 'MODULATION', 'PITCH SHIFT',
  'SYNTH', 'DELAY', 'REVERB', 'SFX', 'BASS AMP',
];

// Effects per category in the PDF; SFX has 5 there, LINE SELECTOR is left out.
const PDF_COUNTS = {
  DYNAMICS: 10, FILTER: 14, DRIVE: 13, PREAMP: 11, MODULATION: 11, 'PITCH SHIFT': 6,
  SYNTH: 3, DELAY: 7, REVERB: 6, SFX: 4, 'BASS AMP': 11,
};

// Same model, new name in the MS-60B+ PDF.
const RENAMED = {
  'bass-over-drive': 'BASS OVERDRIVE',
  'brght-room-reverb': 'BRIGHT ROOM REVERB',
  'brght-hall-reverb': 'BRIGHT HALL REVERB',
  tremolo: 'ORANGE TREMOLO',
};

// Only on the MS-60B+.
const OWN = ['polyphonic-octaver', 'polyphonic-pitch-shifter'];

test('96 effects: the PDF\'s 97 minus LINE SELECTOR, counted per category', () => {
  assert.equal(ms.length, 96);
  const counts = {};
  for (const e of ms) counts[e.category] = (counts[e.category] ?? 0) + 1;
  assert.deepEqual(counts, PDF_COUNTS);
});

test('ids are unique and well-formed, params are well-formed', () => {
  assert.equal(new Set(ms.map((e) => e.id)).size, ms.length);
  for (const e of ms) {
    assert.match(e.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(PDF_CATEGORIES.includes(e.category), `${e.id}: ${e.category}`);
    const names = e.params.map((p) => p.name);
    assert.equal(new Set(names).size, names.length, `${e.id}: duplicate param`);
    for (const p of e.params) {
      if (p.type === 'range') assert.ok(p.min < p.max, `${e.id} ${p.name}`);
      else assert.ok(p.type === 'list' && p.values.length >= 1 && new Set(p.values).size === p.values.length, `${e.id} ${p.name}`);
    }
  }
});

test('no expression-pedal effects (the MS-60B+ has no pedal input)', () => {
  assert.ok(!ms.some((e) => e.category === 'PEDAL'));
});

test('only the two polyphonic effects are new; every other id is a B2 FOUR effect', () => {
  assert.deepEqual(ms.filter((e) => !b2.has(e.id)).map((e) => e.id), OWN);
});

for (const e of ms.filter((x) => b2.has(x.id) && x.category !== 'BASS AMP')) {
  test(`${e.id}: same model as on the B2 FOUR, same knobs and ranges`, () => {
    const b = b2.get(e.id);
    assert.equal(e.category, b.category);
    assert.equal(e.name, RENAMED[e.id] ?? b.name);
    assert.deepEqual(e.params, b.params);
  });
}

// The amps: knobs in the MS-60B+ PDF's order, CABINET where the B2 has BLEND,
// EBH360 GAIN where the B2 has DRIVE. Every other knob is as on the B2.
const AMP_ONLY_HERE = { CABINET: true };
for (const e of ms.filter((x) => x.category === 'BASS AMP')) {
  test(`${e.id}: B2 amp with CABINET instead of BLEND`, () => {
    const b = b2.get(e.id);
    assert.equal(e.name, b.name);
    const b2Params = new Map(b.params.map((p) => [p.name, p]));
    const renamed = e.id === 'ebh360' ? { GAIN: 'DRIVE' } : {};
    for (const p of e.params) {
      if (AMP_ONLY_HERE[p.name]) {
        assert.deepEqual(p, { name: 'CABINET', type: 'range', min: e.id === 'b-man100' ? 10 : 0, max: 100 });
        continue;
      }
      const same = b2Params.get(renamed[p.name] ?? p.name);
      assert.ok(same, `${p.name} is not a B2 knob`);
      assert.deepEqual({ ...p, name: same.name }, same, `${p.name} differs from the B2`);
    }
    const expected = b.params.filter((p) => p.name !== 'BLEND').map((p) => p.name).sort();
    const got = e.params.filter((p) => p.name !== 'CABINET').map((p) => renamed[p.name] ?? p.name).sort();
    assert.deepEqual(got, expected, 'every B2 knob but BLEND is there');
  });
}

// --- The MS-60B+ profile in the generator (#141) ---

import { PEDALS } from '../js/pedals.js';
import { generateRandom, generateFromStyle } from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { patchOfTheDay } from '../js/daily.js';
import { loadPedalData } from './helpers/pedal-data.js';

const MS = loadPedalData(PEDALS.ms60bplus);

test('random chains keep the MS-60B+ rules: up to 6 effects, one BASS AMP, in order, values in range', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const recipe = generateRandom(MS.effects, seed, { pedal: MS.pedal });
    assert.equal(recipe.pedal, 'ms60bplus');
    assert.ok(recipe.slots.length >= 1 && recipe.slots.length <= 6);
    assert.ok(recipe.slots.filter((s) => s.category === 'BASS AMP').length <= 1);
    assert.deepEqual(validateChain(recipe.slots, MS.byId, MS.pedal), [], `seed ${seed}`);
  }
});

test('some random chains use all 6 slots', () => {
  const sizes = new Set();
  for (let seed = 1; seed <= 200; seed++) sizes.add(generateRandom(MS.effects, seed, { pedal: MS.pedal }).slots.length);
  assert.ok(sizes.has(6));
});

test('the same seed gives the same recipe', () => {
  assert.deepEqual(generateRandom(MS.effects, 42, { pedal: MS.pedal }), generateRandom(MS.effects, 42, { pedal: MS.pedal }));
});

test('every B2 genre, playing style and tone makes a valid MS-60B+ recipe', () => {
  for (const genre of MS.styles.genres) {
    for (const playingStyle of ['', ...MS.styles.playingStyles.map((s) => s.id)]) {
      for (const tone of ['', ...MS.styles.tones.map((t) => t.id)]) {
        const recipe = generateFromStyle(MS.effects, MS.styles, 7, { genre: genre.id, playingStyle, tone }, { pedal: MS.pedal });
        assert.ok(recipe.slots.length > 0, genre.id);
        assert.deepEqual(validateChain(recipe.slots, MS.byId, MS.pedal), [], `${genre.id}/${playingStyle}/${tone}`);
      }
    }
  }
});

test('the style templates only lose the B2 reverbs the MS-60B+ lacks', () => {
  const b2 = loadPedalData(PEDALS.b2four).styles;
  const choices = (styles) => styles.genres.flatMap((g) => g.slots.flatMap((s) => s.choices.map((c) => c.effect)));
  const lost = new Set(choices(b2).filter((id) => !MS.byId.has(id)));
  assert.deepEqual([...lost].sort(), ['hd-hall-reverb', 'plate-reverb']);
  assert.equal(MS.styles.genres.length, b2.genres.length);
});

test('patch of the day works on the MS-60B+', () => {
  const recipe = patchOfTheDay(MS.effects, MS.styles, MS.pedal, '2026-12-09');
  assert.equal(recipe.pedal, 'ms60bplus');
  assert.deepEqual(validateChain(recipe.slots, MS.byId, MS.pedal), []);
});

test('share links carry MS-60B+ recipes, amps with CABINET included', async () => {
  const { encodeRecipe, decodeRecipe } = await import('../js/share-link.js');
  for (const seed of [3, 11, 29, 47]) {
    const recipe = generateRandom(MS.effects, seed, { pedal: MS.pedal, size: 6 });
    const hash = encodeRecipe(recipe, MS.byId, MS.pedal);
    assert.match(hash, /^v2\/ms60bplus\//);
    const { recipe: back, error } = decodeRecipe(hash, MS.byId, MS.pedal);
    assert.equal(error, undefined);
    assert.deepEqual(back.slots.map((s) => [s.effectId, s.values]), recipe.slots.map((s) => [s.effectId, s.values]));
  }
});
