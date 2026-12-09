// A/B compare in Listen (#113): keep one recipe as A, then hear it against the
// recipe on the card (B) on the same loop, at matched loudness, optionally
// blind. Pure, no DOM or Web Audio: js/preview-ui.js plays it.

// Louder usually sounds "better", so both sides are brought to the same
// loudness. Each side moves half the difference (in dB), at most MAX_DB.
export const MAX_DB = 9;

// Root mean square of samples (one channel or several, as arrays).
export function rms(channels) {
  let sum = 0;
  let n = 0;
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    n += data.length;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

const toDb = (x) => 20 * Math.log10(x);
const fromDb = (db) => 10 ** (db / 20);

// Gains for A and B so both play at the loudness between them. Silent or
// unmeasured sides get 1.
export function matchGains(rmsA, rmsB) {
  if (!(rmsA > 1e-6) || !(rmsB > 1e-6)) return { a: 1, b: 1 };
  const half = (toDb(rmsB) - toDb(rmsA)) / 2;
  const db = Math.max(-MAX_DB, Math.min(MAX_DB, half));
  return { a: fromDb(db), b: fromDb(-db) };
}

// Short name for a recipe on the A/B button and in the reveal.
export function recipeLabel(recipe) {
  if (!recipe) return '';
  const parts = [recipe.patchName, recipe.style?.label, Number.isInteger(recipe.seed) ? `seed ${recipe.seed}` : ''].filter(Boolean);
  if (parts.length) return parts.join(', ');
  return recipe.slots.map((s) => s.name).join(' + ') || 'empty chain';
}

// What decides the sound of a recipe, to know when a loudness measurement is stale.
export function soundKey(recipe) {
  if (!recipe) return '';
  return JSON.stringify([recipe.level ?? null, recipe.slots.map((s) => [s.effectId, !!s.off, s.values])]);
}

// Blind mode: which hidden name (1 or 2) is A. `coin` in [0, 1).
export function blindOrder(coin) {
  return coin < 0.5 ? { 1: 'A', 2: 'B' } : { 1: 'B', 2: 'A' };
}
