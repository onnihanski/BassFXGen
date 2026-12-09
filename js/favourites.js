// Favourite recipes: list functions, JSON import/export and localStorage helpers.
// No DOM, so everything here can be tested with node --test.

import { validateChain } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';

export const STORAGE_KEY = 'b2four.favourites';

// Each pedal keeps its own list, so switching pedals never drops favourites.
// The B2 Four keeps the original key, so existing favourites stay where they are.
export function storageKey(pedal = DEFAULT_PEDAL) {
  return `${pedal.id}.favourites`;
}
export const MAX_NAME_LENGTH = 60;
// The patch name field on the recipe card takes 14 characters, the most the
// B2 Four keeps (js/zoom-sysex.js), so a favourite keeps no more than that.
export const PATCH_NAME_LENGTH = 14;
// Patch notes, the maker's nickname and "based on" travel with share links (#73).
export const NOTES_LENGTH = 200;
export const AUTHOR_LENGTH = 24;
export const BASED_ON_LENGTH = 80;
export const FILE_FORMAT = 'b2four.favourites';
export const FILE_VERSION = 1;
export const MAX_SEED = 4294967295;

// A favourite: { id, name, savedAt (ISO time), recipe: { pedal, seed, slots } }.
// seed is null for a recipe read from the pedal (it was not generated) or edited
// by hand (edited: true, issue #38).
// recipe.pedal is the pedal id; favourites saved before G2 support have none and are B2 Four.
// Slots keep effectId, name, category, values and off (only when the effect is off);
// the lock state is not saved,
// because it only matters while re-rolling.
export function makeFavourite(recipe, name, { id = newId(), now = new Date() } = {}) {
  return {
    id,
    name: cleanName(name) || defaultName(recipe),
    savedAt: now.toISOString(),
    recipe: {
      pedal: recipe.pedal ?? DEFAULT_PEDAL.id,
      seed: recipe.seed,
      ...(recipe.edited ? { edited: true } : {}),
      ...patchExtras(recipe),
      slots: recipe.slots.map((s) => ({
        effectId: s.effectId,
        name: s.name,
        category: s.category,
        values: { ...s.values },
        ...(s.off ? { off: true } : {}),
      })),
    },
  };
}

// Patch name and level (issue #38), kept only when they are sensible:
// a name of at most PATCH_NAME_LENGTH characters, a whole-number level 0–100.
// Notes, author (nickname) and basedOn (#73) are cleaned text cut to their limits.
export function patchExtras(recipe) {
  const extras = {};
  if (typeof recipe.patchName === 'string' && recipe.patchName.trim()) extras.patchName = recipe.patchName.slice(0, PATCH_NAME_LENGTH);
  if (Number.isInteger(recipe.level) && recipe.level >= 0 && recipe.level <= 100) extras.level = recipe.level;
  const notes = cleanNotes(recipe.notes);
  if (notes) extras.notes = notes;
  const author = cleanLine(recipe.author, AUTHOR_LENGTH);
  if (author) extras.author = author;
  const basedOn = cleanLine(recipe.basedOn, BASED_ON_LENGTH);
  if (basedOn) extras.basedOn = basedOn;
  return extras;
}

// Notes may have line breaks; other control characters and extra blank lines go.
export function cleanNotes(notes) {
  if (typeof notes !== 'string') return '';
  return notes.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, NOTES_LENGTH).trim();
}

export function defaultName(recipe) {
  if (typeof recipe.patchName === 'string' && recipe.patchName.trim() && recipe.source !== 'pedal') return cleanName(recipe.patchName);
  if (recipe.edited) return 'Edited recipe';
  if (recipe.seed === null) return cleanName(recipe.patchName ?? '') || 'Patch from pedal';
  return `Recipe ${recipe.seed}`;
}

export function cleanName(name) {
  return cleanLine(name, MAX_NAME_LENGTH);
}

// One line of text: spaces and line breaks collapsed, cut to max characters.
export function cleanLine(text, max) {
  if (typeof text !== 'string' && typeof text !== 'number') return '';
  return String(text).trim().replace(/\s+/g, ' ').slice(0, max).trim();
}

// Newest first, so a new favourite goes to the top of the list.
export function addFavourite(list, favourite) {
  return [favourite, ...list];
}

// An empty name keeps the old one.
export function renameFavourite(list, id, name) {
  const clean = cleanName(name);
  if (!clean) return list;
  return list.map((f) => (f.id === id ? { ...f, name: clean } : f));
}

export function removeFavourite(list, id) {
  return list.filter((f) => f.id !== id);
}

