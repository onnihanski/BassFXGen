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

// A rating also keeps the knob values (one object per slot, in slot order),
// so rolls can lean toward liked settings (#120). Ratings saved before that
// have no values; they still count for effect weights.
export function makeRating(recipe, value, now = new Date()) {
  if (value !== 1 && value !== -1) throw new RangeError(`rating must be 1 or -1, got ${value}`);
  return {
    seed: recipe.seed,
    effects: recipe.slots.map((s) => s.effectId),
    categories: recipe.slots.map((s) => s.category),
    values: recipe.slots.map((s) => ({ ...(s.values ?? {}) })),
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

// Knob values that don't fit (wrong length, not objects) are dropped; the rating stays.
function cleanRating(r) {
  const ok = Array.isArray(r.values) && r.values.length === r.effects.length &&
    r.values.every((v) => v !== null && typeof v === 'object' && !Array.isArray(v));
  if (ok || !('values' in r)) return r;
  const { values, ...rest } = r;
  return rest;
}

// --- Knob leanings (#120) ---

// Tuning (a first guess, adjust after use). A knob's lean grows with the number
// of ratings that set it: strength = n / (n + LEAN_SHRINK), so 3 ratings give half
// strength and 12 give 80 %. A liked setting can get up to LIKE_BOOST times more
// likely than an unrated one; a disliked one at most DISLIKE_CUT less likely,
// and no setting gets a weight under MIN_WEIGHT, so every value stays possible.
export const LEAN_SHRINK = 3;
const LIKE_BOOST = 8;
const DISLIKE_CUT = 0.8;
const MIN_WEIGHT = 0.1;
// Width of the bump around a liked range value, as a fraction of the range.
const BUMP_WIDTH = 0.12;
// How far Style mode moves a template value toward the liked centre at full strength.
export const STYLE_PULL = 0.5;

const strengthOf = (n) => n / (n + LEAN_SHRINK);

// What the ratings say about each knob: Map 'effectId|param' -> leaning.
// A leaning is { effectId, param, type, min, max, liked: [...], disliked: [...] }
// where range knobs keep positions 0..1 in their range and list knobs keep values.
// Ratings without knob values, unknown effects and values that don't fit are skipped.
export function knobLeanings(list, effects) {
  const byId = new Map(effects.map((e) => [e.id, e]));
  const out = new Map();
  for (const r of list) {
    if (!Array.isArray(r.values)) continue;
    r.effects.forEach((id, i) => {
      const effect = byId.get(id);
      const values = r.values[i];
      if (!effect || !values) return;
      for (const param of effect.params) {
        const v = values[param.name];
        let point;
        if (param.type === 'list') {
          if (!param.values.includes(v)) continue;
          point = v;
        } else {
          if (typeof v !== 'number' || !Number.isFinite(v) || param.max === param.min) continue;
          point = Math.min(1, Math.max(0, (v - param.min) / (param.max - param.min)));
        }
        const key = `${id}|${param.name}`;
        const entry = out.get(key) ?? {
          effectId: id, param: param.name, type: param.type,
          min: param.min, max: param.max, liked: [], disliked: [],
        };
        (r.value === 1 ? entry.liked : entry.disliked).push(point);
        out.set(key, entry);
      }
    });
  }
  return out;
}

// How close a value is to the points (1 = on one of them, 0 = far from all), averaged.
function closeness(leaning, points, value) {
  if (points.length === 0) return 0;
  if (leaning.type === 'list') return points.filter((p) => p === value).length / points.length;
  const x = (value - leaning.min) / (leaning.max - leaning.min);
  let sum = 0;
  for (const p of points) sum += Math.exp(-0.5 * ((x - p) / BUMP_WIDTH) ** 2);
  return sum / points.length;
}

// Weight function for one knob's possible values, or null when the ratings
// say nothing about it. leanings: from knobLeanings.
export function knobWeight(leanings, effectId, paramName) {
  const leaning = leanings?.get(`${effectId}|${paramName}`);
  if (!leaning) return null;
  const like = strengthOf(leaning.liked.length);
  const dislike = strengthOf(leaning.disliked.length);
  return (value) => Math.max(MIN_WEIGHT,
    (1 + LIKE_BOOST * like * closeness(leaning, leaning.liked, value)) *
    (1 - DISLIKE_CUT * dislike * closeness(leaning, leaning.disliked, value)));
}

// For Style mode: the liked centre of a range knob (in knob units) and how
// strongly to pull toward it, or null. Dislikes don't move templates.
export function likedCentre(leanings, effectId, paramName) {
  const leaning = leanings?.get(`${effectId}|${paramName}`);
  if (!leaning || leaning.type === 'list' || leaning.liked.length === 0) return null;
  const mean = leaning.liked.reduce((a, b) => a + b, 0) / leaning.liked.length;
  return { value: leaning.min + mean * (leaning.max - leaning.min), strength: strengthOf(leaning.liked.length) };
}

// The strongest leanings, for the "What your ratings changed" list:
// [{ effectId, param, liked, disliked, strength, centre }], strongest first.
// centre is the liked value (range knobs: mean, list knobs: most liked), or null.
export function topLeanings(leanings, limit = 5) {
  const rows = [];
  for (const l of leanings.values()) {
    let centre = null;
    if (l.liked.length && l.type === 'list') {
      const counts = new Map();
      for (const v of l.liked) counts.set(v, (counts.get(v) ?? 0) + 1);
      centre = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    } else if (l.liked.length) {
      centre = l.min + (l.liked.reduce((a, b) => a + b, 0) / l.liked.length) * (l.max - l.min);
    }
    rows.push({
      effectId: l.effectId, param: l.param, liked: l.liked.length, disliked: l.disliked.length,
      strength: strengthOf(l.liked.length + l.disliked.length), centre,
    });
  }
  return rows
    .sort((a, b) => b.strength - a.strength || a.effectId.localeCompare(b.effectId) || a.param.localeCompare(b.param))
    .slice(0, limit);
}

// New list with one knob's values forgotten in every rating (the ratings stay,
// so the effect weights don't change). Returns the same list if nothing changes.
export function forgetKnob(list, effectId, paramName) {
  let changed = false;
  const out = list.map((r) => {
    if (!Array.isArray(r.values)) return r;
    const values = r.values.map((v, i) => {
      if (r.effects[i] !== effectId || !(paramName in v)) return v;
      changed = true;
      const { [paramName]: _, ...rest } = v;
      return rest;
    });
    return values.some((v, i) => v !== r.values[i]) ? { ...r, values } : r;
  });
  return changed ? out : list;
}

// Returns { ratings, ok }. ok is false if storage threw or held broken JSON.
// Invalid entries are dropped quietly.
export function loadRatings(storage, pedalId) {
  try {
    const raw = storage.getItem(ratingsKey(pedalId));
    if (raw === null) return { ratings: [], ok: true };
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return { ratings: [], ok: false };
    return { ratings: data.filter(isRating).map(cleanRating).slice(-MAX_RATINGS), ok: true };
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
