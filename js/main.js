// UI: loads the effect data, rolls recipes and renders the recipe card.

import { generateRandom, generateFromStyle, formatValue, recipeToText } from './generator.js';
import { randomSeed } from './random.js';
import { PEDALS, DEFAULT_PEDAL } from './pedals.js';
import { lookFor, knobPosition, knobAngle, plateInk } from './pedal.js';
import {
  makeFavourite, addFavourite, renameFavourite, removeFavourite,
  favouriteToRecipe, loadFavourites, saveFavourites,
  exportFavourites, parseFavouritesFile, checkFavourites, mergeFavourites, MAX_SEED,
} from './favourites.js';
import { rateRecipe, ratingOf, effectWeights, loadRatings, saveRatings } from './ratings.js';

const PEDAL_KEY = 'b2four.includePedal';
const SELECTED_PEDAL_KEY = 'bassfxgen.pedal';
const USE_RATINGS_KEY = 'b2four.useRatings';

const els = {
  title: document.getElementById('app-title'),
  pedalName: document.getElementById('pedal-name'),
  pedalSelect: document.getElementById('pedal'),
  styleModeInput: document.querySelector('input[name="mode"][value="style"]'),
  styleModeNote: document.getElementById('style-mode-note'),
  roll: document.getElementById('roll'),
  seedForm: document.getElementById('seed-form'),
  seedInput: document.getElementById('seed-input'),
  includePedal: document.getElementById('include-pedal'),
  addons: document.getElementById('addons'),
  addonList: document.getElementById('addon-list'),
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
  like: document.getElementById('like'),
  dislike: document.getElementById('dislike'),
  useRatings: document.getElementById('use-ratings'),
  ratingsCount: document.getElementById('ratings-count'),
  resetRatings: document.getElementById('reset-ratings'),
};

let pedal = DEFAULT_PEDAL;
let effects = [];
let effectsById = new Map();
let styles = null;      // style templates of the current pedal, null if it has none
const dataCache = new Map(); // pedal id -> { effects, styles }
let looks = { shapes: {}, looks: {} }; // how each effect is drawn (data/looks.json)
let currentRecipe = null;
let favourites = [];
let renamingId = null;      // favourite whose name is being edited
let confirmDeleteId = null; // favourite whose "Delete" was clicked once
let ratings = [];
let confirmReset = false;    // "Reset ratings" was clicked once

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

// Decoration only: hidden from screen readers.
function deco(className) {
  const span = el('span', className);
  span.setAttribute('aria-hidden', 'true');
  return span;
}

// One control showing where the value sits in its range. Settings with two or
// three choices are toggle switches, longer lists are pointer (selector) knobs,
// numbers are knobs with a scale, or faders on the graphic EQs.
function renderKnob(param, value, look) {
  const position = knobPosition(param, value);
  const isList = param.type === 'list';
  let kind = 'knob';
  if (look.knob === 'slider' && !isList) kind = 'knob fader';
  else if (isList && param.values.length <= 3) kind = 'knob toggle';
  else if (isList) kind = 'knob selector';
  const cell = el('div', kind);

  const dial = deco('dial');
  dial.style.setProperty('--angle', `${knobAngle(position)}deg`);
  dial.style.setProperty('--pos', String(position));
  // A toggle lever leans left, stands up, or leans right.
  dial.style.setProperty('--tilt', `${Math.round((position * 2 - 1) * 32)}deg`);
  const cap = el('span', 'knob-cap');
  cap.append(el('span', 'knob-pointer'));
  dial.append(cap);

  const text = formatValue(param, value);
  // Long names and values like "OD-BOOST" get smaller type so they fit.
  const name = el('span', param.name.length > 6 ? 'knob-name long' : 'knob-name', param.name);
  const valueEl = el('span', text.length > 6 ? 'knob-value long' : 'knob-value', text);
  cell.append(dial, name, valueEl);
  return cell;
}

// Extra hardware drawn for some enclosure shapes.
function shapeExtras(shape) {
  switch (shape) {
    case 'tape': return [deco('reels')];
    case 'synth': return [deco('keys')];
    case 'treadle': return [deco('tread')];
    case 'head': return [deco('vents')];
    default: return [];
  }
}

