// UI: loads the effect data, rolls recipes and renders the recipe card.

import { generateRandom, generateFromStyle, formatValue, recipeToText } from './generator.js';
import { randomSeed } from './random.js';
import { MAX_EFFECTS } from './rules.js';
import { lookFor, knobPosition, knobAngle, plateInk } from './pedal.js';
import {
  makeFavourite, addFavourite, renameFavourite, removeFavourite,
  favouriteToRecipe, loadFavourites, saveFavourites,
  exportFavourites, parseFavouritesFile, checkFavourites, mergeFavourites, MAX_SEED,
} from './favourites.js';

const PEDAL_KEY = 'b2four.includePedal';

const els = {
  roll: document.getElementById('roll'),
  seedForm: document.getElementById('seed-form'),
  seedInput: document.getElementById('seed-input'),
  includePedal: document.getElementById('include-pedal'),
  recipeSeed: document.getElementById('recipe-seed'),
  copy: document.getElementById('copy'),
  slots: document.getElementById('slots'),
  status: document.getElementById('status'),
  modeInputs: document.querySelectorAll('input[name="mode"]'),
  styleControls: document.getElementById('style-controls'),
  genre: document.getElementById('genre'),
  playingStyle: document.getElementById('playing-style'),
  tone: document.getElementById('tone'),
  saveForm: document.getElementById('save-form'),
  favName: document.getElementById('fav-name'),
  saveFav: document.getElementById('save-fav'),
  favEmpty: document.getElementById('fav-empty'),
  favList: document.getElementById('fav-list'),
  favStatus: document.getElementById('fav-status'),
  exportFav: document.getElementById('export-fav'),
  importFav: document.getElementById('import-fav'),
  importFile: document.getElementById('import-file'),
};

let effects = [];
let effectsById = new Map();
let styles = null;
let looks = { shapes: {}, looks: {} };
let currentRecipe = null;
let favourites = [];
let renamingId = null;      // favourite whose name is being edited
let confirmDeleteId = null; // favourite whose "Delete" was clicked once

