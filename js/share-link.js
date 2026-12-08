// Share links (#56): the recipe in the page address, so a link opens the same
// patch and a reload keeps it. Pure functions, no DOM.
//
// Format, version 1 (the part after '#'):
//   v1/<pedal id>[/n=<patch name>][/l=<level>][/s=<seed>]/<slot>/<slot>...
// A slot is  <effect id>:<value>,<value>,...  with one value per knob, in the
// order of effects.json. A range knob is its number, a list knob the position
// of its value in the list (0 = first). A '~' before the effect id means the
// effect is off. The patch name is URI-encoded.
// Example: #v1/b2four/n=Funk/l=80/dynamic-compressor:6,40,1/~bass-auto-wah:3,2,10
//
// A later format gets a new version number; old links keep their own reader.

import { checkFavourite } from './favourites.js';

export const LINK_VERSION = 'v1';
const OFF = '~';

// The link text for a recipe (without the '#').
// The seed is kept only for a recipe as rolled: it can't recreate an edited one.
export function encodeRecipe(recipe, effectsById, pedal) {
  const parts = [LINK_VERSION, pedal.id];
  if (typeof recipe.patchName === 'string' && recipe.patchName.trim()) {
    parts.push(`n=${encodeURIComponent(recipe.patchName)}`);
  }
  if (Number.isInteger(recipe.level)) parts.push(`l=${recipe.level}`);
  if (!recipe.edited && Number.isInteger(recipe.seed)) parts.push(`s=${recipe.seed}`);
  for (const slot of recipe.slots) {
    const effect = effectsById.get(slot.effectId);
    const values = effect.params.map((param) => (param.type === 'list'
      ? param.values.indexOf(slot.values[param.name])
      : slot.values[param.name]));
    parts.push(`${slot.off ? OFF : ''}${effect.id}:${values.join(',')}`);
  }
  return parts.join('/');
}

// The pedal id a link is for, without checking the rest. null if the address
// holds no recipe link at all (e.g. an empty hash), so the page starts as usual.
export function linkPedalId(hash) {
  const parts = stripHash(hash).split('/');
  if (parts.length < 2 || !/^v\d+$/.test(parts[0])) return null;
  return parts[1];
}

// Reads a link made by encodeRecipe and checks it against the effect data and
// the chain rules (any order, as on the pedal). Returns { recipe } or { error }
// with a sentence for the user.
export function decodeRecipe(hash, effectsById, pedal) {
  const parts = stripHash(hash).split('/');
  if (parts[0] !== LINK_VERSION) {
    return { error: `it was made by another version of this app (${parts[0]})` };
  }
  if (parts[1] !== pedal.id) return { error: `it is for another pedal (${parts[1]})` };

  const recipe = { pedal: pedal.id, seed: null, slots: [] };
  for (const part of parts.slice(2)) {
    if (part === '') continue; // e.g. a trailing '/'
    const field = /^([nls])=(.*)$/.exec(part);
    if (field) {
      const [, key, text] = field;
      if (key === 'n') {
        try {
          recipe.patchName = decodeURIComponent(text);
        } catch {
          return { error: 'the patch name is garbled' };
        }
      } else if (!/^\d+$/.test(text)) {
        return { error: `the ${key === 'l' ? 'level' : 'seed'} "${text}" is not a whole number` };
      } else if (key === 'l') {
        recipe.level = Number(text);
      } else {
        recipe.seed = Number(text);
      }
      continue;
    }
    const slot = readSlot(part, recipe.slots.length + 1, effectsById);
    if (slot.error) return slot;
    recipe.slots.push(slot);
  }
  if (recipe.level !== undefined && recipe.level > 100) {
    return { error: `the level ${recipe.level} is not between 0 and 100` };
  }
  if (recipe.seed === null) recipe.edited = true;

  // The same checks as an imported favourite: effects, knob values, chain limits.
  const { favourite, errors } = checkFavourite({ recipe }, effectsById, { pedal });
  if (!favourite) return { error: errors[0] };
  const checked = favourite.recipe;
  return { recipe: { ...checked, slots: checked.slots.map((s) => ({ ...s, locked: false })) } };
}

function readSlot(part, number, effectsById) {
  const match = /^(~?)([a-z0-9-]+):(.*)$/.exec(part);
  if (!match) return { error: `slot ${number} is garbled ("${part}")` };
  const [, off, id, valueText] = match;
  const effect = effectsById.get(id);
  if (!effect) return { error: `slot ${number}: unknown effect ${id}` };
  const texts = valueText === '' ? [] : valueText.split(',');
  if (texts.length !== effect.params.length) {
    return { error: `slot ${number}: ${effect.name} has ${effect.params.length} knobs, the link gives ${texts.length}` };
  }
  const values = {};
  for (const [i, param] of effect.params.entries()) {
    const text = texts[i];
    if (!/^-?\d+(\.\d+)?$/.test(text)) {
      return { error: `slot ${number}: ${effect.name} ${param.name} "${text}" is not a number` };
    }
    const n = Number(text);
    if (param.type === 'list') {
      if (!Number.isInteger(n) || n < 0 || n >= param.values.length) {
        return { error: `slot ${number}: ${effect.name} ${param.name} has no choice number ${text}` };
      }
      values[param.name] = param.values[n];
    } else {
      values[param.name] = n; // range and steps are checked with the chain rules
    }
  }
  return { effectId: effect.id, values, ...(off ? { off: true } : {}) };
}

function stripHash(hash) {
  return String(hash ?? '').replace(/^#/, '');
}
