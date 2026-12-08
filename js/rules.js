// Chain rules for the supported Zoom pedals. Pure functions, no DOM.

import { DEFAULT_PEDAL } from './pedals.js';
import { isOnGrid } from './param-grid.js';

// The functions take a pedal profile (js/pedals.js); without one they use the B2 Four.
export const MAX_EFFECTS = DEFAULT_PEDAL.maxEffects;
export const MAX_PER_CATEGORY = DEFAULT_PEDAL.maxPerCategory;
export const CATEGORY_ORDER = DEFAULT_PEDAL.categoryOrder;

export function categoryRank(category, pedal = DEFAULT_PEDAL) {
  return pedal.categoryOrder.indexOf(category);
}

// True if one more effect of this category fits next to the given categories.
export function categoryFits(category, usedCategories, pedal = DEFAULT_PEDAL) {
  if (usedCategories.length >= pedal.maxEffects) return false;
  if (category !== 'PEDAL' &&
      usedCategories.filter((c) => c !== 'PEDAL').length >= pedal.maxOtherEffects) return false;
  const limit = pedal.maxPerCategory[category];
  if (limit === undefined) return true;
  return usedCategories.filter((c) => c === category).length < limit;
}

// Stable sort of effects (anything with a `category`) into the default order.
export function sortByOrder(items, pedal = DEFAULT_PEDAL) {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => categoryRank(a.item.category, pedal) - categoryRank(b.item.category, pedal) || a.i - b.i)
    .map(({ item }) => item);
}

// values: the effect's other settings, for knobs whose steps depend on one
// (delay TIME on MODE); without them any mode's steps are accepted.
export function isValidValue(param, value, values = null) {
  if (param.type === 'list') return param.values.includes(value);
  return isOnGrid(param, value, values);
}

// Checks a recipe's slots against the rules. Returns a list of problems; empty = valid.
// Each slot: { effectId, values: { PARAM_NAME: value } }.
// options.checkOrder (default true): also require the default category order.
// Generated recipes keep it; on the pedal itself effects "can be reordered as
// desired" (B2 FOUR manual p. 39, G2 FOUR p. 38), so a chain edited by hand,
// a favourite or a patch read from the pedal is checked with checkOrder: false.
export function validateChain(slots, effectsById, pedal = DEFAULT_PEDAL, { checkOrder = true } = {}) {
  const errors = [];
  if (slots.length > pedal.maxEffects) {
    errors.push(`too many effects: ${slots.length} > ${pedal.maxEffects}`);
  }
  const others = slots.filter((s) => effectsById.get(s.effectId)?.category !== 'PEDAL').length;
  if (others > pedal.maxOtherEffects && pedal.maxOtherEffects < pedal.maxEffects) {
    errors.push(`too many effects besides the pedal effect: ${others} > ${pedal.maxOtherEffects}`);
  }

  const used = [];
  let prevRank = -1;
  slots.forEach((slot, i) => {
    const effect = effectsById.get(slot.effectId);
    if (!effect) {
      errors.push(`slot ${i + 1}: unknown effect ${slot.effectId}`);
      return;
    }
    const limit = pedal.maxPerCategory[effect.category];
    if (limit !== undefined && used.filter((c) => c === effect.category).length >= limit) {
      errors.push(`slot ${i + 1}: too many ${effect.category} effects`);
    }
    used.push(effect.category);

    const rank = categoryRank(effect.category, pedal);
    if (rank === -1) {
      errors.push(`slot ${i + 1}: category ${effect.category} has no place in the order`);
    } else if (checkOrder && rank < prevRank) {
      errors.push(`slot ${i + 1}: ${effect.category} is out of order`);
    }
    prevRank = Math.max(prevRank, rank);

    for (const param of effect.params) {
      if (!isValidValue(param, slot.values[param.name], slot.values)) {
        errors.push(`slot ${i + 1}: ${effect.name} ${param.name} has invalid value ${slot.values[param.name]}`);
      }
    }
  });
  return errors;
}
