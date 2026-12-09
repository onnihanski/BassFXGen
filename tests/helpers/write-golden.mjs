// Rewrites tests/fixtures/golden-recipes.json from the current generator.
// Only run this when a change to generated recipes is on purpose: the fixture
// is what proves that old seeds still make the same recipes.
//   node tests/helpers/write-golden.mjs

import { writeFileSync } from 'node:fs';
import { goldenCases, goldenOf } from './golden.js';

const out = {};
for (const c of goldenCases()) out[c.name] = goldenOf(c.run());
const file = new URL('../fixtures/golden-recipes.json', import.meta.url);
// One recipe per line, so a diff shows which cases changed.
const lines = Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
writeFileSync(file, `{\n${lines.join(',\n')}\n}\n`);
console.log(`Wrote ${Object.keys(out).length} recipes to tests/fixtures/golden-recipes.json`);
