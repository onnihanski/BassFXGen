// Gig setlists (#126): an ordered list of songs, each with a recipe, a song
// title and a note. Pure (no DOM), so it can be tested with node --test.
//
// A setlist is stored per pedal in localStorage under "<pedal id>.setlists":
// { id, name, savedAt, items: [item] }
// An item is a favourite (id, name, savedAt, recipe; see favourites.js) plus
// song and note. It keeps its own copy of the recipe, so deleting or renaming
// a favourite never breaks a setlist.

import { DEFAULT_PEDAL } from './pedals.js';
import { checkFavourite, makeFavourite, cleanLine, cleanNotes, cleanName } from './favourites.js';
import { MAX_SETLIST } from './share-link.js';

export const SONG_LENGTH = 40;
export const SETLIST_NOTE_LENGTH = 200;
export const MAX_ITEMS = MAX_SETLIST;
export const MAX_SETLISTS = 50;

export function setlistsKey(pedal = DEFAULT_PEDAL) {
  return `${pedal.id}.setlists`;
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isPlainObject(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export function cleanSong(text) {
  return cleanLine(text, SONG_LENGTH);
}

export function cleanSetlistNote(text) {
  return cleanNotes(text).slice(0, SETLIST_NOTE_LENGTH).trim();
}

// An item from a favourite. The song title starts empty (the patch name shows
// instead) and the note starts as the recipe's own notes.
export function itemFromFavourite(fav, { id = newId() } = {}) {
  return {
    id,
    name: fav.name,
    savedAt: fav.savedAt,
    recipe: structuredClone(fav.recipe),
    song: '',
    note: cleanSetlistNote(fav.recipe.notes ?? ''),
  };
}

// An item from a recipe and a name (e.g. a patch from a shared setlist link).
export function itemFromRecipe(recipe, name, options = {}) {
  return itemFromFavourite(makeFavourite(recipe, name), options);
}

export function makeSetlist(name, items = [], { id = newId(), now = new Date() } = {}) {
  return {
    id,
    name: cleanName(name) || 'Setlist',
    savedAt: now.toISOString(),
    items: items.slice(0, MAX_ITEMS),
  };
}

// What the stage and cue sheet show for an item: the song, or the patch name.
export function songTitle(item) {
  return item.song || item.name;
}

// --- List changes. Each returns a new setlist; the old one is untouched. ---

export function renameSetlist(setlist, name) {
  const clean = cleanName(name);
  return clean ? { ...setlist, name: clean } : setlist;
}

// Adds items at the end; past MAX_ITEMS the rest are left out.
export function addItems(setlist, items) {
  return { ...setlist, items: [...setlist.items, ...items].slice(0, MAX_ITEMS) };
}

export function removeItem(setlist, itemId) {
  return { ...setlist, items: setlist.items.filter((it) => it.id !== itemId) };
}

// Moves the item at index from to index to (both clamped to the list).
export function moveItem(setlist, from, to) {
  const items = [...setlist.items];
  if (from < 0 || from >= items.length) return setlist;
  const target = Math.max(0, Math.min(items.length - 1, to));
  if (target === from) return setlist;
  const [item] = items.splice(from, 1);
  items.splice(target, 0, item);
  return { ...setlist, items };
}

export function updateItem(setlist, itemId, { song, note } = {}) {
  return {
    ...setlist,
    items: setlist.items.map((it) => {
      if (it.id !== itemId) return it;
      const next = { ...it };
      if (song !== undefined) next.song = cleanSong(song);
      if (note !== undefined) next.note = cleanSetlistNote(note);
      return next;
    }),
  };
}

// Newest first, like favourites.
export function addSetlist(list, setlist) {
  return [setlist, ...list].slice(0, MAX_SETLISTS);
}

export function replaceSetlist(list, setlist) {
  return list.map((s) => (s.id === setlist.id ? setlist : s));
}

export function removeSetlist(list, id) {
  return list.filter((s) => s.id !== id);
}

// --- Checking stored data ---

// Checks one stored setlist: each item's recipe is checked like a favourite
// (effects.json and the chain rules), broken items are dropped and counted.
// Returns { setlist, skipped } or { setlist: null } if it is not a setlist.
export function checkSetlist(raw, effectsById, { pedal = DEFAULT_PEDAL, now = new Date() } = {}) {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) return { setlist: null, skipped: 0 };
  const items = [];
  let skipped = 0;
  for (const rawItem of raw.items.slice(0, MAX_ITEMS)) {
    const { favourite } = checkFavourite(rawItem, effectsById, { pedal, now });
    if (!favourite) {
      skipped++;
      continue;
    }
    items.push({
      ...favourite, song: cleanSong(rawItem.song), note: cleanSetlistNote(rawItem.note),
      ...(isPatchNumber(rawItem.patch) ? { patch: rawItem.patch } : {}),
    });
  }
  skipped += Math.max(0, raw.items.length - MAX_ITEMS);
  const savedAt = new Date(typeof raw.savedAt === 'string' ? raw.savedAt : NaN);
  return {
    setlist: {
      id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
      name: cleanName(raw.name) || 'Setlist',
      savedAt: Number.isNaN(savedAt.getTime()) ? now.toISOString() : savedAt.toISOString(),
      items,
      ...(typeof raw.loadedAt === 'string' && !Number.isNaN(new Date(raw.loadedAt).getTime()) ? { loadedAt: raw.loadedAt } : {}),
    },
    skipped,
  };
}

// --- localStorage (can be missing, full or blocked: never throws) ---

// Returns { setlists, skipped, ok }. Broken stored data gives an empty list and ok: false.
export function loadSetlists(storage, effectsById, pedal = DEFAULT_PEDAL) {
  let data;
  try {
    const text = storage.getItem(setlistsKey(pedal));
    if (text === null) return { setlists: [], skipped: 0, ok: true };
    data = JSON.parse(text);
  } catch {
    return { setlists: [], skipped: 0, ok: false };
  }
  if (!Array.isArray(data)) return { setlists: [], skipped: 0, ok: false };
  const setlists = [];
  let skipped = 0;
  for (const raw of data.slice(0, MAX_SETLISTS)) {
    const result = checkSetlist(raw, effectsById, { pedal });
    if (result.setlist) setlists.push(result.setlist);
    skipped += result.skipped;
  }
  return { setlists, skipped, ok: true };
}

export function saveSetlists(storage, list, pedal = DEFAULT_PEDAL) {
  try {
    storage.setItem(setlistsKey(pedal), JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// The items as favourites, for encodeSetlist (share-link.js): the song title,
// when there is one, travels as the patch's name and the setlist note as the
// recipe's notes, so the set1 link format stays as it is.
export function itemsForLink(setlist) {
  return setlist.items.map((it) => ({
    id: it.id,
    name: songTitle(it),
    savedAt: it.savedAt,
    recipe: { ...it.recipe, ...(it.note ? { notes: it.note } : {}) },
  }));
}

// --- Loading a setlist into the pedal (#128) ---

const MAX_PATCH_NUMBER = 999;

function isPatchNumber(n) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_PATCH_NUMBER;
}

// The first run of count consecutive empty patches (1-based numbers), at or
// after from. emptyNumbers: the patches a backup found empty. Returns the
// numbers, or null when no run is long enough.
export function findEmptyRun(emptyNumbers, count, from = 1) {
  if (count < 1) return null;
  const empty = new Set(emptyNumbers);
  const sorted = [...empty].filter((n) => n >= from).sort((a, b) => a - b);
  for (const start of sorted) {
    let ok = true;
    for (let k = 1; k < count && ok; k++) ok = empty.has(start + k);
    if (ok) return Array.from({ length: count }, (_, k) => start + k);
  }
  return null;
}

// The name a song gets on the pedal: the recipe's patch name, else the song
// title, else the patch name in the app, with only the characters the pedal
// allows (manual p. 44) and at most nameLength of them.
export function pedalNameFor(item, nameLength = 14) {
  const pick = [item.recipe.patchName, item.song, item.name].find((t) => typeof t === 'string' && t.trim());
  const clean = (pick ?? '').replace(/[^!%&'+,\-.=_ A-Za-z0-9]/g, '').replace(/\s+/g, ' ').trim().slice(0, nameLength).trim();
  return clean || 'BassFXGen';
}

// Notes where each song went: numbers[i] for items[i], null for a song that
// was not written. Old numbers are cleared, since the set is now elsewhere.
export function setPatchNumbers(setlist, numbers, now = new Date()) {
  return {
    ...setlist,
    loadedAt: now.toISOString(),
    items: setlist.items.map((it, i) => {
      const { patch, ...rest } = it;
      return isPatchNumber(numbers[i]) ? { ...rest, patch: numbers[i] } : rest;
    }),
  };
}

// "Patches 21–28" for a status line.
export function patchRange(numbers) {
  if (!numbers.length) return '';
  return numbers.length === 1 ? `patch ${numbers[0]}` : `patches ${numbers[0]}–${numbers[numbers.length - 1]}`;
}
