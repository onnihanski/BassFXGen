// Share links (#56, #73): the recipe in the page address, so a link opens the
// same patch and a reload keeps it. Pure functions, no DOM.
//
// Recipe link, version 2 (the part after '#'), written by encodeRecipe:
//   v2/<pedal id>[/<key>=<value>...]/<slot>/<slot>...
// Fields, each at most once:
//   n = patch name     l = level (0–100)   s = seed (only for a recipe as rolled)
//   t = patch notes    a = nickname of the person who made it
//   b = based on: the recipe it was remixed from ("<name> by <nickname>" or "gallery:<id>")
// Text values are URI-encoded (also !'()*), and cut to their length limit when read.
// Unknown fields are ignored, so a link from a newer app still opens.
// A slot is  <effect id>:<value>,<value>,...  with one value per knob, in the
// order of effects.json. A range knob is its number, a list knob the position
// of its value in the list (0 = first). A '~' before the effect id means the
// effect is off. tests/knob-order.test.js pins that order, so old links keep working.
// Example: #v2/b2four/n=Funk/l=80/t=Thumb%20only/a=Onni/dynamic-compressor:6,40,1/~bass-auto-wah:3,2,10
//
// Version 1 is the same without t, a and b; unknown fields make a v1 link garbled.
//
// Setlist link (#75), a whole favourites list:
//   set1/<pedal id>/<data>
// <data> is base64url (no padding) of deflate-raw of UTF-8 JSON
//   { name?, author?, patches: [{ name, recipe }] }
// where recipe is a v2 link without its leading "v2/<pedal id>/".
//
// The format is described for other tools (the community gallery) in issue #73.

import { recipeToText } from './generator.js';
import {
  checkFavourite, favouriteToRecipe, patchExtras, cleanName, cleanLine,
  AUTHOR_LENGTH, BASED_ON_LENGTH,
} from './favourites.js';

export const LINK_VERSION = 'v2';
export const SETLIST_VERSION = 'set1';
export const MAX_SETLIST = 50;
const OFF = '~';
// The most a setlist may unpack to, so a crafted link can't fill the memory.
const MAX_SETLIST_BYTES = 256 * 1024;

const TEXT_FIELDS = { n: 'patchName', t: 'notes', a: 'author', b: 'basedOn' };

