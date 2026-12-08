// Pedal library: every effect of the selected pedal, to build a tone by hand.
// Pure functions, no DOM. Whether an effect can be added uses the same rules as
// Edit chain (chain-edit.js), and each refusal gets a short reason for the UI.

import { addEffect } from './chain-edit.js';
import { snapToGrid, linkValues } from './param-grid.js';
import { validateChain, categoryRank } from './rules.js';

// Starting knob values for a pedal picked from the library: the middle of each
// range (rounded to the parameter's step), the first choice of each list.
// Predictable, so the user turns from a neutral point.
export function startValues(effect) {
  const values = {};
  for (const param of effect.params) {
    if (param.type === 'list') {
      values[param.name] = param.values[0];
    } else {
      values[param.name] = snapToGrid(param, (param.min + param.max) / 2);
    }
  }
  return linkValues(effect, values);
}

// Why an effect can't be added to the chain, or null if it can.
// options.includePedal / options.installedAddons: as for the generator.
export function addBlocker(effect, slots, effectsById, pedal, options = {}) {
  if (categoryRank(effect.category, pedal) === -1) return 'Not used on this pedal';
  if (effect.addon && !(options.installedAddons ?? []).includes(effect.id)) {
    return 'Add-on not installed (tick it in Settings)';
  }
  if (effect.category === 'PEDAL' && !options.includePedal) {
    return 'Needs an expression pedal (see Settings)';
  }
  const isPedal = effect.category === 'PEDAL';
  const others = slots.filter((s) => effectsById.get(s.effectId)?.category !== 'PEDAL').length;
  if (slots.length >= pedal.maxEffects || (!isPedal && others >= pedal.maxOtherEffects)) {
    return 'The chain is full';
  }
  const limit = pedal.maxPerCategory[effect.category];
  if (limit !== undefined &&
      slots.filter((s) => effectsById.get(s.effectId)?.category === effect.category).length >= limit) {
    return limit === 1 ? `Only one ${effect.category} effect per patch` : `At most ${limit} ${effect.category} effects`;
  }
  // Anything else the rules refuse (kept as a safety net).
  const trial = addEffect(slots, effect, startValues(effect), pedal);
  const errors = validateChain(trial, effectsById, pedal, { checkOrder: false }).filter((e) => !e.includes('invalid value'));
  return errors.length ? errors[0] : null;
}

// The library for the UI: [{ category, effects: [{ effect, blocker }] }] in the
// pedal's chain order, filtered by category ('' = all) and a search text that
// matches the name or category, case-insensitive. hideBlocked leaves out the
// effects that can't be added, except those already in the chain.
export function libraryGroups(effects, slots, effectsById, pedal, { category = '', search = '', hideBlocked = false, ...options } = {}) {
  const query = search.trim().toLowerCase();
  const groups = new Map(pedal.categoryOrder.map((c) => [c, []]));
  for (const effect of effects) {
    if (!groups.has(effect.category)) continue;
    if (category && effect.category !== category) continue;
    if (query && !`${effect.name} ${effect.category}`.toLowerCase().includes(query)) continue;
    const blocker = addBlocker(effect, slots, effectsById, pedal, options);
    if (hideBlocked && blocker && !slots.some((s) => s.effectId === effect.id)) continue;
    groups.get(effect.category).push({ effect, blocker });
  }
  return [...groups].filter(([, list]) => list.length).map(([cat, list]) => ({ category: cat, effects: list }));
}

// Number of effects in each category, for the filter chips: [{ category, count }].
export function categoryCounts(effects, pedal) {
  return pedal.categoryOrder
    .map((category) => ({ category, count: effects.filter((e) => e.category === category).length }))
    .filter((c) => c.count);
}
