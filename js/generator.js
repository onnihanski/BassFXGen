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
// options.size: number of effects (1–5); default is random between 3 and 5
//   (never fewer than the locked slots).
// options.locked: slots to keep as they are, effect and values ("pidä tämä efekti").
//   They are re-sorted with the new effects, so their slot number can change.
// options.includePedal: also pick PEDAL effects. Off by default, because they
//   need an expression pedal (ZOOM FP02M) to do anything.
// Returns { seed, slots: [{ effectId, name, category, values, locked }] }.
export function generateRandom(effects, seed, options = {}) {
  const locked = options.locked ?? [];
  checkLocked(locked);

  const rng = createRng(seed);
  const size = options.size ?? rng.int(Math.max(DEFAULT_MIN_SIZE, locked.length), MAX_EFFECTS);
  if (!Number.isInteger(size) || size < 1 || size > MAX_EFFECTS) {
    throw new RangeError(`size must be 1–${MAX_EFFECTS}, got ${size}`);
  }
  if (size < locked.length) {
    throw new RangeError(`size ${size} is smaller than the ${locked.length} locked slots`);
  }

  // Each entry is either a kept slot or a newly picked effect.
  const chosen = locked.map((slot) => ({
    category: slot.category,
    slot: { ...slot, values: { ...slot.values }, locked: true },
  }));
  const lockedIds = new Set(locked.map((slot) => slot.effectId));

  // Only effects whose category has a place in the order can be used,
  // and each effect at most once.
  const pool = rng.shuffle(
    effects.filter((e) =>
      categoryRank(e.category) !== -1 &&
      !lockedIds.has(e.id) &&
      (options.includePedal || e.category !== 'PEDAL'))
  );
  for (const effect of pool) {
    if (chosen.length === size) break;
    if (categoryFits(effect.category, chosen.map((c) => c.category))) {
      chosen.push({ category: effect.category, effect });
    }
  }

  const slots = sortByOrder(chosen).map((c) => c.slot ?? {
    effectId: c.effect.id,
    name: c.effect.name,
    category: c.effect.category,
    values: randomValues(c.effect, rng),
    locked: false,
  });
  return { seed, slots };
}

function checkLocked(locked) {
  if (locked.length > MAX_EFFECTS) {
    throw new RangeError(`too many locked slots: ${locked.length} > ${MAX_EFFECTS}`);
  }
  const used = [];
  for (const slot of locked) {
    if (!categoryFits(slot.category, used)) {
      throw new RangeError(`too many locked ${slot.category} effects`);
    }
    used.push(slot.category);
  }
  if (new Set(locked.map((s) => s.effectId)).size !== locked.length) {
    throw new RangeError('the same effect is locked twice');
  }
}

// Value as shown on the recipe card, e.g. 12 -> "12", -3 with 1 decimal -> "-3.0".
export function formatValue(param, value) {
  if (param.type === 'list') return String(value);
  return value.toFixed(param.decimals ?? 0);
}

// Plain-text recipe for the "Kopioi tekstinä" button.
export function recipeToText(recipe, effectsById) {
  // With locked slots the seed alone doesn't recreate the recipe, so say so.
  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  const lockNote = lockedCount ? `, ${lockedCount} lukittua` : '';
  const lines = [`B2 Four -resepti (siemen ${recipe.seed}${lockNote})`];
  recipe.slots.forEach((slot, i) => {
    const effect = effectsById.get(slot.effectId);
    const knobs = effect.params
      .map((p) => `${p.name} ${formatValue(p, slot.values[p.name])}`)
      .join(' · ');
    lines.push(`${i + 1}. ${slot.name} [${slot.category}]`, `   ${knobs}`);
  });
  return lines.join('\n');
}
