// Favourite recipes. Pure list functions plus small localStorage helpers.
// No DOM, so everything here can be tested with node --test.

export const STORAGE_KEY = 'bassfxgen.favourites';
export const MAX_NAME_LENGTH = 60;

// A favourite: { id, name, savedAt (ISO time), recipe: { seed, slots } }.
// Slots keep effectId, name, category and values; the lock state is not saved,
// because it only matters while re-rolling.
export function makeFavourite(recipe, name, { id = newId(), now = new Date() } = {}) {
  return {
    id,
    name: cleanName(name) || defaultName(recipe),
    savedAt: now.toISOString(),
    recipe: {
      seed: recipe.seed,
      slots: recipe.slots.map((s) => ({
        effectId: s.effectId,
        name: s.name,
        category: s.category,
        values: { ...s.values },
      })),
    },
  };
}

export function defaultName(recipe) {
  return `Resepti ${recipe.seed}`;
}

export function cleanName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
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
    seed: favourite.recipe.seed,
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
export function loadFavourites(storage) {
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (text === null) return { favourites: [], ok: true };
    const data = JSON.parse(text);
    if (!Array.isArray(data)) return { favourites: [], ok: false };
    return { favourites: data, ok: true };
  } catch {
    return { favourites: [], ok: false };
  }
}

// Returns true if the list was saved.
export function saveFavourites(storage, list) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
