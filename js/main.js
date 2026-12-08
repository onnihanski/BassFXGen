// UI: loads the effect data, rolls recipes and renders the recipe card.

import { generateRandom, formatValue, recipeToText } from './generator.js';
import { randomSeed } from './random.js';
import { MAX_EFFECTS } from './rules.js';

const MAX_SEED = 4294967295;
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
};

let effects = [];
let effectsById = new Map();
let currentRecipe = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderSlot(slot, index) {
  const li = el('li', slot.locked ? 'slot locked' : 'slot');
  li.append(el('span', 'slot-no', String(index + 1)));

  const title = el('div', 'slot-title');
  title.append(el('span', 'slot-name', slot.name), el('span', 'slot-category', slot.category));
  li.append(title);

  const lock = el('button', 'lock', slot.locked ? 'Lukittu' : 'Lukitse');
  lock.type = 'button';
  lock.setAttribute('aria-pressed', String(slot.locked));
  lock.setAttribute('aria-label', `${slot.locked ? 'Vapauta' : 'Lukitse'} ${slot.name}`);
  lock.addEventListener('click', () => toggleLock(index));
  li.append(lock);

  const knobs = el('dl', 'knobs');
  for (const param of effectsById.get(slot.effectId).params) {
    const knob = el('div', 'knob');
    knob.append(el('dt', '', param.name), el('dd', '', formatValue(param, slot.values[param.name])));
    knobs.append(knob);
  }
  li.append(knobs);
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
  const li = el('li', 'slot empty');
  li.append(el('span', 'slot-no', String(index + 1)), el('span', '', 'Tyhjä paikka'));
  return li;
}

function render(recipe) {
  const items = [];
  for (let i = 0; i < MAX_EFFECTS; i++) {
    items.push(recipe.slots[i] ? renderSlot(recipe.slots[i], i) : renderEmptySlot(i));
  }
  els.slots.replaceChildren(...items);

  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  els.recipeSeed.textContent = lockedCount
    ? `siemen ${recipe.seed}, ${lockedCount} lukittua`
    : `siemen ${recipe.seed}`;
  els.roll.textContent = lockedCount ? 'Arvo muut uudelleen' : 'Arvo uusi resepti';
  els.copy.disabled = false;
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

// Rolls a recipe; locked slots from the current recipe are kept.
function show(seed) {
  currentRecipe = generateRandom(effects, seed, {
    locked: lockedSlots(),
    includePedal: els.includePedal.checked,
  });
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
    ? 'Resepti kopioitu leikepöydälle.'
    : 'Kopiointi ei onnistunut. Selain ei antanut lupaa leikepöytään.';
}

async function init() {
  try {
    const response = await fetch('data/effects.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    effects = (await response.json()).effects;
  } catch (err) {
    els.status.textContent = `Efektidatan lataus epäonnistui (${err.message}). Käynnistä paikallinen palvelin.`;
    els.roll.disabled = true;
    return;
  }
  effectsById = new Map(effects.map((e) => [e.id, e]));

  els.includePedal.checked = loadIncludePedal();
  els.includePedal.addEventListener('change', () => saveIncludePedal(els.includePedal.checked));

  els.roll.addEventListener('click', () => show(randomSeed()));
  els.copy.addEventListener('click', copyRecipe);
  els.seedForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const seed = Number(els.seedInput.value);
    if (els.seedInput.value === '' || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
      els.status.textContent = `Siemenen pitää olla kokonaisluku väliltä 0–${MAX_SEED}.`;
      return;
    }
    show(seed);
  });

  show(randomSeed());
}

init();
