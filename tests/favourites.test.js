import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import {
  STORAGE_KEY, MAX_NAME_LENGTH, makeFavourite, addFavourite, renameFavourite,
  removeFavourite, favouriteToRecipe, loadFavourites, saveFavourites,
  exportFavourites, parseFavouritesFile, checkFavourite, checkFavourites, mergeFavourites,
  FILE_FORMAT, FILE_VERSION,
} from '../js/favourites.js';

const { effects } = JSON.parse(
  readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8')
);
const byId = new Map(effects.map((e) => [e.id, e]));
const NOW = new Date('2026-12-08T12:00:00Z');

// In-memory stand-in for localStorage.
function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

const throwingStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('QuotaExceededError'); },
};

function recipe(seed = 42) {
  return generateRandom(effects, seed);
}

test('makeFavourite copies the recipe without lock state', () => {
  const r = recipe();
  r.slots[0].locked = true;
  const fav = makeFavourite(r, 'Funk', { id: 'a', now: NOW });
  assert.equal(fav.id, 'a');
  assert.equal(fav.name, 'Funk');
  assert.equal(fav.savedAt, '2026-12-08T12:00:00.000Z');
  assert.equal(fav.recipe.seed, 42);
  assert.equal(fav.recipe.slots.length, r.slots.length);
  for (const slot of fav.recipe.slots) assert.ok(!('locked' in slot));

  // Changing the recipe afterwards doesn't change the favourite.
  const before = JSON.stringify(fav);
  r.slots[0].values[Object.keys(r.slots[0].values)[0]] = 'changed';
  assert.equal(JSON.stringify(fav), before);
});

test('an empty name falls back to the seed, long names are cut', () => {
  assert.equal(makeFavourite(recipe(7), '   ', { id: 'a', now: NOW }).name, 'Recipe 7');
  assert.equal(makeFavourite(recipe(7), '  Iso   basso ', { id: 'a', now: NOW }).name, 'Iso basso');
  assert.equal(makeFavourite(recipe(7), 'x'.repeat(200), { id: 'a', now: NOW }).name.length, MAX_NAME_LENGTH);
});

test('makeFavourite gives unique ids by default', () => {
  const ids = new Set(Array.from({ length: 50 }, () => makeFavourite(recipe(), 'x').id));
  assert.equal(ids.size, 50);
});

test('add puts the new favourite first, rename and remove change only one', () => {
  let list = [];
  list = addFavourite(list, makeFavourite(recipe(1), 'Eka', { id: 'a', now: NOW }));
  list = addFavourite(list, makeFavourite(recipe(2), 'Toka', { id: 'b', now: NOW }));
  assert.deepEqual(list.map((f) => f.id), ['b', 'a']);

  const renamed = renameFavourite(list, 'a', ' Uusi nimi ');
  assert.deepEqual(renamed.map((f) => f.name), ['Toka', 'Uusi nimi']);
  assert.equal(list[1].name, 'Eka', 'the old list is not changed');
  assert.equal(renameFavourite(list, 'a', '  '), list, 'an empty name keeps the old one');

  assert.deepEqual(removeFavourite(list, 'b').map((f) => f.id), ['a']);
  assert.deepEqual(removeFavourite(list, 'nope').map((f) => f.id), ['b', 'a']);
});

test('favouriteToRecipe gives back the same unlocked recipe', () => {
  const r = recipe(99);
  const back = favouriteToRecipe(makeFavourite(r, 'x', { id: 'a', now: NOW }));
  assert.deepEqual(back, r);
});

test('save and load round-trip through storage', () => {
  const storage = memoryStorage();
  const list = [makeFavourite(recipe(5), 'Viisi', { id: 'a', now: NOW })];
  assert.equal(saveFavourites(storage, list), true);
  assert.ok(STORAGE_KEY in storage.data);
  assert.deepEqual(loadFavourites(storage), { favourites: list, ok: true });
});

test('load with nothing saved gives an empty list', () => {
  assert.deepEqual(loadFavourites(memoryStorage()), { favourites: [], ok: true });
});

test('broken stored data or blocked storage does not throw', () => {
  assert.deepEqual(loadFavourites(memoryStorage({ [STORAGE_KEY]: '{oops' })), { favourites: [], ok: false });
  assert.deepEqual(loadFavourites(memoryStorage({ [STORAGE_KEY]: '{"a":1}' })), { favourites: [], ok: false });
  assert.deepEqual(loadFavourites(throwingStorage), { favourites: [], ok: false });
  assert.equal(saveFavourites(throwingStorage, []), false);
});

