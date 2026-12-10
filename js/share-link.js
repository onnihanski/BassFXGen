// Share links (#56, #73): the recipe in the page address, so a link opens the
// same patch and a reload keeps it. Pure functions, no DOM.
//
// The link format itself (encode and decode, recipe and setlist links) is in
// js/link-codec.js, re-exported here. This file keeps the app's wording:
// credit lines, remix credit and "Copy as text".

import { recipeToText } from './generator.js';
import { patchExtras, cleanNickname, BASED_ON_LENGTH } from './recipe.js';

export {
  LINK_VERSION, SETLIST_VERSION, MAX_SETLIST,
  encodeRecipe, decodeRecipe, linkKind, linkPedalId, encodeSetlist, decodeSetlist,
} from './link-codec.js';
export { cleanNickname } from './recipe.js';

// --- Credit and remix (#73) ---

// The recipe card's credit line, e.g. "Shared by Mia · based on Funk by Leo". '' if none.
export function creditLine(recipe) {
  const parts = [];
  if (recipe.author) parts.push(`Shared by ${recipe.author}`);
  if (recipe.basedOn) parts.push(`${parts.length ? 'based' : 'Based'} on ${basedOnLabel(recipe.basedOn)}`);
  return parts.join(' · ');
}

// "gallery:12" reads as "gallery patch 12"; other text is shown as it is.
export function basedOnLabel(basedOn) {
  const gallery = /^gallery:(.+)$/.exec(basedOn);
  return gallery ? `gallery patch ${gallery[1]}` : basedOn;
}

// A recipe someone else made, changed here: the change is credited to the
// person changing it (their nickname goes on the next link) and "based on"
// names the original. A recipe from the gallery may carry galleryId, which is
// then used instead of the name. Returns the recipe (changed in place).
export function markRemix(recipe, nickname) {
  const author = recipe.author;
  if (!author || author === cleanNickname(nickname)) return recipe;
  const original = recipe.galleryId ? `gallery:${recipe.galleryId}`
    : `${recipe.patchName?.trim() || 'a patch'} by ${author}`;
  recipe.basedOn = original.slice(0, BASED_ON_LENGTH);
  delete recipe.author;
  delete recipe.galleryId;
  return recipe;
}

// "Copy as text": the recipe, its notes and credit, and the link to open it.
// practice: optional practice-hint line (js/practice-tempo.js practiceLine).
export function shareText(recipe, effectsById, pedal, url, practice = '') {
  const lines = [recipeToText(recipe, effectsById, pedal)];
  if (practice) lines.push(`On the pedal: ${practice}`);
  const { notes } = patchExtras(recipe);
  if (notes) lines.push(`Notes: ${notes}`);
  const credit = creditLine(recipe);
  if (credit) lines.push(credit);
  if (url) lines.push(`Open it in the app: ${url}`);
  return lines.join('\n');
}

