// Recipe ratings (Like / Dislike) and the effect weights they give.
// Pure functions, no DOM. The storage functions take a Storage-like object
// (localStorage in the browser) so they can be tested.

export const RATINGS_KEY = 'b2four.ratings';

// Each pedal has its own ratings (effect ids can repeat between pedals).
// The B2 Four keeps the original key.
export function ratingsKey(pedalId = 'b2four') {
  return `${pedalId}.ratings`;
}
export const MAX_RATINGS = 500;

// Tuning (a first guess, adjust after use): one Like counts fully for each
// effect in the recipe and half for its category. weight = 2 ^ (score / 2),
// clamped so weights stay between 0.25 and 4. A disliked effect gets rarer
// but never impossible.
const CATEGORY_SHARE = 0.5;
const SCORE_SCALE = 0.5;
const MAX_EXPONENT = 2;

// Identifies a recipe: rating the same recipe again replaces the old rating.
function recipeKey(r) {
  return `${r.seed}|${r.effects.join(',')}`;
}

export function makeRating(recipe, value, now = new Date()) {
  if (value !== 1 && value !== -1) throw new RangeError(`rating must be 1 or -1, got ${value}`);
  return {
    seed: recipe.seed,
    effects: recipe.slots.map((s) => s.effectId),
    categories: recipe.slots.map((s) => s.category),
    value,
    at: now.toISOString(),
  };
}

// The rating (1, -1) this recipe already has, or 0.
export function ratingOf(list, recipe) {
  const key = recipeKey(makeRating(recipe, 1));
  return list.find((r) => recipeKey(r) === key)?.value ?? 0;
}

// New list with the rating added (newest last). value 0 removes the recipe's rating.
export function rateRecipe(list, recipe, value, now = new Date()) {
  const key = recipeKey(makeRating(recipe, 1));
  const rest = list.filter((r) => recipeKey(r) !== key);
  if (value === 0) return rest;
  return [...rest, makeRating(recipe, value, now)].slice(-MAX_RATINGS);
}

// Map effectId -> weight for every effect. Effects nobody rated get 1,
// unless their category was rated.
export function effectWeights(list, effects) {
  const effectScore = new Map();
  const categoryScore = new Map();
  const add = (map, key, v) => map.set(key, (map.get(key) ?? 0) + v);
  for (const r of list) {
    for (const id of r.effects) add(effectScore, id, r.value);
    for (const c of new Set(r.categories)) add(categoryScore, c, r.value);
  }
  const weights = new Map();
  for (const e of effects) {
    const score = (effectScore.get(e.id) ?? 0) + CATEGORY_SHARE * (categoryScore.get(e.category) ?? 0);
    const exponent = Math.max(-MAX_EXPONENT, Math.min(MAX_EXPONENT, score * SCORE_SCALE));
    weights.set(e.id, 2 ** exponent);
  }
  return weights;
}

function isRating(r) {
  return r !== null && typeof r === 'object' &&
    Number.isInteger(r.seed) && (r.value === 1 || r.value === -1) &&
    Array.isArray(r.effects) && r.effects.every((id) => typeof id === 'string') &&
    Array.isArray(r.categories) && r.categories.every((c) => typeof c === 'string');
}

// Returns { ratings, ok }. ok is false if storage threw or held broken JSON.
// Invalid entries are dropped quietly.
export function loadRatings(storage, pedalId) {
  try {
    const raw = storage.getItem(ratingsKey(pedalId));
    if (raw === null) return { ratings: [], ok: true };
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return { ratings: [], ok: false };
    return { ratings: data.filter(isRating).slice(-MAX_RATINGS), ok: true };
  } catch {
    return { ratings: [], ok: false };
  }
}

// Returns true if saved.
export function saveRatings(storage, list, pedalId) {
  try {
    storage.setItem(ratingsKey(pedalId), JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