// --- Import and export (#11) ---

function fav(seed, id = `id-${seed}`, name = `Fav ${seed}`) {
  return makeFavourite(recipe(seed), name, { id, now: NOW });
}

function withRecipe(change) {
  const f = structuredClone(fav(42));
  change(f.recipe);
  return f;
}

test('export and import round-trip', () => {
  const list = [fav(1), fav(2), fav(3)];
  const text = exportFavourites(list, NOW);
  const data = JSON.parse(text);
  assert.equal(data.format, FILE_FORMAT);
  assert.equal(data.version, FILE_VERSION);
  assert.equal(data.exportedAt, NOW.toISOString());
  assert.deepEqual(parseFavouritesFile(text, byId), { favourites: list, skipped: 0 });
});

test('a bare array of favourites is accepted too', () => {
  const list = [fav(1)];
  assert.deepEqual(parseFavouritesFile(JSON.stringify(list), byId), { favourites: list, skipped: 0 });
});

test('files that are not favourites files are rejected', () => {
  assert.deepEqual(parseFavouritesFile('not json', byId), { error: 'not JSON' });
  assert.deepEqual(parseFavouritesFile('{"a":1}', byId), { error: 'not a favourites file' });
  assert.deepEqual(parseFavouritesFile('42', byId), { error: 'not a favourites file' });
  const future = JSON.stringify({ format: FILE_FORMAT, version: 99, favourites: [] });
  assert.deepEqual(parseFavouritesFile(future, byId), { error: 'unsupported version 99' });
});

test('invalid recipes are skipped, valid ones kept', () => {
  const firstParam = (r) => byId.get(r.slots[0].effectId).params[0];
  const broken = [
    null,
    'text',
    { name: 'no recipe' },
    withRecipe((r) => { r.seed = -1; }),
    withRecipe((r) => { r.seed = 1.5; }),
    withRecipe((r) => { r.slots = []; }),
    withRecipe((r) => { r.slots = Array(6).fill(r.slots[0]); }),
    withRecipe((r) => { r.slots[0].effectId = 'NOT_AN_EFFECT'; }),
    withRecipe((r) => { delete r.slots[0].values; }),
    withRecipe((r) => { r.slots[0] = 'slot'; }),
    withRecipe((r) => {
      const p = firstParam(r);
      r.slots[0].values[p.name] = p.type === 'list' ? 'NOPE' : p.max + 1;
    }),
    withRecipe((r) => { delete r.slots[0].values[firstParam(r).name]; }),
  ];
  const good = [fav(1), fav(2)];
  const text = exportFavourites([good[0], ...broken, good[1]], NOW);
  assert.deepEqual(parseFavouritesFile(text, byId), { favourites: good, skipped: broken.length });
});

test('two amps in one imported recipe are rejected', () => {
  const amps = effects.filter((e) => e.category === 'BASS AMP').slice(0, 2);
  const slots = amps.map((e) => ({
    effectId: e.id,
    values: Object.fromEntries(e.params.map((p) => [p.name, p.type === 'list' ? p.values[0] : p.min])),
  }));
  const { favourite, errors } = checkFavourite({ name: 'x', recipe: { seed: 1, slots } }, byId);
  assert.equal(favourite, null);
  assert.ok(errors.some((e) => e.includes('too many BASS AMP')));
});

test('imported favourites are cleaned', () => {
  const raw = structuredClone(fav(42));
  raw.id = 123;
  raw.name = '   ';
  raw.savedAt = 'yesterday';
  raw.extra = 'dropped';
  raw.recipe.slots[0].name = 'Wrong name';
  raw.recipe.slots[0].category = 'REVERB';
  raw.recipe.slots[0].locked = true;
  raw.recipe.slots[0].values.EXTRA = 5;

  const { favourite } = checkFavourite(raw, byId, { now: NOW });
  const expected = fav(42);
  assert.equal(typeof favourite.id, 'string');
  assert.notEqual(favourite.id, '123');
  assert.equal(favourite.name, 'Recipe 42');
  assert.equal(favourite.savedAt, NOW.toISOString());
  assert.ok(!('extra' in favourite));
  assert.deepEqual(favourite.recipe, expected.recipe);
});

test('imported values stay within effects.json ranges', () => {
  const list = Array.from({ length: 200 }, (_, i) => fav(i * 104729 + 3));
  const { favourites } = parseFavouritesFile(exportFavourites(list, NOW), byId);
  assert.equal(favourites.length, 200);
  for (const f of favourites) {
    for (const slot of f.recipe.slots) {
      for (const p of byId.get(slot.effectId).params) {
        const v = slot.values[p.name];
        if (p.type === 'list') assert.ok(p.values.includes(v));
        else assert.ok(v >= p.min && v <= p.max);
      }
    }
  }
});

