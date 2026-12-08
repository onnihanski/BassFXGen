// Editing the chain on the recipe card by hand (issue #38): swap the effect in a
// slot, add one, remove one, move one, swap two. Pure functions, no DOM.
// The pedal lets effects be reordered as desired (manual p. 39), so a chain
// edited by hand may leave the default order. Every result must still pass
// validateChain(..., { checkOrder: false }): counts and limits per category.
// A new effect goes where the default order puts it among the effects
// already there; nothing else moves.

import { validateChain, categoryRank } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';

function newSlot(effect, values) {
  return { effectId: effect.id, name: effect.name, category: effect.category, values: { ...values }, locked: false };
}

const ANY_ORDER = { checkOrder: false };

// The slots with the effect in `index` replaced; it stays in that slot.
export function swapEffect(slots, index, effect, values) {
  return slots.map((s, i) => (i === index ? newSlot(effect, values) : s));
}

// Where a new effect of this category goes: before the first effect that comes
// later in the default order, else at the end.
export function insertIndex(slots, category, pedal = DEFAULT_PEDAL) {
  const rank = categoryRank(category, pedal);
  const at = slots.findIndex((s) => categoryRank(s.category, pedal) > rank);
  return at === -1 ? slots.length : at;
}

// The slots with one more effect, at its place in the default order.
export function addEffect(slots, effect, values, pedal = DEFAULT_PEDAL) {
  const next = [...slots];
  next.splice(insertIndex(slots, effect.category, pedal), 0, newSlot(effect, values));
  return next;
}

// The slots with slots `from` and `to` changing places (drag one pedal onto another).
export function swapSlots(slots, from, to) {
  if (from === to || !slots[from] || !slots[to]) return slots;
  const next = [...slots];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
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

// True if slot `index` can move by delta: any order is allowed, so only the ends stop it.
export function canMove(slots, index, delta) {
  const to = index + delta;
  return to >= 0 && to < slots.length;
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
      : swapEffect(slots, index, effect, placeholder);
    const errors = validateChain(trial, effectsById, pedal, ANY_ORDER).filter((e) => !e.includes('invalid value'));
    groups.get(effect.category).push({ effect, ok: errors.length === 0 });
  }
  return [...groups].filter(([, list]) => list.length).map(([category, list]) => ({ category, effects: list }));
}
