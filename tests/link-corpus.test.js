// Every link in tests/fixtures/link-corpus.json must open exactly as it did when
// the corpus was frozen, and a recipe must still make the same link byte for
// byte. This guards shared links while the share-link code moves into the
// msplus-kit library. Never edit an entry; see tests/helpers/write-link-corpus.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeRecipe, decodeRecipe, encodeSetlist, decodeSetlist } from '../js/share-link.js';
import { ALL_PEDAL_DATA } from './helpers/pedal-data.js';

const corpus = JSON.parse(readFileSync(new URL('./fixtures/link-corpus.json', import.meta.url), 'utf8'));
const dataFor = (id) => ALL_PEDAL_DATA.find((d) => d.pedal.id === id);
const of = (kind) => corpus.filter((e) => e.kind === kind);

test('the corpus covers every pedal and every kind of link', () => {
  for (const { pedal } of ALL_PEDAL_DATA) {
    for (const kind of ['recipe', 'error', 'setlist']) {
      assert.ok(corpus.some((e) => e.pedal === pedal.id && e.kind === kind), `${pedal.id} ${kind}`);
    }
  }
  assert.ok(of('recipe').some((e) => e.link.startsWith('v1/')), 'a v1 link');
  assert.ok(of('recipe').length >= 200);
});

test('every recipe link opens the same recipe and re-encodes to the same link', () => {
  for (const entry of of('recipe')) {
    const { pedal, byId } = dataFor(entry.pedal);
    const result = decodeRecipe(entry.link, byId, pedal);
    assert.deepEqual(result, { recipe: entry.recipe }, entry.source);
    assert.equal(encodeRecipe(entry.recipe, byId, pedal), entry.reencoded, entry.source);
  }
});

test('every broken link fails with the same sentence', () => {
  for (const entry of of('error')) {
    const { pedal, byId } = dataFor(entry.pedal);
    assert.deepEqual(decodeRecipe(entry.link, byId, pedal), { error: entry.error }, entry.source);
  }
});

test('every setlist link opens the same list, and the list still encodes to a link that does', async () => {
  for (const entry of of('setlist')) {
    const { pedal, byId } = dataFor(entry.pedal);
    const expected = { setlist: entry.setlist, skipped: entry.skipped };
    assert.deepEqual(await decodeSetlist(entry.link, byId, pedal), expected);
    // Compressed bytes may differ between zlib builds, so compare what the new link opens.
    const link = await encodeSetlist(entry.items, byId, pedal, entry.options);
    assert.deepEqual(await decodeSetlist(link, byId, pedal), expected);
  }
});
