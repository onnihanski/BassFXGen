import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import {
  STORAGE_KEY, MAX_NAME_LENGTH, makeFavourite, addFavourite, renameFavourite,
  removeFavourite, favouriteToRecipe, loadFavourites, saveFavourites,
} from '../js/favourites.js';

const { effects } = JSON.parse(
  readFileSync(new URL('../data/effects.json', import.meta.url), 'utf8')
);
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
  assert.equal(makeFavourite(recipe(7), '   ', { id: 'a', now: NOW }).name, 'Resepti 7');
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
