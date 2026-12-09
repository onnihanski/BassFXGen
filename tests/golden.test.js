// Old seeds keep making the same recipes. With every newer option switched off,
// the generator must give exactly the recipes stored in the fixture.
// If a change to the output is on purpose, rewrite the fixture with
// node tests/helpers/write-golden.mjs and say so in the PR.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { goldenCases, goldenOf } from './helpers/golden.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/golden-recipes.json', import.meta.url), 'utf8'));

test('the fixture covers every golden case', () => {
  assert.deepEqual(Object.keys(fixture).sort(), goldenCases().map((c) => c.name).sort());
});

test('every golden case still gives the stored recipe', () => {
  for (const c of goldenCases()) {
    assert.deepEqual(goldenOf(c.run()), fixture[c.name], c.name);
  }
});