// 'style' = mode A (style template), 'random' = mode B (random).
function currentMode() {
  return document.querySelector('input[name="mode"]:checked').value;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// One knob (or a fader on an EQ) showing where the value sits in its range.
function renderKnob(param, value) {
  const cell = el('div', 'knob');
  const position = knobPosition(param, value);
  const cap = el('span', 'knob-cap');
  cap.setAttribute('aria-hidden', 'true');
  cap.style.setProperty('--angle', `${knobAngle(position)}deg`);
  cap.style.setProperty('--pos', String(position));
  cap.append(el('span', 'knob-pointer'));
  const text = formatValue(param, value);
  // Long list values like "OD-BOOST" get smaller type so they fit under the knob.
  const valueEl = el('span', text.length > 6 ? 'knob-value long' : 'knob-value', text);
  cell.append(cap, el('span', param.name.length > 6 ? 'knob-name long' : 'knob-name', param.name), valueEl);
  return cell;
}

// One effect, drawn as its own pedal from looks.json.
function renderSlot(slot, index) {
  const look = lookFor(slot.effectId, looks);
  const li = el('li', slot.locked ? 'pedal locked' : 'pedal');
  li.dataset.shape = look.shape;
  li.dataset.knob = look.knob;
  li.dataset.font = look.font;
  li.style.setProperty('--body', look.body);
  li.style.setProperty('--ink', look.ink);
  li.style.setProperty('--width', `${look.width}px`);
  li.style.setProperty('--columns', String(look.columns));
  if (look.plate) {
    li.style.setProperty('--plate', look.plate);
    li.style.setProperty('--plate-ink', plateInk(look.plate));
  }
  if (look.frame) li.style.setProperty('--frame', look.frame);

  const top = el('div', 'pedal-top');
  const led = el('span', 'led');
  led.setAttribute('aria-hidden', 'true');
  top.append(el('span', 'slot-no', String(index + 1)), led);
  li.append(top);

  const knobs = el('div', 'knobs');
  for (const param of effectsById.get(slot.effectId).params) {
    knobs.append(renderKnob(param, slot.values[param.name]));
  }
  li.append(knobs);

  const plate = el('div', 'plate');
  // A zero-width space after "+" lets names like PHASER+DISTORTION wrap there.
  plate.append(el('span', 'slot-name', slot.name.replaceAll('+', '+\u200b')), el('span', 'slot-category', slot.category));
  li.append(plate);

  // Locking is part of mode B only: the footswitch locks the pedal.
  if (currentMode() === 'random') {
    const lock = el('button', 'lock', slot.locked ? 'Locked' : 'Lock');
    lock.type = 'button';
    lock.setAttribute('aria-pressed', String(slot.locked));
    lock.setAttribute('aria-label', `${slot.locked ? 'Unlock' : 'Lock'} ${slot.name}`);
    lock.addEventListener('click', () => toggleLock(index));
    li.append(lock);
  }
  return li;
}

function lockedSlots() {
  return currentRecipe ? currentRecipe.slots.filter((s) => s.locked) : [];
}

function toggleLock(index) {
  const slot = currentRecipe.slots[index];
  slot.locked = !slot.locked;
  render(currentRecipe);
  // Keep keyboard focus on the same lock button after re-rendering.
  els.slots.children[index].querySelector('.lock').focus();
}

function renderEmptySlot(index) {
  const li = el('li', 'pedal empty');
  li.append(el('span', 'slot-no', String(index + 1)), el('span', 'empty-text', 'Empty slot'));
  return li;
}

function render(recipe) {
  const items = [];
  for (let i = 0; i < MAX_EFFECTS; i++) {
    items.push(recipe.slots[i] ? renderSlot(recipe.slots[i], i) : renderEmptySlot(i));
  }
  els.slots.replaceChildren(...items);

  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  const parts = [recipe.style?.label, `seed ${recipe.seed}`, lockedCount ? `${lockedCount} locked` : ''];
  els.recipeSeed.textContent = parts.filter(Boolean).join(', ');
  updateRollLabel();
  els.copy.disabled = false;
  els.saveFav.disabled = false;
}

// The expression pedal choice is remembered between visits. localStorage can
// throw (e.g. blocked storage), and then the choice just isn't remembered.
function loadIncludePedal() {
  try {
    return localStorage.getItem(PEDAL_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveIncludePedal(value) {
  try {
    localStorage.setItem(PEDAL_KEY, String(value));
  } catch {
    // Not saved; the checkbox still works for this visit.
  }
}

function updateRollLabel() {
  if (currentMode() === 'style') {
    els.roll.textContent = 'Create recipe';
  } else {
    els.roll.textContent = lockedSlots().length ? 'Reroll the others' : 'Roll a new recipe';
  }
}

function styleChoice() {
  return { genre: els.genre.value, playingStyle: els.playingStyle.value, tone: els.tone.value };
}

// Makes a recipe in the current mode. In mode B, locked slots are kept.
function show(seed) {
  currentRecipe = currentMode() === 'style'
    ? generateFromStyle(effects, styles, seed, styleChoice())
    : generateRandom(effects, seed, { locked: lockedSlots(), includePedal: els.includePedal.checked });
  render(currentRecipe);
  els.seedInput.value = String(seed);
  els.status.textContent = '';
}

// Older copy method for browsers that block navigator.clipboard.
function copyWithTextarea(text) {
  const area = el('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

async function copyRecipe() {
  if (!currentRecipe) return;
  const text = recipeToText(currentRecipe, effectsById);
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = copyWithTextarea(text);
  }
  els.status.textContent = ok
    ? 'Recipe copied to the clipboard.'
    : 'Copy failed. The browser did not allow clipboard access.';
}

function fillSelect(select, items, emptyLabel) {
  const options = items.map((item) => new Option(item.label, item.id));
  if (emptyLabel) options.unshift(new Option(emptyLabel, ''));
  select.replaceChildren(...options);
}

function onModeChange() {
  const styleMode = currentMode() === 'style';
  els.styleControls.hidden = !styleMode;
  // Locks belong to mode B; drop them when switching so they don't come back unexpectedly.
  if (currentRecipe) {
    for (const slot of currentRecipe.slots) slot.locked = false;
  }
  show(randomSeed());
}

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

// --- Favourites ---

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null; // e.g. cookies blocked: reading localStorage itself throws
  }
}

// Saves the list and shows an error if the browser refused.
function commitFavourites(list, message) {
  favourites = list;
  const ok = storage() !== null && saveFavourites(storage(), favourites);
  renderFavourites();
  els.favStatus.textContent = ok
    ? message
    : 'Could not save in the browser (localStorage is not available). The change is lost when the page is closed.';
}

function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB');
}

function favouriteMeta(fav) {
  const chain = fav.recipe.slots.map((s) => s.name).join(' → ');
  return [`seed ${fav.recipe.seed}`, formatDate(fav.savedAt), chain].filter(Boolean).join(' · ');
}

function renderFavourite(fav) {
  const li = el('li', 'fav');

  if (fav.id === renamingId) {
    const form = el('form', 'fav-rename');
    const input = el('input');
    input.type = 'text';
    input.maxLength = 60;
    input.value = fav.name;
    input.setAttribute('aria-label', 'New name');
    const save = el('button', '', 'Save name');
    save.type = 'submit';
    const cancel = el('button', '', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      renamingId = null;
      renderFavourites();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      renamingId = null;
      commitFavourites(renameFavourite(favourites, fav.id, input.value), 'Name changed.');
    });
    form.append(input, save, cancel);
    li.append(form);
    queueMicrotask(() => input.select());
    return li;
  }

  const info = el('div', 'fav-info');
  info.append(el('div', 'fav-name', fav.name), el('div', 'fav-meta', favouriteMeta(fav)));

  const actions = el('div', 'fav-actions');
  const open = el('button', '', 'Open');
  open.addEventListener('click', () => openFavourite(fav));
  const rename = el('button', '', 'Rename');
  rename.addEventListener('click', () => {
    renamingId = fav.id;
    confirmDeleteId = null;
    renderFavourites();
  });
  const confirming = fav.id === confirmDeleteId;
  const del = el('button', confirming ? 'danger' : '', confirming ? 'Confirm delete' : 'Delete');
  del.addEventListener('click', () => {
    if (confirming) {
      confirmDeleteId = null;
      commitFavourites(removeFavourite(favourites, fav.id), `Favourite "${fav.name}" deleted.`);
    } else {
      confirmDeleteId = fav.id;
      renderFavourites();
      els.favList.querySelector('.danger')?.focus();
    }
  });
  for (const button of [open, rename, del]) {
    button.type = 'button';
    button.setAttribute('aria-label', `${button.textContent}: ${fav.name}`);
  }
  actions.append(open, rename, del);

  li.append(info, actions);
  return li;
}

function renderFavourites() {
  els.favList.replaceChildren(...favourites.map(renderFavourite));
  els.favEmpty.hidden = favourites.length > 0;
  els.exportFav.disabled = favourites.length === 0;
}

// "1 favourite", "2 favourites".
function countFavourites(n) {
  return `${n} ${n === 1 ? 'favourite' : 'favourites'}`;
}

function exportToFile() {
  const blob = new Blob([exportFavourites(favourites)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = `b2four-favourites-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  els.favStatus.textContent = `${countFavourites(favourites.length)} exported to file.`;
}

async function importFromFile() {
  const file = els.importFile.files[0];
  els.importFile.value = ''; // so the same file can be picked again
  if (!file) return;

  let text;
  try {
    text = await file.text();
  } catch {
    els.favStatus.textContent = 'Could not read the file.';
    return;
  }
  const result = parseFavouritesFile(text, effectsById);
  if (result.error) {
    els.favStatus.textContent = `File "${file.name}" is not a favourites file (JSON), so nothing was imported.`;
    return;
  }
  const { list, added, duplicates } = mergeFavourites(favourites, result.favourites);
  const parts = [`Imported ${countFavourites(added)}.`];
  if (duplicates) parts.push(`${duplicates} already in the list.`);
  if (result.skipped) parts.push(`${result.skipped} skipped as invalid.`);
  commitFavourites(list, parts.join(' '));
}

function openFavourite(fav) {
  currentRecipe = favouriteToRecipe(fav);
  render(currentRecipe);
  els.seedInput.value = String(currentRecipe.seed);
  els.status.textContent = `Favourite "${fav.name}" opened.`;
  els.slots.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function saveCurrent(event) {
  event.preventDefault();
  if (!currentRecipe) return;
  const fav = makeFavourite(currentRecipe, els.favName.value);
  els.favName.value = '';
  confirmDeleteId = null;
  commitFavourites(addFavourite(favourites, fav), `Saved as favourite: "${fav.name}".`);
}

function initFavourites() {
  const store = storage();
  const { favourites: loaded, ok } = store ? loadFavourites(store) : { favourites: [], ok: false };
  // Stored favourites are checked like imported ones, so a recipe that no
  // longer matches effects.json can't break the page.
  const { favourites: valid, skipped } = checkFavourites(loaded, effectsById);
  favourites = valid;
  renderFavourites();
  if (!ok) {
    els.favStatus.textContent = 'Could not read saved favourites from the browser.';
  } else if (skipped) {
    els.favStatus.textContent = `Skipped ${skipped} saved favourites because their data is no longer valid.`;
  }
  els.saveForm.addEventListener('submit', saveCurrent);
  els.exportFav.addEventListener('click', exportToFile);
  els.importFav.addEventListener('click', () => els.importFile.click());
  els.importFile.addEventListener('change', importFromFile);
}

async function init() {
  try {
    [effects, styles, looks] = await Promise.all([
      loadJson('data/effects.json').then((d) => d.effects),
      loadJson('data/styles.json'),
      loadJson('data/looks.json'),
    ]);
  } catch (err) {
    els.status.textContent = `Could not load the data (${err.message}). Start a local server.`;
    els.roll.disabled = true;
    return;
  }
  effectsById = new Map(effects.map((e) => [e.id, e]));
  initFavourites();

  els.includePedal.checked = loadIncludePedal();
  els.includePedal.addEventListener('change', () => saveIncludePedal(els.includePedal.checked));

  els.roll.addEventListener('click', () => show(randomSeed()));
  els.copy.addEventListener('click', copyRecipe);

  fillSelect(els.genre, styles.genres);
  fillSelect(els.playingStyle, styles.playingStyles, '(none)');
  fillSelect(els.tone, styles.tones, '(none)');
  for (const select of [els.genre, els.playingStyle, els.tone]) {
    select.addEventListener('change', () => show(randomSeed()));
  }
  for (const input of els.modeInputs) input.addEventListener('change', onModeChange);
  els.seedForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const seed = Number(els.seedInput.value);
    if (els.seedInput.value === '' || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
      els.status.textContent = `The seed must be a whole number from 0 to ${MAX_SEED}.`;
      return;
    }
    show(seed);
  });

  onModeChange();
}

init();
