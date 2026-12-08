// Recipe generation. Pure functions, no DOM, so they can be tested with node --test.

import { createRng } from './random.js';
import { MAX_EFFECTS, categoryFits, categoryRank, sortByOrder } from './rules.js';

const DEFAULT_MIN_SIZE = 3;

// A random valid value for one parameter.
export function randomValue(param, rng) {
  if (param.type === 'list') return rng.pick(param.values);
  const factor = 10 ** (param.decimals ?? 0);
  const steps = Math.round((param.max - param.min) * factor);
  return Math.round((param.min * factor + rng.int(0, steps))) / factor;
}

export function randomValues(effect, rng) {
  const values = {};
  for (const param of effect.params) values[param.name] = randomValue(param, rng);
  return values;
}

// Mode B: a fully random chain that follows the rules.
// options.size: number of effects (1–5); default is random between 3 and 5.
// Returns { seed, slots: [{ effectId, name, category, values }] }.
export function generateRandom(effects, seed, options = {}) {
  const rng = createRng(seed);
  const size = options.size ?? rng.int(DEFAULT_MIN_SIZE, MAX_EFFECTS);
  if (!Number.isInteger(size) || size < 1 || size > MAX_EFFECTS) {
    throw new RangeError(`size must be 1–${MAX_EFFECTS}, got ${size}`);
  }

  // Only effects whose category has a place in the order can be used.
  const pool = rng.shuffle(effects.filter((e) => categoryRank(e.category) !== -1));
  const chosen = [];
  for (const effect of pool) {
    if (chosen.length === size) break;
    if (categoryFits(effect.category, chosen.map((e) => e.category))) chosen.push(effect);
  }

  const slots = sortByOrder(chosen).map((effect) => ({
    effectId: effect.id,
    name: effect.name,
    category: effect.category,
    values: randomValues(effect, rng),
  }));
  return { seed, slots };
}

// Value as shown on the recipe card, e.g. 12 -> "12", -3 with 1 decimal -> "-3.0".
export function formatValue(param, value) {
  if (param.type === 'list') return String(value);
  return value.toFixed(param.decimals ?? 0);
}

// Plain-text recipe for the "Kopioi tekstinä" button.
export function recipeToText(recipe, effectsById) {
  const lines = [`B2 Four -resepti (siemen ${recipe.seed})`];
  recipe.slots.forEach((slot, i) => {
    const effect = effectsById.get(slot.effectId);
    const knobs = effect.params
      .map((p) => `${p.name} ${formatValue(p, slot.values[p.name])}`)
      .join(' · ');
    lines.push(`${i + 1}. ${slot.name} [${slot.category}]`, `   ${knobs}`);
  });
  return lines.join('\n');
}