// The favourite as a recipe for the recipe card: all slots unlocked.
export function favouriteToRecipe(favourite) {
  return {
    pedal: favourite.recipe.pedal ?? DEFAULT_PEDAL.id,
    seed: favourite.recipe.seed,
    ...(favourite.recipe.edited ? { edited: true } : {}),
    ...patchExtras(favourite.recipe),
    slots: favourite.recipe.slots.map((s) => ({ ...s, values: { ...s.values }, locked: false })),
  };
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// localStorage can be missing, full or blocked (e.g. privacy settings),
// so both helpers catch errors and report them instead of throwing.

// Returns { favourites, ok }. Broken stored data gives an empty list and ok: false.
export function loadFavourites(storage, pedal = DEFAULT_PEDAL) {
  try {
    const text = storage.getItem(storageKey(pedal));
    if (text === null) return { favourites: [], ok: true };
    const data = JSON.parse(text);
    if (!Array.isArray(data)) return { favourites: [], ok: false };
    return { favourites: data, ok: true };
  } catch {
    return { favourites: [], ok: false };
  }
}

// Returns true if the list was saved.
export function saveFavourites(storage, list, pedal = DEFAULT_PEDAL) {
  try {
    storage.setItem(storageKey(pedal), JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// --- Import and export ---

// The exported file. Wrapped in an object with a format tag and version,
// so a later version of the app can recognise and convert old files.
export function exportFavourites(list, now = new Date()) {
  return JSON.stringify({
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: now.toISOString(),
    favourites: list,
  }, null, 2);
}

function isPlainObject(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

// Checks one favourite from a file or from localStorage against effects.json
// and the chain rules. Returns { favourite, errors }: a cleaned copy (name and
// category taken from effects.json, unknown keys dropped) or a list of problems.
// options.pedal: the pedal the list belongs to (default B2 Four); a recipe for another pedal is rejected.
export function checkFavourite(raw, effectsById, { now = new Date(), pedal = DEFAULT_PEDAL } = {}) {
  const errors = [];
  if (!isPlainObject(raw)) return { favourite: null, errors: ['not an object'] };
  const recipe = raw.recipe;
  if (!isPlainObject(recipe)) return { favourite: null, errors: ['recipe is missing'] };

  const recipePedal = recipe.pedal ?? DEFAULT_PEDAL.id;
  if (recipePedal !== pedal.id) {
    return { favourite: null, errors: [`recipe is for another pedal (${recipePedal})`] };
  }
  if (recipe.seed !== null && (!Number.isInteger(recipe.seed) || recipe.seed < 0 || recipe.seed > MAX_SEED)) {
    errors.push(`invalid seed ${recipe.seed}`);
  }
  if (!Array.isArray(recipe.slots) || recipe.slots.length < 1 || recipe.slots.length > pedal.maxEffects) {
    errors.push(`recipe must have 1–${pedal.maxEffects} slots`);
    return { favourite: null, errors };
  }
  if (!recipe.slots.every((s) => isPlainObject(s) && typeof s.effectId === 'string' && isPlainObject(s.values))) {
    errors.push('every slot needs an effectId and values');
    return { favourite: null, errors };
  }
  // Any order: the chain may have been reordered by hand, or read from the pedal.
  errors.push(...validateChain(recipe.slots, effectsById, pedal, { checkOrder: false }));
  if (errors.length) return { favourite: null, errors };

  const savedAt = new Date(typeof raw.savedAt === 'string' ? raw.savedAt : NaN);
  const favourite = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    name: cleanName(raw.name) || defaultName(recipe),
    savedAt: Number.isNaN(savedAt.getTime()) ? now.toISOString() : savedAt.toISOString(),
    recipe: {
      pedal: pedal.id,
      seed: recipe.seed,
      ...(recipe.edited === true && recipe.seed === null ? { edited: true } : {}),
      ...patchExtras(recipe),
      slots: recipe.slots.map((s) => {
        const effect = effectsById.get(s.effectId);
        const values = {};
        for (const param of effect.params) values[param.name] = s.values[param.name];
        return { effectId: effect.id, name: effect.name, category: effect.category, values, ...(s.off === true ? { off: true } : {}) };
      }),
    },
  };
  return { favourite, errors: [] };
}

// Keeps the valid favourites of a list and counts the rest.
export function checkFavourites(list, effectsById, options) {
  const favourites = [];
  let skipped = 0;
  for (const raw of list) {
    const { favourite } = checkFavourite(raw, effectsById, options);
    if (favourite) favourites.push(favourite);
    else skipped++;
  }
  return { favourites, skipped };
}

// Reads an imported file's text. Accepts the exported format or a bare array.
// Returns { favourites, skipped } or { error } if the file isn't usable at all.
export function parseFavouritesFile(text, effectsById, options) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'not JSON' };
  }
  let list;
  if (Array.isArray(data)) {
    list = data;
  } else if (isPlainObject(data) && data.format === FILE_FORMAT && Array.isArray(data.favourites)) {
    if (data.version !== FILE_VERSION) return { error: `unsupported version ${data.version}` };
    list = data.favourites;
  } else {
    return { error: 'not a favourites file' };
  }
  return checkFavourites(list, effectsById, options);
}

function sameRecipe(a, b) {
  return JSON.stringify(a.recipe) === JSON.stringify(b.recipe);
}

// Adds imported favourites after the existing ones. An exact copy of a recipe
// already in the list is skipped; a clashing id with a different recipe gets a new id.
// Returns { list, added, duplicates }.
export function mergeFavourites(existing, imported, { makeId = newId } = {}) {
  const list = [...existing];
  const ids = new Set(existing.map((f) => f.id));
  let added = 0;
  let duplicates = 0;
  for (const fav of imported) {
    if (list.some((f) => sameRecipe(f, fav))) {
      duplicates++;
      continue;
    }
    const id = ids.has(fav.id) ? makeId() : fav.id;
    ids.add(id);
    list.push({ ...fav, id });
    added++;
  }
  return { list, added, duplicates };
}
