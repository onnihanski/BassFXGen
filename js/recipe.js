// A recipe and the text that travels with it: length limits, text cleaning,
// and the recipe check shared by favourites and share links. Pure, no DOM.
// This is the part of favourites.js that defines what a share link can hold;
// it moves to the msplus-kit library together with js/link-codec.js.
//
// A recipe: { pedal, seed (null if not generated or edited), edited?, patchName?,
//   level?, notes?, author?, basedOn?, slots: [{ effectId, values, off? }] }

import { validateChain } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';

export const MAX_NAME_LENGTH = 60;
// The patch name field on the recipe card takes 14 characters, the most the
// B2 Four keeps (js/zoom-sysex.js), so a favourite keeps no more than that.
export const PATCH_NAME_LENGTH = 14;
// Patch notes, the maker's nickname and "based on" travel with share links (#73).
export const NOTES_LENGTH = 200;
export const AUTHOR_LENGTH = 24;
export const BASED_ON_LENGTH = 80;
export const MAX_SEED = 4294967295;

// Patch name and level (issue #38), kept only when they are sensible:
// a name of at most PATCH_NAME_LENGTH characters, a whole-number level 0–100.
// Notes, author (nickname) and basedOn (#73) are cleaned text cut to their limits.
export function patchExtras(recipe) {
  const extras = {};
  if (typeof recipe.patchName === 'string' && recipe.patchName.trim()) extras.patchName = recipe.patchName.slice(0, PATCH_NAME_LENGTH);
  if (Number.isInteger(recipe.level) && recipe.level >= 0 && recipe.level <= 100) extras.level = recipe.level;
  const notes = cleanNotes(recipe.notes);
  if (notes) extras.notes = notes;
  const author = cleanLine(recipe.author, AUTHOR_LENGTH);
  if (author) extras.author = author;
  const basedOn = cleanLine(recipe.basedOn, BASED_ON_LENGTH);
  if (basedOn) extras.basedOn = basedOn;
  return extras;
}

// Notes may have line breaks; other control characters and extra blank lines go.
export function cleanNotes(notes) {
  if (typeof notes !== 'string') return '';
  return notes.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, NOTES_LENGTH).trim();
}

export function cleanName(name) {
  return cleanLine(name, MAX_NAME_LENGTH);
}

// One line of text: spaces and line breaks collapsed, cut to max characters.
export function cleanLine(text, max) {
  if (typeof text !== 'string' && typeof text !== 'number') return '';
  return String(text).trim().replace(/\s+/g, ' ').slice(0, max).trim();
}

export function cleanNickname(nickname) {
  return cleanLine(nickname, AUTHOR_LENGTH);
}

function isPlainObject(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

// Checks a recipe against the effect data and the chain rules (any order, as on
// the pedal). Returns { recipe, errors }: a cleaned copy (effect name and
// category taken from the data, unknown keys dropped) or null and the problems.
// A recipe for another pedal than `pedal` is rejected; no pedal means B2 Four.
export function checkRecipe(recipe, effectsById, pedal = DEFAULT_PEDAL) {
  const errors = [];
  if (!isPlainObject(recipe)) return { recipe: null, errors: ['recipe is missing'] };

  const recipePedal = recipe.pedal ?? DEFAULT_PEDAL.id;
  if (recipePedal !== pedal.id) {
    return { recipe: null, errors: [`recipe is for another pedal (${recipePedal})`] };
  }
  if (recipe.seed !== null && (!Number.isInteger(recipe.seed) || recipe.seed < 0 || recipe.seed > MAX_SEED)) {
    errors.push(`invalid seed ${recipe.seed}`);
  }
  if (!Array.isArray(recipe.slots) || recipe.slots.length < 1 || recipe.slots.length > pedal.maxEffects) {
    errors.push(`recipe must have 1–${pedal.maxEffects} slots`);
    return { recipe: null, errors };
  }
  if (!recipe.slots.every((s) => isPlainObject(s) && typeof s.effectId === 'string' && isPlainObject(s.values))) {
    errors.push('every slot needs an effectId and values');
    return { recipe: null, errors };
  }
  // Any order: the chain may have been reordered by hand, or read from the pedal.
  errors.push(...validateChain(recipe.slots, effectsById, pedal, { checkOrder: false }));
  if (errors.length) return { recipe: null, errors };

  return {
    recipe: {
      pedal: pedal.id,
      seed: recipe.seed,
      ...(recipe.edited === true && recipe.seed === null ? { edited: true } : {}),
      ...patchExtras(recipe),
      slots: recipe.slots.map((s) => {
        const effect = effectsById.get(s.effectId);
        const values = {};
        for (const param of effect.params) values[param.name] = s.values[param.name];
        return { effectId: effect.id, name: effect.name, category: effect.category, values, ...(s.off === true ? { off: true } : {}) };
      }),
    },
    errors: [],
  };
}
