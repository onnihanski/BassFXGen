// Writes tests/fixtures/link-corpus.json: share links of every kind with what
// they open, made with the share-link code as it was before the library move
// (msplus-kit). tests/link-corpus.test.js checks that every link still opens the
// same recipe and that a recipe still makes the same link, byte for byte.
//
// The corpus is a frozen contract: links already shared must keep working.
// Rewrite it only to ADD links, never to change an existing entry:
//   node tests/helpers/write-link-corpus.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { encodeRecipe, decodeRecipe, encodeSetlist, decodeSetlist } from '../../js/share-link.js';
import { presetsFor, presetToRecipe } from '../../js/sounds-like.js';
import { makeFavourite } from '../../js/favourites.js';
import { goldenCases } from './golden.js';
import { generateRandom } from '../../js/generator.js';
import { ALL_PEDAL_DATA } from './pedal-data.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const soundsLike = read('../../data/sounds-like.json');

const entries = [];
const seen = new Set();

function addLink(pedal, byId, link, source) {
  if (seen.has(link)) return;
  seen.add(link);
  const result = decodeRecipe(link, byId, pedal);
  if (result.error) {
    entries.push({ kind: 'error', source, pedal: pedal.id, link, error: result.error });
    return;
  }
  entries.push({
    kind: 'recipe', source, pedal: pedal.id, link, recipe: result.recipe,
    reencoded: encodeRecipe(result.recipe, byId, pedal),
  });
}

function addRecipe(pedal, byId, recipe, source) {
  addLink(pedal, byId, encodeRecipe(recipe, byId, pedal), source);
}

// A v2 link as a version 1 link: v1 had no t, a or b fields.
function asV1(link) {
  return link.split('/').filter((p) => !/^[tab]=/.test(p)).join('/').replace(/^v2\//, 'v1/');
}

const golden = goldenCases();

for (const { pedal, byId, effects } of ALL_PEDAL_DATA) {
  // Generated recipes as rolled (seed kept) and as edited (no seed).
  // A pedal without golden cases (MS-60B+) gets its own random rolls.
  const mine = golden.filter((c) => c.name.startsWith(`${pedal.id} `));
  const cases = mine.length ? mine : Array.from({ length: 24 }, (_, i) => ({
    name: `${pedal.id} random ${i + 1}`,
    run: () => generateRandom(effects, i + 1, { pedal, includePedal: i % 3 === 0, size: i % 4 === 0 ? 3 : undefined }),
  }));
  const bases = new Map();
  for (const c of cases) {
    const recipe = c.run();
    bases.set(c.name, recipe);
    addRecipe(pedal, byId, recipe, `${mine.length ? 'golden' : 'random'}: ${c.name}`);
  }

  // Sounds like presets: names and notes, no seed.
  for (const preset of presetsFor(soundsLike, pedal, byId)) {
    addRecipe(pedal, byId, presetToRecipe(preset, byId, pedal), `sounds-like: ${preset.id}`);
  }

  // Hand-made extras: every text field, characters that need encoding, effects off, edited.
  const base = bases.get(`${pedal.id} random 3`);
  {
    const extras = [
      { patchName: 'Funk', level: 80 },
      { patchName: "Rock'n (roll)!", level: 0, notes: 'Thumb only *loud*\nBridge pickup', author: 'Onni', basedOn: 'gallery:12' },
      { patchName: 'Äänekäs ñ €', notes: 'Ünïcödé 🎸 test', author: 'Mia / Leo', basedOn: 'Funk by Leo' },
      { level: 100, edited: true, seed: null },
      { notes: 'a%20b & c=d / e ~ f', author: '#hash' },
    ];
    extras.forEach((extra, i) => {
      const recipe = { ...base, pedal: pedal.id, ...extra };
      recipe.slots = base.slots.map((s, j) => ({ ...s, ...(j % 2 === i % 2 ? { off: true } : {}) }));
      addRecipe(pedal, byId, recipe, `hand-made: extras ${i + 1}`);
    });

    // Version 1 links, links from a newer app (unknown fields), odd spellings.
    const v2 = encodeRecipe({ ...base, pedal: pedal.id, patchName: 'Old', level: 50, notes: 'x', author: 'Onni' }, byId, pedal);
    addLink(pedal, byId, asV1(v2), 'hand-made: v1');
    addLink(pedal, byId, `#${v2}`, 'hand-made: leading #');
    addLink(pedal, byId, `${v2}/`, 'hand-made: trailing /');
    addLink(pedal, byId, v2.replace('/n=', '/z=future/n='), 'hand-made: unknown field');

    // Links that must keep failing with the same sentence.
    addLink(pedal, byId, asV1(v2).replace('/n=', '/z=future/n='), 'error: v1 with unknown field');
    addLink(pedal, byId, v2.replace(/^v2/, 'v9'), 'error: newer version');
    addLink(pedal, byId, v2.replace(`/${pedal.id}/`, '/nopedal/'), 'error: other pedal');
    addLink(pedal, byId, v2.replace('/n=Old', '/n=Old/n=Again'), 'error: field twice');
    addLink(pedal, byId, v2.replace('/l=50', '/l=101'), 'error: level too high');
    addLink(pedal, byId, v2.replace('/l=50', '/l=x'), 'error: level not a number');
    addLink(pedal, byId, `${v2}/no-such-effect:1,2`, 'error: unknown effect');
    addLink(pedal, byId, v2.replace(/:([^/]*)$/, ':$1,1'), 'error: too many knobs');
    addLink(pedal, byId, v2.replace('/n=Old', '/n=%E0%A4%A'), 'error: garbled name');
    addLink(pedal, byId, `v2/${pedal.id}/!!!`, 'error: garbled slot');
  }
}

// Setlist links. Their compressed bytes depend on the zlib build, so the test
// checks what they open, and that a list encodes to a link that opens the same.
const setlists = [];
for (const { pedal, byId } of ALL_PEDAL_DATA) {
  const recipes = entries.filter((e) => e.kind === 'recipe' && e.pedal === pedal.id).slice(0, 6).map((e) => e.recipe);
  const favourites = recipes.map((r, i) => makeFavourite(r, `Song ${i + 1}`, { id: `f${i}`, now: new Date(0) }));
  for (const options of [{}, { name: 'Friday gig', author: 'Onni' }]) {
    const link = await encodeSetlist(favourites, byId, pedal, options);
    const decoded = await decodeSetlist(link, byId, pedal);
    setlists.push({ kind: 'setlist', pedal: pedal.id, items: favourites.map((f) => ({ name: f.name, recipe: f.recipe })), options, link, ...decoded });
  }
}

const file = new URL('../fixtures/link-corpus.json', import.meta.url);
const lines = [...entries, ...setlists].map((e) => JSON.stringify(e));
writeFileSync(file, `[\n${lines.join(',\n')}\n]\n`);
const count = (kind) => [...entries, ...setlists].filter((e) => e.kind === kind).length;
console.log(`Wrote ${lines.length} links: ${count('recipe')} recipes, ${count('error')} errors, ${count('setlist')} setlists`);