// encodeURIComponent leaves !'()* as they are; they are encoded too, so a link
// has only letters, digits and - . _ ~ / : , = %.
function encodeText(text) {
  return encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

// The link text for a recipe (without the '#').
// The seed is kept only for a recipe as rolled: it can't recreate an edited one.
export function encodeRecipe(recipe, effectsById, pedal) {
  return [LINK_VERSION, pedal.id, recipeBody(recipe, effectsById)].join('/');
}

// The fields and slots of a v2 link, without the version and pedal.
function recipeBody(recipe, effectsById) {
  const extras = patchExtras(recipe);
  const parts = [];
  if (extras.patchName) parts.push(`n=${encodeText(extras.patchName)}`);
  if (extras.level !== undefined) parts.push(`l=${extras.level}`);
  if (!recipe.edited && Number.isInteger(recipe.seed)) parts.push(`s=${recipe.seed}`);
  if (extras.notes) parts.push(`t=${encodeText(extras.notes)}`);
  if (extras.author) parts.push(`a=${encodeText(extras.author)}`);
  if (extras.basedOn) parts.push(`b=${encodeText(extras.basedOn)}`);
  for (const slot of recipe.slots) {
    const effect = effectsById.get(slot.effectId);
    const values = effect.params.map((param) => (param.type === 'list'
      ? param.values.indexOf(slot.values[param.name])
      : slot.values[param.name]));
    parts.push(`${slot.off ? OFF : ''}${effect.id}:${values.join(',')}`);
  }
  return parts.join('/');
}

// What a link in the address is: 'recipe', 'setlist', or null for no link at
// all (e.g. an empty hash), so the page starts as usual.
export function linkKind(hash) {
  const parts = stripHash(hash).split('/');
  if (parts.length < 2) return null;
  if (/^v\d+$/.test(parts[0])) return 'recipe';
  if (/^set\d+$/.test(parts[0])) return 'setlist';
  return null;
}

// The pedal id a recipe or setlist link is for, without checking the rest.
export function linkPedalId(hash) {
  return linkKind(hash) ? stripHash(hash).split('/')[1] : null;
}

// Reads a v1 or v2 link and checks it against the effect data and the chain
// rules (any order, as on the pedal). Returns { recipe } or { error } with a
// sentence for the user.
export function decodeRecipe(hash, effectsById, pedal) {
  const parts = stripHash(hash).split('/');
  const version = parts[0];
  if (version !== 'v1' && version !== 'v2') {
    return { error: `it was made by another version of this app (${version})` };
  }
  if (parts[1] !== pedal.id) return { error: `it is for another pedal (${parts[1]})` };

  const recipe = { pedal: pedal.id, seed: null, slots: [] };
  const seen = new Set();
  for (const part of parts.slice(2)) {
    if (part === '') continue; // e.g. a trailing '/'
    const field = /^([a-z]+)=(.*)$/.exec(part);
    if (field) {
      const [, key, text] = field;
      const known = version === 'v1' ? ['n', 'l', 's'] : ['n', 'l', 's', 't', 'a', 'b'];
      if (!known.includes(key)) {
        if (version === 'v1') return { error: `slot ${recipe.slots.length + 1} is garbled ("${part}")` };
        continue; // a field from a newer app
      }
      if (seen.has(key)) return { error: `it gives the field ${key}= twice` };
      seen.add(key);
      const error = readField(recipe, key, text);
      if (error) return { error };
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
  // Text fields are cleaned and cut to length there too (patchExtras).
  const { favourite, errors } = checkFavourite({ recipe }, effectsById, { pedal });
  if (!favourite) return { error: errors[0] };
  const checked = favourite.recipe;
  return { recipe: { ...checked, slots: checked.slots.map((s) => ({ ...s, locked: false })) } };
}

// Puts one field into the recipe. Returns an error sentence, or nothing.
function readField(recipe, key, text) {
  if (TEXT_FIELDS[key]) {
    try {
      recipe[TEXT_FIELDS[key]] = decodeURIComponent(text);
    } catch {
      return `the ${{ n: 'patch name', t: 'notes', a: 'nickname', b: '"based on" text' }[key]} is garbled`;
    }
    return undefined;
  }
  if (!/^\d+$/.test(text)) return `the ${key === 'l' ? 'level' : 'seed'} "${text}" is not a whole number`;
  if (key === 'l') recipe.level = Number(text);
  else recipe.seed = Number(text);
  return undefined;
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

export function cleanNickname(nickname) {
  return cleanLine(nickname, AUTHOR_LENGTH);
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

// --- Setlists (#75) ---

// The link text for a list of favourites (without the '#'). Keeps the first
// MAX_SETLIST. Async, because it compresses with CompressionStream.
export async function encodeSetlist(favourites, effectsById, pedal, { name, author } = {}) {
  const prefix = `${LINK_VERSION}/${pedal.id}/`;
  const data = {};
  const setName = cleanName(name);
  if (setName) data.name = setName;
  const setAuthor = cleanNickname(author);
  if (setAuthor) data.author = setAuthor;
  data.patches = favourites.slice(0, MAX_SETLIST).map((fav) => ({
    name: fav.name,
    recipe: encodeRecipe(favouriteToRecipe(fav), effectsById, pedal).slice(prefix.length),
  }));
  const packed = await deflate(new TextEncoder().encode(JSON.stringify(data)));
  return [SETLIST_VERSION, pedal.id, toBase64Url(packed)].join('/');
}

// Reads a setlist link. Returns { setlist: { name, author, patches: [{ name,
// recipe }] }, skipped } or { error }. A patch that can't be opened is skipped
// (and counted) rather than refusing the whole list.
export async function decodeSetlist(hash, effectsById, pedal) {
  const parts = stripHash(hash).split('/');
  if (parts[0] !== SETLIST_VERSION) {
    return { error: `it was made by another version of this app (${parts[0]})` };
  }
  if (parts[1] !== pedal.id) return { error: `it is for another pedal (${parts[1]})` };
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return { error: 'the link is cut short or garbled' };

  let data;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await inflate(fromBase64Url(parts[2])));
    data = JSON.parse(text);
  } catch {
    return { error: 'the link is cut short or garbled' };
  }
  if (typeof data !== 'object' || data === null || !Array.isArray(data.patches) || data.patches.length === 0) {
    return { error: 'it holds no patches' };
  }
  // A patch without its own nickname was made by the person sharing the list.
  const listAuthor = cleanNickname(data.author);
  const patches = [];
  let skipped = 0;
  for (const item of data.patches.slice(0, MAX_SETLIST)) {
    const { recipe } = typeof item?.recipe === 'string'
      ? decodeRecipe(`${LINK_VERSION}/${pedal.id}/${item.recipe}`, effectsById, pedal)
      : {};
    if (!recipe) {
      skipped++;
      continue;
    }
    if (!recipe.author && listAuthor) recipe.author = listAuthor;
    patches.push({ name: cleanName(item.name) || recipe.patchName || `Patch ${patches.length + 1}`, recipe });
  }
  skipped += Math.max(0, data.patches.length - MAX_SETLIST);
  if (!patches.length) return { error: 'none of its patches fit this version of the app' };
  const setlist = { patches };
  const name = cleanName(data.name);
  if (name) setlist.name = name;
  if (listAuthor) setlist.author = listAuthor;
  return { setlist, skipped };
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Unpacks at most MAX_SETLIST_BYTES; throws on garbled data or more than that.
async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_SETLIST_BYTES) {
      await reader.cancel();
      throw new RangeError('setlist too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