// One effect, drawn as its own pedal from looks.json.
function renderSlot(slot, index) {
  const look = lookFor(slot.effectId, looks);
  const li = el('li', slot.locked ? 'pedal locked' : 'pedal');
  li.dataset.shape = look.shape;
  li.dataset.knob = look.knob;
  li.dataset.font = look.font;
  li.dataset.finish = look.finish ?? 'gloss';
  li.dataset.decal = look.decal ?? 'panel';
  li.style.setProperty('--body', look.body);
  li.style.setProperty('--ink', look.ink);
  li.style.setProperty('--width', `${look.width}px`);
  li.style.setProperty('--columns', String(look.columns));
  if (look.plate) {
    li.style.setProperty('--plate', look.plate);
    li.style.setProperty('--plate-ink', plateInk(look.plate));
  }
  if (look.frame) li.style.setProperty('--frame', look.frame);

  // Hardware around the enclosure: jacks (signal enters on the right), power
  // socket, screws or rack ears, amp-head handle and corners.
  li.append(deco('jack jack-in'), deco('jack jack-out'), deco('dc'), deco('screws'));
  if (look.shape === 'head') li.append(deco('handle'), deco('corners'));

  const face = el('div', 'face');
  const top = el('div', 'pedal-top');
  top.append(el('span', 'slot-no', String(index + 1)), deco('led'));
  face.append(top, ...shapeExtras(look.shape));

  const knobs = el('div', 'knobs');
  for (const param of effectsById.get(slot.effectId).params) {
    knobs.append(renderKnob(param, slot.values[param.name], look));
  }
  face.append(knobs);

  const plate = el('div', 'plate');
  // A zero-width space after "+" lets names like PHASER+DISTORTION wrap there.
  plate.append(el('span', 'slot-name', slot.name.replaceAll('+', '+\u200b')), el('span', 'slot-category', slot.category));
  face.append(plate);

  // Locking is part of mode B only: the footswitch locks the pedal.
  if (currentMode() === 'random') {
    const lock = el('button', 'lock');
    lock.type = 'button';
    lock.setAttribute('aria-pressed', String(slot.locked));
    lock.setAttribute('aria-label', `${slot.locked ? 'Unlock' : 'Lock'} ${slot.name}`);
    lock.append(deco('stomp'), el('span', 'lock-text', slot.locked ? 'Locked' : 'Lock'));
    lock.addEventListener('click', () => toggleLock(index));
    face.append(lock);
  }
  li.append(face);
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
  // The G2 Four's 7th slot is only for a pedal effect, so it shows when the expression pedal is on.
  const slotCount = Math.max(recipe.slots.length,
    els.includePedal.checked ? pedal.maxEffects : pedal.maxOtherEffects);
  for (let i = 0; i < slotCount; i++) {
    items.push(recipe.slots[i] ? renderSlot(recipe.slots[i], i) : renderEmptySlot(i));
  }
  els.slots.replaceChildren(...items);

  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  const parts = [recipe.style?.label, `seed ${recipe.seed}`, lockedCount ? `${lockedCount} locked` : '', recipe.biased ? 'leaned to ratings' : ''];
  els.recipeSeed.textContent = parts.filter(Boolean).join(', ');
  updateRollLabel();
  renderRating();
  els.copy.disabled = false;
  els.saveFav.disabled = false;
}

// Checkbox choices are remembered between visits. localStorage can throw
// (e.g. blocked storage), and then the choice just isn't remembered.
function loadFlag(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
}

function loadSelectedPedal() {
  try {
    return PEDALS[localStorage.getItem(SELECTED_PEDAL_KEY)] ?? DEFAULT_PEDAL;
  } catch {
    return DEFAULT_PEDAL;
  }
}

function saveSelectedPedal(id) {
  try {
    localStorage.setItem(SELECTED_PEDAL_KEY, id);
  } catch {
    // Not remembered; the switch still works for this visit.
  }
}

// Add-on effects (e.g. Handy Guitar Lab effects on the G2 Four) are only used once
// the user ticks them as installed. Remembered per pedal.
function addonKey() {
  return `${pedal.id}.installedAddons`;
}

function loadInstalledAddons() {
  try {
    const list = JSON.parse(localStorage.getItem(addonKey()) ?? '[]');
    return Array.isArray(list) ? list.filter((id) => effectsById.get(id)?.addon) : [];
  } catch {
    return [];
  }
}

function saveInstalledAddons() {
  try {
    localStorage.setItem(addonKey(), JSON.stringify(installedAddons()));
  } catch {
    // Not remembered; the ticks still work for this visit.
  }
}

function installedAddons() {
  return [...els.addonList.querySelectorAll('input:checked')].map((input) => input.value);
}

