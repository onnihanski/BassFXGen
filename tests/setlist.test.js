import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { makeFavourite } from '../js/favourites.js';
import { PEDALS } from '../js/pedals.js';
import {
  setlistsKey, makeSetlist, itemFromFavourite, itemFromRecipe, songTitle, renameSetlist,
  addItems, removeItem, moveItem, updateItem, addSetlist, replaceSetlist, removeSetlist,
  checkSetlist, loadSetlists, saveSetlists, itemsForLink, MAX_ITEMS, SONG_LENGTH, SETLIST_NOTE_LENGTH,
} from '../js/setlist.js';

const { effects } = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8'));
const byId = new Map(effects.map((e) => [e.id, e]));
const NOW = new Date('2026-12-09T22:00:00Z');
const B2 = PEDALS.b2four;

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
}
const throwingStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };

function fav(seed, name) {
  const recipe = generateRandom(effects, seed);
  return makeFavourite(recipe, name, { id: `f${seed}`, now: NOW });
}
function item(seed, name = `Patch ${seed}`) {
  return itemFromFavourite(fav(seed, name), { id: `i${seed}` });
}
function setOf(...seeds) {
  return makeSetlist('Friday gig', seeds.map((s) => item(s)), { id: 's1', now: NOW });
}

test('storage key is per pedal', () => {
  assert.equal(setlistsKey(B2), `${B2.id}.setlists`);
});

test('an item copies the favourite, so changing the favourite later does not change it', () => {
  const f = fav(1, 'Funk');
  f.recipe.notes = 'Slap the verse';
  const it = itemFromFavourite(f, { id: 'x' });
  assert.equal(it.name, 'Funk');
  assert.equal(it.song, '');
  assert.equal(it.note, 'Slap the verse');
  f.recipe.slots[0].values = {};
  assert.notDeepEqual(it.recipe.slots[0].values, {});
});

test('itemFromRecipe makes an item from a bare recipe and name', () => {
  const it = itemFromRecipe(generateRandom(effects, 3), 'From a link', { id: 'y' });
  assert.equal(it.name, 'From a link');
  assert.ok(it.recipe.slots.length >= 1);
});

test('songTitle falls back to the patch name', () => {
  const it = item(1, 'Funk');
  assert.equal(songTitle(it), 'Funk');
  assert.equal(songTitle({ ...it, song: 'Night Bus' }), 'Night Bus');
});

test('makeSetlist cleans the name and caps the items', () => {
  const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => ({ ...item(1), id: `n${i}` }));
  const s = makeSetlist('  ', many, { id: 'a', now: NOW });
  assert.equal(s.name, 'Setlist');
  assert.equal(s.items.length, MAX_ITEMS);
  assert.equal(s.savedAt, NOW.toISOString());
});

test('rename keeps the old name when the new one is empty', () => {
  const s = setOf(1);
  assert.equal(renameSetlist(s, 'Sat').name, 'Sat');
  assert.equal(renameSetlist(s, '   ').name, 'Friday gig');
});

test('add, remove and move items without changing the original', () => {
  const s = setOf(1, 2, 3);
  const ids = (x) => x.items.map((i) => i.id);
  assert.deepEqual(ids(moveItem(s, 0, 2)), ['i2', 'i3', 'i1']);
  assert.deepEqual(ids(moveItem(s, 2, 0)), ['i3', 'i1', 'i2']);
  assert.deepEqual(ids(moveItem(s, 1, 99)), ['i1', 'i3', 'i2']);
  assert.equal(moveItem(s, 5, 0), s);
  assert.equal(moveItem(s, 1, 1), s);
  assert.deepEqual(ids(removeItem(s, 'i2')), ['i1', 'i3']);
  assert.deepEqual(ids(addItems(s, [item(4)])), ['i1', 'i2', 'i3', 'i4']);
  assert.deepEqual(ids(s), ['i1', 'i2', 'i3']);
});

test('updateItem cleans song and note to their limits', () => {
  const s = updateItem(setOf(1), 'i1', { song: `  Night\n Bus ${'x'.repeat(80)}`, note: 'a'.repeat(400) });
  assert.ok(s.items[0].song.startsWith('Night Bus'));
  assert.ok(s.items[0].song.length <= SONG_LENGTH);
  assert.equal(s.items[0].note.length, SETLIST_NOTE_LENGTH);
  const onlySong = updateItem(s, 'i1', { song: 'Low Tide' });
  assert.equal(onlySong.items[0].note, s.items[0].note);
});

test('list helpers add newest first, replace and remove by id', () => {
  const a = setOf(1);
  const b = { ...setOf(2), id: 's2' };
  let list = addSetlist(addSetlist([], a), b);
  assert.deepEqual(list.map((s) => s.id), ['s2', 's1']);
  list = replaceSetlist(list, renameSetlist(a, 'New'));
  assert.equal(list[1].name, 'New');
  assert.deepEqual(removeSetlist(list, 's2').map((s) => s.id), ['s1']);
});

