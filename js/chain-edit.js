// Editing the chain on the recipe card by hand (issue #38): swap the effect in a
// slot, add one, remove one, move one. Pure functions, no DOM.
// Every result must still pass validateChain() (rules.js): new effects go to
// their place in the default order, and a move is only offered where the
// order stays valid.

import { validateChain, sortByOrder, categoryRank } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';

function newSlot(effect, values) {
  return { effectId: effect.id, name: effect.name, category: effect.category, values: { ...values }, locked: false };
}

// The slots with the effect in `index` replaced (re-sorted into the order).
export function swapEffect(slots, index, effect, values, pedal = DEFAULT_PEDAL) {
  const next = slots.map((s, i) => (i === index ? newSlot(effect, values) : s));
  return sortByOrder(next, pedal);
}

// The slots with one more effect, at its place in the order.
export function addEffect(slots, effect, values, pedal = DEFAULT_PEDAL) {
  return sortByOrder([...slots, newSlot(effect, values)], pedal);
}

export function removeSlot(slots, index) {
  return slots.filter((_, i) => i !== index);
}

// The slots with slot `index` moved one place (delta -1 = towards the input).
export function moveSlot(slots, index, delta) {
  const to = index + delta;
  if (to < 0 || to >= slots.length) return slots;
  const next = [...slots];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

// True if moving slot `index` by delta keeps the chain valid.
export function canMove(slots, index, delta, effectsById, pedal = DEFAULT_PEDAL) {
  const to = index + delta;
  if (to < 0 || to >= slots.length) return false;
  return validateChain(moveSlot(slots, index, delta), effectsById, pedal).length === 0;
}

// Effects that can go into the chain, grouped by category in the pedal's order:
// [{ category, effects: [{ effect, ok }] }]. ok is false where the rules would
// be broken (e.g. a second amp). index: the slot being swapped, or null to add.
// options.includePedal / options.installedAddons: as for the generator.
export function effectChoices(effects, slots, index, effectsById, pedal = DEFAULT_PEDAL, options = {}) {
  const installed = new Set(options.installedAddons ?? []);
  const groups = new Map(pedal.categoryOrder.map((c) => [c, []]));
  for (const effect of effects) {
    if (categoryRank(effect.category, pedal) === -1) continue;
    if (effect.addon && !installed.has(effect.id)) continue;
    if (effect.category === 'PEDAL' && !options.includePedal) continue;
    // Values don't matter for the chain rules, only effect and category.
    const placeholder = Object.fromEntries(effect.params.map((p) => [p.name, p.type === 'list' ? p.values[0] : p.min]));
    const trial = index === null
      ? addEffect(slots, effect, placeholder, pedal)
      : swapEffect(slots, index, effect, placeholder, pedal);
    const errors = validateChain(trial, effectsById, pedal).filter((e) => !e.includes('invalid value'));
    groups.get(effect.category).push({ effect, ok: errors.length === 0 });
  }
  return [...groups].filter(([, list]) => list.length).map(([category, list]) => ({ category, effects: list }));
}