function renderAddons() {
  const addons = effects.filter((e) => e.addon);
  els.addons.hidden = addons.length === 0;
  const installed = new Set(loadInstalledAddons());
  els.addonList.replaceChildren(...addons.map((effect) => {
    const label = el('label', 'option');
    const input = el('input');
    input.type = 'checkbox';
    input.value = effect.id;
    input.checked = installed.has(effect.id);
    input.addEventListener('change', saveInstalledAddons);
    label.append(input, ` ${effect.name} (${effect.category})`);
    return label;
  }));
}

function saveFlag(key, value) {
  try {
    localStorage.setItem(key, String(value));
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

// Weights from ratings, or undefined when the bias is off or nothing is rated
// (then the generator works exactly as without ratings).
function currentWeights() {
  return els.useRatings.checked && ratings.length ? effectWeights(ratings, effects) : undefined;
}

// Makes a recipe in the current mode. In mode B, locked slots are kept.
function show(seed) {
  const weights = currentWeights();
  currentRecipe = currentMode() === 'style'
    ? generateFromStyle(effects, styles, seed, styleChoice(), { weights })
    : generateRandom(effects, seed, {
      pedal, locked: lockedSlots(), includePedal: els.includePedal.checked,
      installedAddons: installedAddons(), weights,
    });
  if (weights) currentRecipe.biased = true;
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
  const text = recipeToText(currentRecipe, effectsById, pedal);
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

// --- Ratings ---

function renderRating() {
  const value = currentRecipe ? ratingOf(ratings, currentRecipe) : 0;
  els.like.setAttribute('aria-pressed', String(value === 1));
  els.dislike.setAttribute('aria-pressed', String(value === -1));
  els.like.disabled = els.dislike.disabled = !currentRecipe;
}

function renderRatingsBar() {
  const likes = ratings.filter((r) => r.value === 1).length;
  els.ratingsCount.textContent = ratings.length
    ? `${likes} liked, ${ratings.length - likes} disliked`
    : 'No ratings yet';
  els.resetRatings.disabled = ratings.length === 0;
  els.resetRatings.textContent = confirmReset ? 'Confirm reset' : 'Reset ratings';
  els.resetRatings.classList.toggle('danger', confirmReset);
}

function commitRatings(list, message) {
  ratings = list;
  const ok = storage() !== null && saveRatings(storage(), ratings, pedal.id);
  renderRating();
  renderRatingsBar();
  els.status.textContent = ok
    ? message
    : 'Could not save ratings in the browser (localStorage is not available). They are lost when the page is closed.';
}

// Clicking the pressed button again takes the rating away.
function rate(value) {
  if (!currentRecipe) return;
  const next = ratingOf(ratings, currentRecipe) === value ? 0 : value;
  confirmReset = false;
  const message = next === 1 ? 'Liked. Future rolls lean toward these effects.'
    : next === -1 ? 'Disliked. Future rolls use these effects less.'
    : 'Rating removed.';
  commitRatings(rateRecipe(ratings, currentRecipe, next), message);
}

function resetRatings() {
  if (!confirmReset) {
    confirmReset = true;
    renderRatingsBar();
    return;
  }
  confirmReset = false;
  commitRatings([], 'All ratings deleted.');
}

// Loads the current pedal's ratings. Each pedal has its own.
function loadPedalRatings() {
  const store = storage();
  const { ratings: loaded, ok } = store ? loadRatings(store, pedal.id) : { ratings: [], ok: false };
  ratings = loaded;
  confirmReset = false;
  renderRatingsBar();
  if (!ok) els.status.textContent = 'Could not read saved ratings from the browser.';
}

function initRatings() {
  els.useRatings.checked = loadFlag(USE_RATINGS_KEY, true);
  els.useRatings.addEventListener('change', () => saveFlag(USE_RATINGS_KEY, els.useRatings.checked));
  els.like.addEventListener('click', () => rate(1));
  els.dislike.addEventListener('click', () => rate(-1));
  els.resetRatings.addEventListener('click', resetRatings);
  els.resetRatings.addEventListener('blur', () => {
    if (confirmReset) {
      confirmReset = false;
      renderRatingsBar();
    }
  });
  renderRatingsBar();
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
  const ok = storage() !== null && saveFavourites(storage(), favourites, pedal);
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
  a.download = `${pedal.id}-favourites-${new Date().toISOString().slice(0, 10)}.json`;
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
  const result = parseFavouritesFile(text, effectsById, { pedal });
  if (result.error) {
    els.favStatus.textContent = `File "${file.name}" is not a favourites file (JSON), so nothing was imported.`;
    return;
  }
  const { list, added, duplicates } = mergeFavourites(favourites, result.favourites);
  const parts = [`Imported ${countFavourites(added)}.`];
  if (duplicates) parts.push(`${duplicates} already in the list.`);
  if (result.skipped) parts.push(`${result.skipped} skipped as invalid or made for another pedal.`);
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

// Loads the current pedal's favourites. Each pedal has its own list in localStorage.
function loadPedalFavourites() {
  const store = storage();
  const { favourites: loaded, ok } = store ? loadFavourites(store, pedal) : { favourites: [], ok: false };
  // Stored favourites are checked like imported ones, so a recipe that no
  // longer matches the effect data can't break the page.
  const { favourites: valid, skipped } = checkFavourites(loaded, effectsById, { pedal });
  favourites = valid;
  renamingId = null;
  confirmDeleteId = null;
  renderFavourites();
  els.favStatus.textContent = '';
  if (!ok) {
    els.favStatus.textContent = 'Could not read saved favourites from the browser.';
  } else if (skipped) {
    els.favStatus.textContent = `Skipped ${skipped} saved favourites because their data is no longer valid.`;
  }
}

function initFavourites() {
  els.saveForm.addEventListener('submit', saveCurrent);
  els.exportFav.addEventListener('click', exportToFile);
  els.importFav.addEventListener('click', () => els.importFile.click());
  els.importFile.addEventListener('change', importFromFile);
}

// --- Pedal switch ---

async function loadPedalData(p) {
  if (!dataCache.has(p.id)) {
    const [pedalEffects, pedalStyles] = await Promise.all([
      loadJson(p.effectsPath).then((d) => d.effects),
      p.stylesPath ? loadJson(p.stylesPath) : null,
    ]);
    dataCache.set(p.id, { effects: pedalEffects, styles: pedalStyles });
  }
  return dataCache.get(p.id);
}

// Switches to a pedal: its effects, style templates, favourites and texts.
// Returns false if its data could not be loaded.
async function usePedal(p) {
  let data;
  try {
    data = await loadPedalData(p);
  } catch (err) {
    els.status.textContent = `Could not load the ${p.name} data (${err.message}). Start a local server.`;
    return false;
  }
  pedal = p;
  ({ effects, styles } = data);
  effectsById = new Map(effects.map((e) => [e.id, e]));
  els.pedalSelect.value = p.id;

  els.title.textContent = `${p.name} Tone Generator`;
  document.title = `${p.name} Tone Generator`;
  els.pedalName.textContent = p.name;

  // Style templates exist for the B2 Four only so far.
  els.styleModeInput.disabled = !styles;
  els.styleModeNote.hidden = Boolean(styles);
  if (styles) {
    fillSelect(els.genre, styles.genres);
    fillSelect(els.playingStyle, styles.playingStyles, '(none)');
    fillSelect(els.tone, styles.tones, '(none)');
  } else if (currentMode() === 'style') {
    document.querySelector('input[name="mode"][value="random"]').checked = true;
  }

  renderAddons();
  currentRecipe = null; // a recipe for the other pedal doesn't carry over
  loadPedalFavourites();
  loadPedalRatings();
  return true;
}

async function onPedalChange(event) {
  const p = PEDALS[event.target.value];
  if (await usePedal(p)) {
    saveSelectedPedal(p.id);
    onModeChange();
  } else {
    els.pedalSelect.value = pedal.id;
  }
}

async function init() {
  // Pedal looks are only decoration: without them every effect gets a plain fallback look.
  try {
    looks = await loadJson('data/looks.json');
  } catch {
    // keep the empty looks
  }
  initFavourites();
  // Falls back to the B2 Four if the remembered pedal's data can't be loaded.
  const first = loadSelectedPedal();
  const ok = await usePedal(first) || (first !== DEFAULT_PEDAL && await usePedal(DEFAULT_PEDAL));
  if (!ok) {
    els.roll.disabled = true;
    return;
  }
  els.pedalSelect.addEventListener('change', onPedalChange);

  initRatings();

  els.includePedal.checked = loadFlag(PEDAL_KEY, false);
  els.includePedal.addEventListener('change', () => saveFlag(PEDAL_KEY, els.includePedal.checked));

  els.roll.addEventListener('click', () => show(randomSeed()));
  els.copy.addEventListener('click', copyRecipe);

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
