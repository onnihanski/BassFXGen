// Researched tones (TONE_RULES.md): every tone file follows the rules, uses only
// settings from Zoom's list, and the app's data file is up to date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkTone, fitsPdf, groupTones, reviewPassed, tooClose, toneDistance, toneToRecipe,
} from '../js/tone-library.js';
import { encodeRecipe, decodeRecipe } from '../js/share-link.js';
import { ROOT, PEDAL, pdfById, effectsById, loadTones, readJson } from '../scripts/tone-files.mjs';
import { libraryText, backlogText, statusOf } from '../scripts/build-tones.mjs';

const files = loadTones();
const tones = files.map((f) => f.tone);
const clone = (x) => structuredClone(x);

test("Zoom's list and the app's effect data agree on names, knobs and ends", () => {
  assert.equal(pdfById.size, 104);
  for (const effect of effectsById.values()) {
    const pdf = pdfById.get(effect.id);
    assert.equal(pdf?.name, effect.name);
    assert.deepEqual(pdf.params.map((p) => p.name), effect.params.map((p) => p.name), effect.id);
    effect.params.forEach((p, i) => {
      // Where the PDF prints only the ends, compare the ends.
      const ends = p.type === 'range' ? [p.min, p.max] : pdf.params[i].type === 'ends' ? [p.values[0], p.values.at(-1)] : p.values;
      for (const v of ends) assert.ok(fitsPdf(pdf.params[i], v), `${effect.id} ${p.name} ${v}`);
    });
  }
});

for (const { file, tone } of files) {
  test(`${file} follows the tone rules`, () => {
    assert.equal(file, `${tone.id}.json`);
    assert.deepEqual(checkTone(tone, pdfById, effectsById, PEDAL), []);
    assert.deepEqual(tone.sources.map((s) => s.n), tone.sources.map((_, i) => i + 1));
  });
}

test('no two tones share effects and similar settings', () => {
  assert.deepEqual(tooClose(tones, effectsById), []);
});

test('the checker catches bad values, unsourced facts and missing knobs', () => {
  const base = tones[0];
  const broken = (change) => { const t = clone(base); change(t); return checkTone(t, pdfById, effectsById, PEDAL).join('\n'); };
  const [first] = Object.keys(base.slots[0].values);
  assert.match(broken((t) => { t.slots[0].values[first] = 'LOUD'; }), /outside/);
  assert.match(broken((t) => { delete t.slots[0].values[first]; }), /not set/);
  assert.match(broken((t) => { t.slots[0].effect = 'made-up'; }), /not in data\/effects.json/);
  assert.match(broken((t) => { t.claims[0] = { label: 'CONFIRMED', text: 'x', sources: [] }; }), /has no source/);
  assert.match(broken((t) => { t.sources = t.sources.slice(0, 2); }), /at least 3 sources/);
  assert.match(broken((t) => { for (const s of t.sources) s.type = 'article'; }), /interview/);
  assert.match(broken((t) => { t.slots = Array(6).fill(t.slots[0]); }), /too many effects/);
});

test('a copy of a tone is too close to it', () => {
  const copy = { ...clone(tones[0]), id: 'copy' };
  assert.equal(toneDistance(tones[0], copy, effectsById), 0);
  assert.equal(tooClose([tones[0], copy], effectsById).length, 1);
});

test('a tone opens as a recipe and survives a share link', () => {
  for (const tone of tones) {
    const recipe = toneToRecipe(tone, effectsById, PEDAL);
    const back = decodeRecipe(encodeRecipe(recipe, effectsById, PEDAL), effectsById, PEDAL);
    const opened = back.recipe ?? back;
    assert.deepEqual(opened.slots.map((s) => [s.effectId, s.values]), recipe.slots.map((s) => [s.effectId, s.values]), tone.id);
  }
});

test('only tones that scored 8 or more everywhere are in the app', () => {
  assert.equal(reviewPassed({ result: 'PASS', scores: { accuracy: 9, specificity: 7, usefulness: 9 } }), false);
  assert.equal(reviewPassed(undefined), false);
  assert.equal(statusOf(undefined), 'todo');
  const library = readJson(join(ROOT, 'data/tone-library.json'));
  assert.deepEqual(library.tones.map((t) => t.id), tones.filter((t) => reviewPassed(t.review)).map((t) => t.id));
  assert.equal(groupTones(library.tones).flatMap((g) => g.tones).length, library.tones.length);
});

test('data/tone-library.json and BACKLOG.md are up to date (run node scripts/build-tones.mjs)', () => {
  assert.equal(readFileSync(join(ROOT, 'data/tone-library.json'), 'utf8'), libraryText(tones));
  const backlog = readFileSync(join(ROOT, 'BACKLOG.md'), 'utf8');
  assert.equal(backlog, backlogText(backlog, tones));
  for (const tone of tones) assert.match(backlog, new RegExp(`\\| ${tone.id} \\|`), `${tone.id} is not in the backlog`);
});
