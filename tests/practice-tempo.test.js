import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { practiceHint, practiceLine, RHYTHM_PATTERNS, MIN_BPM, MAX_BPM } from '../js/practice-tempo.js';
import { generateFromStyle } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const FILES = [
  ['B2', read('../data/styles.json'), read('../data/effects.json').effects, PEDALS.b2four],
  ['G2', read('../data/g2four-styles.json'), read('../data/g2four-effects.json').effects, PEDALS.g2four],
];
const SEEDS = Array.from({ length: 30 }, (_, i) => i * 104729 + 3);

test('the manual lists 68 rhythm patterns, each once', () => {
  assert.equal(RHYTHM_PATTERNS.length, 68);
  assert.equal(new Set(RHYTHM_PATTERNS).size, 68);
});

for (const [name, styles] of FILES) {
  test(`${name}: every genre has a tempo range on the pedal and known rhythm patterns`, () => {
    for (const genre of styles.genres) {
      const [min, max] = genre.tempo;
      assert.ok(Number.isInteger(min) && Number.isInteger(max), genre.id);
      assert.ok(MIN_BPM <= min && min <= max && max <= MAX_BPM, genre.id);
      assert.ok(genre.rhythm.length > 0, genre.id);
      for (const r of genre.rhythm) assert.ok(RHYTHM_PATTERNS.includes(r), `${genre.id}: ${r}`);
    }
  });

  test(`${name}: the hint stays in the genre's range and list, and the seed fixes it`, () => {
    for (const genre of styles.genres) {
      for (const seed of SEEDS) {
        const recipe = { seed, style: { genre: genre.id } };
        const hint = practiceHint(styles, recipe);
        assert.ok(hint.bpm >= genre.tempo[0] && hint.bpm <= genre.tempo[1]);
        assert.ok(genre.rhythm.includes(hint.rhythm));
        assert.deepEqual(practiceHint(styles, { ...recipe }), hint);
      }
    }
  });
}

test('different seeds give different tempos', () => {
  const styles = FILES[0][1];
  const bpms = new Set(SEEDS.map((seed) => practiceHint(styles, { seed, style: { genre: 'rock' } }).bpm));
  assert.ok(bpms.size > 5);
});

test('the hint does not change the generated recipe (share links stay the same)', () => {
  const [, styles, effects, pedal] = FILES[0];
  const before = generateFromStyle(effects, styles, 1234, { genre: 'funk' }, { pedal });
  practiceHint(styles, before);
  assert.deepEqual(generateFromStyle(effects, styles, 1234, { genre: 'funk' }, { pedal }), before);
});

test('no style, unknown genre or no tempo: no hint', () => {
  const styles = FILES[0][1];
  assert.equal(practiceHint(styles, { seed: 1 }), null);
  assert.equal(practiceHint(styles, { seed: 1, style: { genre: 'polka' } }), null);
  assert.equal(practiceHint(null, { seed: 1, style: { genre: 'funk' } }), null);
  assert.equal(practiceHint({ genres: [{ id: 'x' }] }, { seed: 1, style: { genre: 'x' } }), null);
});

test('a recipe without a seed gets the middle tempo and the first pattern', () => {
  const styles = { genres: [{ id: 'x', tempo: [90, 111], rhythm: ['FUNK2', 'FUNK1'] }] };
  assert.deepEqual(practiceHint(styles, { seed: null, style: { genre: 'x' } }), { bpm: 101, rhythm: 'FUNK2' });
});

test('practiceLine', () => {
  assert.equal(practiceLine({ bpm: 104, rhythm: 'FUNK1' }), 'tempo 104 BPM · rhythm FUNK1');
  assert.equal(practiceLine({ bpm: 70, rhythm: null }), 'tempo 70 BPM');
  assert.equal(practiceLine(null), '');
});
