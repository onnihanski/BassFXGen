// "Sounds like": hand-set recipes that get close to well-known pedals and amps
// with the pedal's own effects (data/sounds-like.json). Pure functions, no DOM.
//
// A preset opens as an ordinary recipe (share link, favourites, Live all work).
// It is set by hand, so the gain cap of generated recipes doesn't apply here;
// Describe mode, which generates, still caps it (js/describe.js).

import { validateChain } from './rules.js';
import { linkValues } from './param-grid.js';
import { PATCH_NAME_LENGTH, NOTES_LENGTH } from './favourites.js';
import { PEDALS } from './pedals.js';
import { borrowPresets } from './pedal-data.js';

// How close a preset gets, as shown in the app.
export const MATCH_LABELS = {
  model: 'Zoom model',
  close: 'Close',
  rough: 'Rough idea',
};

export const MATCH_HINTS = {
  model: "Zoom says this effect models the original; the settings are ours.",
  close: 'Built from effects with the same kind of circuit or the same controls.',
  rough: 'A starting point that shares the character, not a copy.',
};

// The presets for a pedal (pedal profile or id). [] when there are none.
// A pedal without presets of its own that borrows from another pedal (profile
// field borrowsFrom, e.g. the MS-60B+ from the B2 FOUR) gets that pedal's
// presets that fit its effects; that needs effectsById, the pedal's effects.
export function presetsFor(data, pedal, effectsById = null) {
  const id = typeof pedal === 'string' ? pedal : pedal?.id;
  const own = data?.pedals?.[id];
  if (own) return own;
  const from = PEDALS[id]?.borrowsFrom;
  if (!from || !effectsById || !data?.pedals?.[from]) return [];
  return borrowPresets(data.pedals[from], effectsById);
}

// The presets in data.groups order: [{ group, presets }], empty groups left out.
// Presets whose group isn't listed come last, under their own group name.
export function groupPresets(presets, groups = []) {
  const order = [...groups, ...new Set(presets.map((p) => p.group).filter((g) => !groups.includes(g)))];
  return order
    .map((group) => ({ group, presets: presets.filter((p) => p.group === group) }))
    .filter((g) => g.presets.length);
}

// "Inspired by X. <note>": the recipe's patch notes, so the share link,
// favourites and the saved image say what the preset is.
export function presetNotes(preset) {
  return `Inspired by ${preset.inspiredBy}. ${preset.note}`.trim();
}

// The preset as a recipe for the recipe card.
export function presetToRecipe(preset, effectsById, pedal) {
  const slots = preset.slots.map((s) => {
    const effect = effectsById.get(s.effect);
    if (!effect) throw new RangeError(`preset ${preset.id}: unknown effect ${s.effect}`);
    return {
      effectId: effect.id,
      name: effect.name,
      category: effect.category,
      values: linkValues(effect, { ...s.values }),
      locked: false,
    };
  });
  return {
    pedal: pedal.id,
    seed: null,
    preset: preset.id,
    style: { label: `Sounds like ${preset.name}` },
    patchName: preset.patchName,
    notes: presetNotes(preset),
    slots,
  };
}

// Problems with a preset, for the tests (and anyone editing the data). [] = fine.
export function checkPreset(preset, effectsById, pedal) {
  const errors = [];
  const where = `${pedal.id} preset ${preset.id}`;
  for (const key of ['id', 'name', 'inspiredBy', 'group', 'note', 'patchName']) {
    if (typeof preset[key] !== 'string' || !preset[key].trim()) errors.push(`${where}: missing ${key}`);
  }
  if (!MATCH_LABELS[preset.match]) errors.push(`${where}: match must be one of ${Object.keys(MATCH_LABELS).join(', ')}`);
  if (typeof preset.patchName === 'string' && preset.patchName.length > PATCH_NAME_LENGTH) {
    errors.push(`${where}: patchName is longer than ${PATCH_NAME_LENGTH} characters`);
  }
  if (typeof preset.note === 'string' && presetNotes(preset).length > NOTES_LENGTH) {
    errors.push(`${where}: inspiredBy + note are longer than ${NOTES_LENGTH} characters`);
  }
  if (!Array.isArray(preset.aliases) || !preset.aliases.length) errors.push(`${where}: no aliases`);
  for (const alias of preset.aliases ?? []) {
    if (alias !== alias.toLowerCase().trim()) errors.push(`${where}: alias "${alias}" must be lowercase`);
  }
  if (!Array.isArray(preset.slots) || !preset.slots.length) return [...errors, `${where}: no slots`];

  const slots = [];
  for (const [i, s] of preset.slots.entries()) {
    const effect = effectsById.get(s.effect);
    if (!effect) {
      errors.push(`${where}: unknown effect ${s.effect}`);
      continue;
    }
    if (effect.addon) errors.push(`${where}: ${s.effect} is an add-on; presets use built-in effects`);
    if (effect.category === 'PEDAL') errors.push(`${where}: ${s.effect} needs an expression pedal`);
    const names = effect.params.map((p) => p.name);
    for (const name of names) {
      if (s.values?.[name] === undefined) errors.push(`${where}: slot ${i + 1} ${effect.name} has no ${name}`);
    }
    for (const name of Object.keys(s.values ?? {})) {
      if (!names.includes(name)) errors.push(`${where}: slot ${i + 1} ${effect.name} has no knob ${name}`);
    }
    slots.push({ effectId: effect.id, values: s.values ?? {} });
  }
  for (const e of validateChain(slots, effectsById, pedal)) errors.push(`${where}: ${e}`);
  return errors;
}
