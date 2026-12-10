import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const data = JSON.parse(
  readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8')
);

// Categories as named in the Effects List PDF.
const PDF_CATEGORIES = [
  'DYNAMICS', 'FILTER', 'DRIVE', 'PREAMP', 'MODULATION', 'PITCH SHIFT',
  'SYNTH', 'DELAY', 'REVERB', 'SFX', 'PEDAL', 'BASS AMP',
];

test('effects list is not empty', () => {
  assert.ok(Array.isArray(data.effects));
  assert.ok(data.effects.length > 0);
});

test('effect ids are unique', () => {
  const ids = data.effects.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

for (const effect of data.effects) {
  test(`${effect.id}: has name, PDF category and params`, () => {
    assert.match(effect.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.equal(typeof effect.name, 'string');
    assert.ok(PDF_CATEGORIES.includes(effect.category), effect.category);
    assert.ok(effect.params.length > 0);
  });

  test(`${effect.id}: params are well-formed`, () => {
    const names = effect.params.map((p) => p.name);
    assert.equal(new Set(names).size, names.length, 'duplicate param name');

    for (const p of effect.params) {
      if (p.type === 'range') {
        assert.ok(Number.isFinite(p.min) && Number.isFinite(p.max), p.name);
        assert.ok(p.min < p.max, `${p.name}: min must be below max`);
        if ('decimals' in p) assert.ok(Number.isInteger(p.decimals) && p.decimals > 0);
      } else if (p.type === 'list') {
        // One value is allowed: a fixed setting, e.g. DUAL DELAY MODE is always TIME.
        assert.ok(p.values.length >= 1, `${p.name}: list needs at least one value`);
        assert.equal(new Set(p.values).size, p.values.length);
      } else {
        assert.fail(`${p.name}: unknown type ${p.type}`);
      }
    }
  });
}

test('all effects from the Effects List are in the data', () => {
  // 104 effects in the PDF, minus OUTPUT VOLUME PEDAL (no parameters).
  assert.equal(data.effects.length, 103);
});
