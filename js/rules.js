// Chain rules for the Zoom B2 FOUR. Pure functions, no DOM.

export const MAX_EFFECTS = 5;

// Operation Manual p. 35: one effect per patch from the amp and pedal categories.
export const MAX_PER_CATEGORY = {
  'BASS AMP': 1,
  PEDAL: 1,
};

// Default signal order (CLAUDE.md). Pitch and synth effects come early because
// they track notes best on a clean signal; wah-type PEDAL and SFX come before DRIVE.
export const CATEGORY_ORDER = [
  'DYNAMICS',
  'PITCH SHIFT',
  'SYNTH',
  'FILTER',
  'PEDAL',
  'SFX',
  'DRIVE',
  'PREAMP',
  'BASS AMP',
  'MODULATION',
  'DELAY',
  'REVERB',
];

export function categoryRank(category) {
  return CATEGORY_ORDER.indexOf(category);
}

// True if one more effect of this category fits next to the given categories.
export function categoryFits(category, usedCategories) {
  const limit = MAX_PER_CATEGORY[category];
  if (limit === undefined) return true;
  return usedCategories.filter((c) => c === category).length < limit;
}

// Stable sort of effects (anything with a `category`) into the default order.
export function sortByOrder(items) {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => categoryRank(a.item.category) - categoryRank(b.item.category) || a.i - b.i)
    .map(({ item }) => item);
}

export function isValidValue(param, value) {
  if (param.type === 'list') return param.values.includes(value);
  if (typeof value !== 'number' || value < param.min || value > param.max) return false;
  const factor = 10 ** (param.decimals ?? 0);
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-9;
}

// Checks a recipe's slots against the rules. Returns a list of problems; empty = valid.
// Each slot: { effectId, values: { PARAM_NAME: value } }.
export function validateChain(slots, effectsById) {
  const errors = [];
  if (slots.length > MAX_EFFECTS) {
    errors.push(`too many effects: ${slots.length} > ${MAX_EFFECTS}`);
  }

  const used = [];
  let prevRank = -1;
  slots.forEach((slot, i) => {
    const effect = effectsById.get(slot.effectId);
    if (!effect) {
      errors.push(`slot ${i + 1}: unknown effect ${slot.effectId}`);
      return;
    }
    if (!categoryFits(effect.category, used)) {
      errors.push(`slot ${i + 1}: too many ${effect.category} effects`);
    }
    used.push(effect.category);

    const rank = categoryRank(effect.category);
    if (rank === -1) {
      errors.push(`slot ${i + 1}: category ${effect.category} has no place in the order`);
    } else if (rank < prevRank) {
      errors.push(`slot ${i + 1}: ${effect.category} is out of order`);
    }
    prevRank = Math.max(prevRank, rank);

    for (const param of effect.params) {
      if (!isValidValue(param, slot.values[param.name])) {
        errors.push(`slot ${i + 1}: ${effect.name} ${param.name} has invalid value ${slot.values[param.name]}`);
      }
    }
  });
  return errors;
}