test('checkFavourites counts what it drops', () => {
  assert.deepEqual(checkFavourites([fav(1), {}, fav(2)], byId), { favourites: [fav(1), fav(2)], skipped: 1 });
});

test('merge appends new favourites and skips exact duplicates', () => {
  const existing = [fav(1), fav(2)];
  const copyOf1 = { ...fav(1), id: 'other', name: 'Same recipe' };
  const sameIdNewRecipe = fav(3, 'id-1');
  const fresh = fav(4);
  let n = 0;
  const { list, added, duplicates } = mergeFavourites(
    existing, [copyOf1, sameIdNewRecipe, fresh], { makeId: () => `new-${++n}` }
  );
  assert.equal(added, 2);
  assert.equal(duplicates, 1);
  assert.deepEqual(list.map((f) => f.id), ['id-1', 'id-2', 'new-1', 'id-4']);
  assert.equal(list[2].recipe.seed, 3);
  assert.equal(existing.length, 2, 'the old list is not changed');
});

test('an edited recipe keeps its edited mark through save, load and import (#38)', () => {
  const recipe = { ...generateRandom(effects, 7), seed: null, edited: true };
  const fav = makeFavourite(recipe, '', { id: 'e1', now: NOW });
  assert.equal(fav.name, 'Edited recipe');
  assert.equal(fav.recipe.edited, true);
  assert.equal(favouriteToRecipe(fav).edited, true);
  const { favourite, errors } = checkFavourite(JSON.parse(JSON.stringify(fav)), byId, { now: NOW });
  assert.deepEqual(errors, []);
  assert.equal(favourite.recipe.edited, true);
  // A generated recipe has no mark.
  assert.equal('edited' in makeFavourite(generateRandom(effects, 7), 'x').recipe, false);
});

test('an effect turned off stays off in favourites and imports (#38)', () => {
  const recipe = generateRandom(effects, 7);
  recipe.slots[0].off = true;
  const fav = makeFavourite(recipe, 'Off', { id: 'o1', now: NOW });
  assert.equal(fav.recipe.slots[0].off, true);
  assert.equal('off' in fav.recipe.slots[1], false);
  assert.equal(favouriteToRecipe(fav).slots[0].off, true);
  const { favourite } = checkFavourite(JSON.parse(JSON.stringify(fav)), byId, { now: NOW });
  assert.equal(favourite.recipe.slots[0].off, true);
});

test('patch name and level are kept with a favourite (#38)', () => {
  const recipe = { ...generateRandom(effects, 7), patchName: 'Funky', level: 80 };
  const fav = makeFavourite(recipe, '', { id: 'p1', now: NOW });
  assert.equal(fav.name, 'Funky');
  assert.equal(fav.recipe.patchName, 'Funky');
  assert.equal(fav.recipe.level, 80);
  assert.equal(favouriteToRecipe(fav).level, 80);
  const { favourite } = checkFavourite({ ...JSON.parse(JSON.stringify(fav)), recipe: { ...fav.recipe, level: 300 } }, byId, { now: NOW });
  assert.equal(favourite.recipe.patchName, 'Funky');
  assert.equal('level' in favourite.recipe, false);
});

test('a favourite keeps at most 14 characters of the patch name, like the name field', () => {
  const recipe = { ...generateRandom(effects, 7), patchName: 'ABCDEFGHIJKLMNOP' };
  const fav = makeFavourite(recipe, 'Long', { id: 'p2', now: NOW });
  assert.equal(fav.recipe.patchName, 'ABCDEFGHIJKLMN');
  const { favourite } = checkFavourite({ ...fav, recipe: { ...fav.recipe, patchName: 'ABCDEFGHIJKLMNOP' } }, byId, { now: NOW });
  assert.equal(favourite.recipe.patchName, 'ABCDEFGHIJKLMN');
});

test('a chain reordered by hand loads (the pedal allows any order)', () => {
  const reordered = withRecipe((r) => { r.slots.reverse(); });
  const text = exportFavourites([reordered], NOW);
  const { favourites, skipped } = parseFavouritesFile(text, byId);
  assert.equal(skipped, 0);
  assert.deepEqual(favourites[0].recipe.slots.map((s) => s.effectId), reordered.recipe.slots.map((s) => s.effectId));
});