test('save and load round trip', () => {
  const store = memoryStorage();
  const s = updateItem(setOf(1, 2), 'i1', { song: 'Night Bus', note: 'Octave in chorus' });
  assert.equal(saveSetlists(store, [s], B2), true);
  const { setlists, skipped, ok } = loadSetlists(store, byId, B2);
  assert.equal(ok, true);
  assert.equal(skipped, 0);
  assert.deepEqual(setlists, [s]);
});

test('load drops broken items, counts them and survives bad storage', () => {
  const s = setOf(1, 2);
  const broken = { ...s, items: [s.items[0], { name: 'bad', recipe: { slots: [{ effectId: 'nope', values: {} }] } }] };
  const store = memoryStorage({ [setlistsKey(B2)]: JSON.stringify([broken, 'not a setlist']) });
  const result = loadSetlists(store, byId, B2);
  assert.equal(result.setlists.length, 1);
  assert.equal(result.setlists[0].items.length, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(loadSetlists(memoryStorage({ [setlistsKey(B2)]: '{oops' }), byId, B2).ok, false);
  assert.deepEqual(loadSetlists(throwingStorage, byId, B2), { setlists: [], skipped: 0, ok: false });
  assert.equal(saveSetlists(throwingStorage, [], B2), false);
  assert.deepEqual(loadSetlists(memoryStorage(), byId, B2), { setlists: [], skipped: 0, ok: true });
});

test('checkSetlist refuses non-setlists', () => {
  assert.equal(checkSetlist(null, byId).setlist, null);
  assert.equal(checkSetlist({ items: 'x' }, byId).setlist, null);
});

test('itemsForLink sends the song as the name and the note as recipe notes', () => {
  const s = updateItem(setOf(1, 2), 'i1', { song: 'Night Bus', note: 'Octave in chorus' });
  const favs = itemsForLink(s);
  assert.equal(favs[0].name, 'Night Bus');
  assert.equal(favs[0].recipe.notes, 'Octave in chorus');
  assert.equal(favs[1].name, 'Patch 2');
  assert.equal(s.items[0].recipe.notes, undefined);
});

// --- Loading into the pedal (#128) ---
import { findEmptyRun, pedalNameFor, setPatchNumbers, patchRange } from '../js/setlist.js';

test('findEmptyRun finds the first long enough run of empty patches', () => {
  const empty = [3, 5, 6, 7, 10, 11, 12, 13];
  assert.deepEqual(findEmptyRun(empty, 1), [3]);
  assert.deepEqual(findEmptyRun(empty, 3), [5, 6, 7]);
  assert.deepEqual(findEmptyRun(empty, 4), [10, 11, 12, 13]);
  assert.deepEqual(findEmptyRun(empty, 2, 8), [10, 11]);
  assert.equal(findEmptyRun(empty, 5), null);
  assert.equal(findEmptyRun(empty, 0), null);
  assert.equal(findEmptyRun([], 1), null);
});

test('pedalNameFor uses only characters the pedal allows, cut to its length', () => {
  const it = item(1, 'Funk');
  assert.equal(pedalNameFor(it), 'Funk');
  assert.equal(pedalNameFor({ ...it, song: 'Night Bus' }), 'Night Bus');
  assert.equal(pedalNameFor({ ...it, recipe: { ...it.recipe, patchName: 'SLAP' }, song: 'x' }), 'SLAP');
  assert.equal(pedalNameFor({ ...it, song: 'Hääyö — a very long title' }), 'Hy a very long');
  assert.equal(pedalNameFor({ ...it, name: 'ÄÖ', song: '' }), 'BassFXGen');
});

test('setPatchNumbers stores where each song went and survives a reload', () => {
  const s = setPatchNumbers(setOf(1, 2, 3), [21, 22, null], NOW);
  assert.deepEqual(s.items.map((i) => i.patch), [21, 22, undefined]);
  assert.equal(s.loadedAt, NOW.toISOString());
  const store = memoryStorage();
  saveSetlists(store, [s], B2);
  const loaded = loadSetlists(store, byId, B2).setlists[0];
  assert.deepEqual(loaded.items.map((i) => i.patch), [21, 22, undefined]);
  assert.equal(loaded.loadedAt, NOW.toISOString());
  assert.equal(setPatchNumbers(s, []).items[0].patch, undefined);
});

test('patchRange words', () => {
  assert.equal(patchRange([21, 22, 23]), 'patches 21–23');
  assert.equal(patchRange([7]), 'patch 7');
  assert.equal(patchRange([]), '');
});
