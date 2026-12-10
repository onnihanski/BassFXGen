// The golden recipe cases: a fixed set of generator calls whose output is
// stored in tests/fixtures/golden-recipes.json. tests/golden.test.js checks
// that the generator still gives exactly these recipes, so a new option that
// is switched off can never change what an old seed makes.
//
// Rewrite the fixture only when a change to the output is on purpose:
//   node tests/helpers/write-golden.mjs

import { readFileSync } from 'node:fs';
import { generateRandom, generateFromStyle } from '../../js/generator.js';
import { recipeFromProfile } from '../../js/tone-profile.js';
import { recipeFromDescription } from '../../js/describe.js';
import { effectWeights } from '../../js/ratings.js';
import { PEDALS } from '../../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

const b2Effects = read('../../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2Effects = read('../../vendor/msplus-kit/data/g2four/effects.json').effects;
const b2Styles = read('../../data/styles.json');
const g2Styles = read('../../data/g2four-styles.json');
const vocab = read('../../data/tone-words.json');

// A few ratings in the old (v1) shape, so the effect-weight bias is covered too.
const RATINGS = [
  { seed: 1, effects: ['dynamic-compressor', 'ag-750', 'chorus'], categories: ['DYNAMICS', 'BASS AMP', 'MODULATION'], value: 1, at: '2026-12-08T12:00:00.000Z' },
  { seed: 2, effects: ['bass-muff', 'hall'], categories: ['DRIVE', 'REVERB'], value: -1, at: '2026-12-08T12:00:00.000Z' },
];

const PROFILES = [
  { bass: 0.5, treble: -0.3, drive: 0.4, driveType: 'overdrive', compression: 0.6 },
  { treble: 0.6, modulation: { type: 'chorus', rate: 0.4, depth: 0.6 }, reverb: { decay: 0.3, mix: 0.2 } },
  { drive: 0.9, driveType: 'fuzz', octave: 'down', delay: { timeMs: 350, repeat: 0.4, mix: 0.3 } },
  { synth: true, envelopeFilter: true, compression: 0.4 },
];

const TEXTS = ['warm 80s chorus', 'dirty punk with lots of gain', 'funky slap with envelope filter and no reverb', 'spacey ambient'];

const seeds = (n) => Array.from({ length: n }, (_, i) => i + 1);

// Every case: { name, run: () => recipe }.
export function goldenCases() {
  const cases = [];
  for (const [pedalId, effects, styles] of [['b2four', b2Effects, b2Styles], ['g2four', g2Effects, g2Styles]]) {
    const pedal = PEDALS[pedalId];
    const weights = effectWeights(RATINGS, effects);
    for (const seed of seeds(12)) {
      cases.push({ name: `${pedalId} random ${seed}`, run: () => generateRandom(effects, seed, { pedal }) });
    }
    for (const seed of seeds(4)) {
      cases.push({ name: `${pedalId} random ${seed} pedal+size4`, run: () => generateRandom(effects, seed, { pedal, includePedal: true, size: 4 }) });
      cases.push({ name: `${pedalId} random ${seed} weighted`, run: () => generateRandom(effects, seed, { pedal, weights }) });
    }
    const locked = generateRandom(effects, 99, { pedal, size: 2 }).slots;
    cases.push({ name: `${pedalId} random 5 locked`, run: () => generateRandom(effects, 5, { pedal, locked }) });
    styles.genres.forEach((genre, i) => {
      const playingStyle = styles.playingStyles[i % styles.playingStyles.length].id;
      const tone = styles.tones[i % styles.tones.length].id;
      for (const seed of seeds(2)) {
        cases.push({ name: `${pedalId} style ${genre.id} ${seed}`, run: () => generateFromStyle(effects, styles, seed, { genre: genre.id }, { pedal }) });
      }
      cases.push({ name: `${pedalId} style ${genre.id}/${playingStyle}/${tone} 3`, run: () => generateFromStyle(effects, styles, 3, { genre: genre.id, playingStyle, tone }, { pedal }) });
      cases.push({ name: `${pedalId} style ${genre.id} 4 weighted`, run: () => generateFromStyle(effects, styles, 4, { genre: genre.id }, { pedal, weights }) });
    });
    PROFILES.forEach((profile, i) => {
      for (const seed of seeds(2)) {
        cases.push({ name: `${pedalId} profile ${i} ${seed}`, run: () => recipeFromProfile(effects, profile, seed, { pedal }) });
      }
    });
    TEXTS.forEach((text) => {
      cases.push({ name: `${pedalId} describe "${text}" 7`, run: () => recipeFromDescription(effects, styles, vocab, 7, text, { pedal }).recipe });
    });
  }
  return cases;
}

// The parts of a recipe the fixture keeps: everything the card shows.
export function goldenOf(recipe) {
  return JSON.parse(JSON.stringify(recipe));
}
