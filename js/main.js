// UI: loads the effect data, rolls recipes and renders the recipe card.

import {
  generateRandom, generateFromStyle, generateNear, NEAR_DISTANCES, formatValue, randomValues,
} from './generator.js';
import { randomSeed, createRng } from './random.js';
import { swapEffect, addEffect, removeSlot, moveSlot, canMove, swapSlots, effectChoices } from './chain-edit.js';
import { PEDALS, DEFAULT_PEDAL } from './pedals.js';
import { lookFor } from './pedal.js';
import { renderPedal, markRowEnds } from './pedal-view.js';
import {
  makeFavourite, addFavourite, renameFavourite, removeFavourite,
  favouriteToRecipe, loadFavourites, saveFavourites,
  exportFavourites, parseFavouritesFile, checkFavourites, mergeFavourites, MAX_SEED,
} from './favourites.js';
import {
  rateRecipe, ratingOf, effectWeights, loadRatings, saveRatings, knobLeanings, topLeanings, forgetKnob,
} from './ratings.js';
import { initPedal } from './pedal-ui.js';
import { libraryGroups, categoryCounts, startValues } from './library.js';
import { linkValues, snapToGrid } from './param-grid.js';
import {
  encodeRecipe, decodeRecipe, linkPedalId, linkKind, encodeSetlist, decodeSetlist, MAX_SETLIST,
  creditLine, markRemix, shareText, cleanNickname,
} from './share-link.js';
import { submitUrl, readGalleryParams, withoutGalleryParams } from './community.js';
import { initDaily } from './daily-ui.js';
import { describeTone, recipeFromDescription, withPresets } from './describe.js';
import { presetsFor } from './sounds-like.js';
import { stylesForEffects } from './pedal-data.js';
import { initSoundsLike } from './sounds-like-ui.js';
import { initToneLibrary } from './tone-library-ui.js';
import { readToneParam, withToneParam } from './tone-browse.js';
import { initMatch } from './match-ui.js';
import { initAi } from './ai-ui.js';
import { usableEffects } from './ai-tone.js';
import { saveRecipeImage, saveCueSheetImage } from './image-export.js';
import { cueSheetText } from './cue-sheet.js';
import { initTabs } from './tabs.js';
import { initInspector } from './inspector.js';
import { fitChain, nextSelection, clampSelection } from './editor-layout.js';
import { initSetlists } from './setlist-ui.js';
import { songsFor, withSongs, suggestSongs, entryLabel, entryQuery, MATCH_LABELS, MATCH_HINTS } from './song-tones.js';
import { initPreview } from './preview-ui.js';
import { initLearn } from './learn-ui.js';
import { explainRecipe } from './explain.js';
import { practiceHint, practiceLine } from './practice-tempo.js';
import { askPersistentStorage } from './offline.js';
import { recordDeletion } from './deletions.js';
import { makeBackup, backupCounts, parseBackup, planRestore, applyRestore, describeRestore } from './backup.js';

const PEDAL_KEY = 'b2four.includePedal';
const SELECTED_PEDAL_KEY = 'bassfxgen.pedal';
const USE_RATINGS_KEY = 'b2four.useRatings';
const NEAR_DISTANCE_KEY = 'bassfxgen.nearDistance';
const HIDE_BLOCKED_KEY = 'bassfxgen.libraryHideBlocked';
const NICKNAME_KEY = 'bassfxgen.nickname';
const MODE_KEY = 'bassfxgen.mode';
// The link this tab last put in the address, with the style it was rolled from
// (sessionStorage: kept over a reload, not shared between tabs). Share links
// don't carry the style, so this is how a reload keeps "Funk, seed 42".
const LAST_LINK_KEY = 'bassfxgen.lastLink';
// Phones get the system share sheet (WhatsApp, Messages); elsewhere links are
// copied, also where the browser has a share dialog (desktop Firefox has none).
const shareSheet = typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;
// Phone-sized screens: smaller library cards and folded categories (#58).
// Matches the phone rule in style.css (editor layout #152: the pedals scroll
// sideways, the Create controls fold up, a bottom bar holds Listen and Create).
const narrowScreen = window.matchMedia('(max-width: 959px)');

const els = {
  title: document.getElementById('app-title'),
  recipeTitle: document.getElementById('recipe-title'),
  chain: document.getElementById('chain'),
  editDone: document.getElementById('edit-done'),
  rollPhone: document.getElementById('roll-phone'),
  moreMenu: document.getElementById('more-menu'),
  listenMore: document.getElementById('listen-more'),
  listenNow: document.getElementById('listen-now'),
  pedalName: document.getElementById('pedal-name'),
  pedalSelect: document.getElementById('pedal'),
  styleModeInput: document.querySelector('input[name="mode"][value="style"]'),
  styleModeNote: document.getElementById('style-mode-note'),
  describeModeInput: document.querySelector('input[name="mode"][value="describe"]'),
  describeControls: document.getElementById('describe-controls'),
  describeText: document.getElementById('describe-text'),
  describeExamples: document.getElementById('describe-examples'),
  describeResult: document.getElementById('describe-result'),
  describeSongs: document.getElementById('describe-songs'),
  roll: document.getElementById('roll'),
  createPanel: document.getElementById('panel-create'),
  createSummary: document.getElementById('create-summary'),
  createControls: document.querySelector('[data-piece="create"]'),
  matchSection: document.querySelector('[data-piece="match"]'),
  shareMenu: document.getElementById('share-menu'),
  nearMenu: document.getElementById('near-menu'),
  moreLike: document.getElementById('more-like'),
  lessLike: document.getElementById('less-like'),
  nearBack: document.getElementById('near-back'),
  recipeNotes: document.getElementById('recipe-notes'),
  toneNotes: document.getElementById('tone-notes'),
  seedForm: document.getElementById('seed-form'),
  seedInput: document.getElementById('seed-input'),
  includePedal: document.getElementById('include-pedal'),
  includePedalOption: document.getElementById('include-pedal-option'),
  addons: document.getElementById('addons'),
  addonList: document.getElementById('addon-list'),
  addonAll: document.getElementById('addon-all'),
  recipeSeed: document.getElementById('recipe-seed'),
  why: document.getElementById('why-recipe'),
  whyIntro: document.getElementById('why-intro'),
  whyList: document.getElementById('why-list'),
  whyCaveat: document.getElementById('why-caveat'),
  practiceHint: document.getElementById('practice-hint'),
  copy: document.getElementById('copy'),
  copyLink: document.getElementById('copy-link'),
  practiseTone: document.getElementById('practise-tone'),
  submitGallery: document.getElementById('submit-gallery'),
  saveImage: document.getElementById('save-image'),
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
  backupSave: document.getElementById('backup-save'),
  backupRestore: document.getElementById('backup-restore'),
  backupFile: document.getElementById('backup-file'),
  backupSettings: document.getElementById('backup-settings'),
  backupStatus: document.getElementById('backup-status'),
  importFile: document.getElementById('import-file'),
  like: document.getElementById('like'),
  dislike: document.getElementById('dislike'),
  useRatings: document.getElementById('use-ratings'),
  ratingsCount: document.getElementById('ratings-count'),
  resetRatings: document.getElementById('reset-ratings'),
  ratingsLearned: document.getElementById('ratings-learned'),
  ratingsLearnedList: document.getElementById('ratings-learned-list'),
  editChain: document.getElementById('edit-chain'),
  patchName: document.getElementById('midi-name'),
  patchLevel: document.getElementById('midi-level'),
  nickname: document.getElementById('nickname'),
  patchNotes: document.getElementById('patch-notes'),
  recipeCredit: document.getElementById('recipe-credit'),
  setlistName: document.getElementById('setlist-name'),
  shareSetlist: document.getElementById('share-setlist'),
  setlist: document.getElementById('setlist'),
  setlistTitle: document.getElementById('setlist-title'),
  setlistMeta: document.getElementById('setlist-meta'),
  setlistList: document.getElementById('setlist-list'),
  setlistSave: document.getElementById('setlist-save'),
  setlistSaveGig: document.getElementById('setlist-save-gig'),
  setlistClose: document.getElementById('setlist-close'),
  library: document.getElementById('library'),
  libraryCount: document.getElementById('library-count'),
  librarySearch: document.getElementById('library-search'),
  libraryHide: document.getElementById('library-hide'),
  libraryFilters: document.getElementById('library-filters'),
  libraryList: document.getElementById('library-list'),
  libraryStatus: document.getElementById('library-status'),
  dropDock: document.getElementById('drop-dock'),
};

let pedal = DEFAULT_PEDAL;
let effects = [];
let effectsById = new Map();
let styles = null;      // style templates of the current pedal, null if it has none
let toneWords = null;   // vocabulary for Describe mode (data/tone-words.json), null if it didn't load
let soundsLike = null;  // "Sounds like" presets (data/sounds-like.json), null if they didn't load
let songTones = null;   // songs and bands for Describe (data/song-tones.json, #122), null if they didn't load
const dataCache = new Map(); // pedal id -> { effects, styles }
let looks = { shapes: {}, looks: {} }; // how each effect is drawn (data/looks.json)
let currentRecipe = null;
let nearBack = null;   // the recipe before the last "More like this" (#121)
let favourites = [];
let renamingId = null;      // favourite whose name is being edited
let confirmDeleteId = null; // favourite whose "Delete" was clicked once
let ratings = [];
let confirmReset = false;    // "Reset ratings" was clicked once
let pedalUi = null;          // "Pedal (MIDI)" section, see pedal-ui.js
let matchUi = null;          // "Match from audio" section, see match-ui.js
let aiUi = null;             // "Use my AI" in Describe mode, see ai-ui.js (#166)
let aiAsk = 0;               // counts AI requests, so a late answer can't replace a newer card
let dailyUi = null;          // "Patch of the day" section, see daily-ui.js
let toneLibrary = null;      // researched tones (data/tone-library.json), null if they didn't load
let toneLibraryUi = null;    // the Tones section, see tone-library-ui.js
let soundsLikeUi = null;     // "Sounds like" section, see sounds-like-ui.js
let setlistUi = null;        // gig setlists in the Saved tab, see setlist-ui.js (#126)
let editingChain = false;    // "Edit chain" is on: swap, add, remove and move pedals
let buildOpenedEditing = false; // Build mode turned Edit chain on, so leaving Build turns it off again
let libraryCategory = '';    // category chip picked in the pedal library ('' = all)
let draggedEffect = null;    // library pedal being dragged onto the chain
// Library categories the user opened or closed by hand: category -> open.
// Without an entry, a category is open on wide screens and folded on phones.
const libraryOpen = new Map();
let draggedSlot = null;      // index of a pedal on the board being dragged onto another slot
let pressedOn = null;        // where the last press on a board pedal started
let writtenHash = '';        // the share link this page last put in the address
let linkTimer = null;        // a pending address update (knob turns come in bursts)
let openSetlist = null;      // a setlist opened from a link: { name, author, patches }
let tabs = null;             // sections menu and Pedal side bar (js/tabs.js)
let previewUi = null;        // "Listen" bar on the recipe card, see preview-ui.js
let learnUi = null;          // '?' help for effects and knobs, see learn-ui.js
let learnData = null;        // data/learn.json, also used by "Why this recipe works"
let selectedSlot = 0;        // the pedal the inspector shows (editor layout, #152)
let inspector = null;        // the inspector under the chain, see inspector.js

// 'style' = mode A (style template), 'describe' = from a text description,
// 'random' = mode B (random), 'build' = by hand from the pedal library,
// 'audio' = matched from an audio file (js/match-ui.js).
function currentMode() {
  return document.querySelector('input[name="mode"]:checked').value;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// One effect, drawn as its own pedal (js/pedal-view.js, looks from looks.json).
function renderSlot(slot, index) {
  const li = renderPedal(slot, effectsById.get(slot.effectId), lookFor(slot.effectId, looks), {
    number: index + 1,
    lockable: currentMode() === 'random',
    onLock: () => toggleLock(index),
    onToggle: () => toggleOn(index),
    onChange: (paramName, value) => {
      editValue(index, paramName, value);
      if (index !== selectedSlot) select(index);
      inspector?.focusKnob(paramName);
    },
    onHelp: learnUi ? () => openHelp(index) : null,
  });
  if (editingChain) li.append(renderEditBar(index));
  // "Edit" under each pedal picks the one the inspector shows; arrows move along the chain.
  const pick = el('button', 'pick');
  pick.type = 'button';
  pick.setAttribute('aria-label', `Edit ${slot.name}, slot ${index + 1}`);
  pick.addEventListener('click', () => select(index));
  pick.addEventListener('keydown', (event) => {
    const next = nextSelection(index, currentRecipe.slots.length, event.key);
    if (next === null) return;
    event.preventDefault();
    select(next);
    els.slots.children[next]?.querySelector('.pick')?.focus();
  });
  li.append(pick);
  li.addEventListener('pointerdown', (event) => {
    if (index !== selectedSlot && !event.target.closest('.edit-bar')) select(index);
  });
  makeSlotDraggable(li, index);
  return li;
}

function openHelp(index) {
  const current = currentRecipe.slots[index];
  learnUi?.open(effectsById.get(current.effectId), current.values);
}

// --- Selection and the inspector (editor layout, #152) ---

// Show pedal `index` in the inspector and mark it on the board.
function select(index) {
  if (!currentRecipe?.slots.length) return;
  selectedSlot = clampSelection(index, currentRecipe.slots.length);
  markSelected();
  inspector?.render(currentRecipe, selectedSlot);
  layoutChain();
}

function markSelected() {
  [...els.slots.children].forEach((li, i) => {
    const pick = li.querySelector(':scope > .pick');
    if (!pick) return;
    const on = i === selectedSlot;
    li.classList.toggle('selected', on);
    pick.setAttribute('aria-pressed', String(on));
    pick.textContent = on ? 'Editing' : 'Edit';
  });
}

// A setting changed in the inspector: turn the pedal's own knob to match.
function inspectorChange(index, paramName, value) {
  els.slots.children[index]?.querySelector(`[data-param="${CSS.escape(paramName)}"]`)?.setValue?.(value);
  editValue(index, paramName, value);
}

// Fit the chain to the room it has: every pedal on screen, and when that makes
// them small the selected one stays readable (editor-layout.js fitChain).
// Phones scroll the pedals sideways instead, at one fixed size.
const PHONE_ZOOM = 0.74;
function layoutChain() {
  const row = els.slots;
  const items = [...row.children];
  if (!items.length) return;
  for (const li of items) li.style.zoom = '1';
  let zooms;
  if (narrowScreen.matches) {
    zooms = items.map(() => PHONE_ZOOM);
  } else {
    const box = getComputedStyle(els.chain);
    const style = getComputedStyle(row);
    const gap = parseFloat(style.columnGap) || 0;
    const width = els.chain.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight)
      - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = els.chain.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 4;
    const sizes = items.map((li) => ({ w: li.offsetWidth + gap, h: li.offsetHeight }));
    zooms = fitChain(sizes, width, height, items[selectedSlot]?.classList.contains('empty') ? -1 : selectedSlot);
  }
  items.forEach((li, i) => {
    li.style.zoom = String(zooms[i]);
    // The Edit button keeps its own size whatever the pedal's.
    const pick = li.querySelector(':scope > .pick');
    if (pick) pick.style.zoom = String(1 / zooms[i]);
  });
  if (!narrowScreen.matches) {
    const free = els.chain.clientHeight - row.offsetHeight - 40;
    row.style.marginTop = `${Math.max(0, Math.min(free / 2, 56))}px`;
  } else {
    row.style.marginTop = '';
  }
  const padBottom = parseFloat(getComputedStyle(row).paddingBottom) || 0;
  els.chain.style.setProperty('--mid', `${row.offsetTop + (row.offsetHeight - padBottom) / 2}px`);
}

// --- Dragging pedals between slots on the board ---
// Drop a pedal on another pedal and they change places; drop it on an empty
// slot and it moves to the end of the chain. The pedal itself allows any
// order (manual p. 39), so every swap is allowed.

const GRAB_EXCLUDE = '.knob, button, select, input, .edit-bar';

function makeSlotDraggable(li, index) {
  li.draggable = true;
  li.classList.add('grabbable');
  li.addEventListener('pointerdown', (event) => { pressedOn = event.target; }, true);
  li.addEventListener('dragstart', (event) => {
    // Knobs, switches and the edit bar keep their own dragging and clicks.
    if (pressedOn?.closest?.(GRAB_EXCLUDE)) {
      event.preventDefault();
      return;
    }
    draggedSlot = index;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', currentRecipe.slots[index].name);
    li.classList.add('dragging');
    els.slots.classList.add('reordering');
  });
  li.addEventListener('dragend', endSlotDrag);
  addSlotDropTarget(li, index);
}

function addSlotDropTarget(li, index) {
  li.addEventListener('dragover', (event) => {
    if (draggedSlot === null || draggedSlot === index) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    for (const other of els.slots.querySelectorAll('.swap-target')) if (other !== li) other.classList.remove('swap-target');
    li.classList.add('swap-target');
  });
  li.addEventListener('dragleave', (event) => {
    // relatedTarget is often null while dragging over child elements, so only a
    // real move out clears the mark (dragover on another slot clears it too).
    if (event.relatedTarget && !li.contains(event.relatedTarget)) li.classList.remove('swap-target');
  });
  li.addEventListener('drop', (event) => {
    if (draggedSlot === null) return;
    event.preventDefault();
    event.stopPropagation();
    const from = draggedSlot;
    endSlotDrag();
    const slots = currentRecipe.slots;
    if (index < slots.length) {
      const names = [slots[from].name, slots[index].name];
      changeChain(swapSlots(slots, from, index), index);
      els.status.textContent = `${names[0]} and ${names[1]} changed places.`;
    } else {
      // An empty slot: to the end of the chain.
      const moved = [...slots.filter((_, i) => i !== from), slots[from]];
      changeChain(moved, moved.length - 1);
      els.status.textContent = `${slots[from].name} moved to slot ${moved.length}.`;
    }
  });
}

function endSlotDrag() {
  draggedSlot = null;
  els.slots.classList.remove('reordering');
  for (const item of els.slots.querySelectorAll('.dragging, .swap-target')) {
    item.classList.remove('dragging', 'swap-target');
  }
}

// --- Editing the chain (issue #38) ---

const ICONS = {
  left: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  remove: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

function iconButton(icon, label, onClick, disabled, disabledTitle = label) {
  const button = el('button', 'edit-icon');
  button.type = 'button';
  button.innerHTML = ICONS[icon]; // constant markup
  button.setAttribute('aria-label', label);
  button.title = disabled ? disabledTitle : label;
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

// A menu of effects by category; ones the rules don't allow are greyed out.
function effectSelect(index, label) {
  const select = el('select', 'edit-effect');
  select.setAttribute('aria-label', label);
  if (index === null) select.append(new Option('Add an effect…', '', true, true));
  const groups = effectChoices(effects, currentRecipe.slots, index, effectsById, pedal,
    { includePedal: els.includePedal.checked, installedAddons: installedAddons() });
  for (const { category, effects: list } of groups) {
    const group = el('optgroup');
    group.label = category;
    for (const { effect, ok } of list) {
      const option = new Option(effect.name, effect.id);
      const current = index !== null && currentRecipe.slots[index].effectId === effect.id;
      option.disabled = !ok && !current;
      option.selected = current;
      group.append(option);
    }
    select.append(group);
  }
  // The native menu sits invisibly over a label that can wrap long names.
  const pick = el('span', 'edit-pick');
  const text = index === null ? 'Add an effect…' : currentRecipe.slots[index].name;
  pick.append(el('span', 'edit-pick-text', text.replaceAll('+', '+\u200b')), select);
  pick.insertAdjacentHTML('beforeend', '<svg class="edit-pick-arrow" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>');
  select.addEventListener('change', () => {
    const effect = effectsById.get(select.value);
    if (!effect) return;
    // A new effect starts with random knob values, like a fresh roll.
    const values = randomValues(effect, createRng(randomSeed()));
    const slots = index === null
      ? addEffect(currentRecipe.slots, effect, values, pedal)
      : swapEffect(currentRecipe.slots, index, effect, values);
    changeChain(slots, slots.findIndex((s) => s.effectId === effect.id && !currentRecipe.slots.includes(s)));
  });
  return pick;
}

function renderEditBar(index) {
  const slots = currentRecipe.slots;
  const name = slots[index].name;
  const bar = el('div', 'edit-bar');
  bar.append(
    effectSelect(index, `Effect in slot ${index + 1}`),
    iconButton('left', `Move ${name} earlier in the chain`, () => changeChain(moveSlot(slots, index, -1), index - 1),
      !canMove(slots, index, -1)),
    iconButton('right', `Move ${name} later in the chain`, () => changeChain(moveSlot(slots, index, 1), index + 1),
      !canMove(slots, index, 1)),
    iconButton('remove', `Remove ${name}`, () => changeChain(removeSlot(slots, index), Math.max(0, index - 1)),
      slots.length <= 1 && currentMode() !== 'build', 'A recipe needs at least one effect'),
  );
  return bar;
}

// Put the edited chain on the card and keep keyboard focus near the change.
function changeChain(slots, focusIndex) {
  currentRecipe.slots = slots;
  markEdited();
  render(currentRecipe);
  const target = els.slots.children[Math.max(0, focusIndex)];
  target?.querySelector('.edit-effect')?.focus();
}

function toggleEditChain() {
  editingChain = !editingChain;
  els.editChain.setAttribute('aria-pressed', String(editingChain));
  els.editChain.textContent = editingChain ? 'Done' : 'Edit chain';
  els.editDone.hidden = !editingChain;
  els.moreMenu.open = false;
  els.slots.classList.toggle('editing', editingChain);
  if (currentRecipe) render(currentRecipe);
}

// The footswitch: turn the effect on or off.
// focus: where keyboard focus goes after re-rendering (the pedal's footswitch,
// or the inspector's On button when it was pressed there).
function toggleOn(index, focus = () => els.slots.children[index].querySelector('.footswitch')) {
  const slot = currentRecipe.slots[index];
  slot.off = !slot.off;
  if (!slot.off) delete slot.off;
  selectedSlot = index;
  markEdited();
  render(currentRecipe);
  focus()?.focus();
}

// A knob turned on the recipe card (issue #38). An edited recipe has no seed
// any more (the seed can't recreate it), so it shows as edited and can't be rated.
function editValue(index, paramName, value) {
  const slot = currentRecipe.slots[index];
  const before = { ...slot.values, [paramName]: value };
  // Delay MODE follows TIME, and TIME follows a MODE change (param-grid.js).
  slot.values = linkValues(effectsById.get(slot.effectId), before, paramName);
  for (const [name, v] of Object.entries(slot.values)) {
    if (name !== paramName && v !== before[name]) {
      els.slots.children[index]?.querySelector(`[data-param="${CSS.escape(name)}"]`)?.setValue?.(v);
    }
  }
  inspector?.update(index, slot.values);
  markEdited();
}

function markEdited() {
  // Someone else's recipe, changed here: credit the original as "based on" (#73).
  if (currentRecipe.author) {
    markRemix(currentRecipe, nickname());
    renderCredit(currentRecipe);
  }
  if (!currentRecipe.edited) {
    currentRecipe.edited = true;
    currentRecipe.seed = null;
    renderRecipeMeta(currentRecipe);
    renderRating();
  }
  pedalUi?.refresh();
  previewUi?.refresh();
  updateLink();
}

function recipeOrigin(recipe) {
  if (recipe.built) return recipe.slots.length ? 'built by hand' : 'empty: pick pedals from the library below';
  if (recipe.edited) return 'edited';
  if (recipe.near) return `variation of ${recipe.near.of}, seed ${recipe.seed}`;
  if (recipe.matched) return `matched from ${recipe.matched}`;
  if (recipe.ai) return `made by ${recipe.ai.model || 'your AI'}`;
  if (recipe.tone) return 'tone library';
  if (recipe.preset) return 'sounds-like preset';
  if (recipe.daily) return `patch of the day ${recipe.daily}, seed ${recipe.seed}`;
  return recipe.seed === null ? 'read from the pedal' : `seed ${recipe.seed}`;
}

// The name over the chain: the patch name if it has one, else where it came from.
function recipeTitle(recipe) {
  if (recipe.patchName?.trim()) return recipe.patchName.trim();
  if (recipe.style?.label) return recipe.style.label;
  if (recipe.preset) return 'Sounds like preset';
  if (recipe.daily) return 'Patch of the day';
  if (recipe.matched) return 'Matched from audio';
  if (recipe.ai) return 'From your AI';
  if (recipe.built) return 'Built by hand';
  if (recipe.seed === null && !recipe.edited) return 'From the pedal';
  return currentMode() === 'random' ? 'Random recipe' : 'Recipe';
}

function renderRecipeMeta(recipe) {
  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  const title = recipeTitle(recipe);
  els.recipeTitle.textContent = title;
  const parts = [recipe.style?.label === title ? '' : recipe.style?.label, recipeOrigin(recipe),
    lockedCount ? `${lockedCount} locked` : '', recipe.biased ? 'leaned to ratings' : ''];
  els.recipeSeed.textContent = parts.filter(Boolean).join(', ');
  renderWhy(recipe);
  renderPractice(recipe);
}

// --- "Why this recipe works" (js/explain.js), a tab of the inspector ---

function renderWhy(recipe) {
  els.toneNotes.hidden = !recipe?.tone || !toneLibrary?.tones.some((t) => t.id === recipe.tone);
  if (!recipe?.slots.length) return;
  const tone = toneOf(recipe);
  const why = tone ? {
    intro: `${tone.name}: ${tone.goal}`,
    reasons: tone.slots.map((s, i) => ({ text: `${recipe.slots[i].name}: ${s.why}`, source: 'app' })),
    caveat: 'These reasons are for the tone as researched. The sources are in its tone notes.',
  } : explainRecipe(recipe, { effectsById, pedal, styles, learn: learnData });
  els.whyIntro.textContent = why.intro;
  els.whyList.replaceChildren(...why.reasons.map((r) => el('li', r.source === 'general' ? 'why-general' : '', r.text)));
  els.whyCaveat.textContent = why.caveat;
}

// "On the pedal: tempo 104 BPM · rhythm FUNK1" for style recipes (practice hint).
function currentPracticeLine(recipe = currentRecipe) {
  return recipe?.slots.length ? practiceLine(practiceHint(styles, recipe)) : '';
}

function renderPractice(recipe) {
  const line = currentPracticeLine(recipe);
  els.practiceHint.textContent = line ? `On the pedal: ${line}` : '';
  els.practiceHint.hidden = !line;
}

function lockedSlots() {
  return currentRecipe ? currentRecipe.slots.filter((s) => s.locked) : [];
}

function toggleLock(index, focus = () => els.slots.children[index].querySelector('.lock-toggle')) {
  const slot = currentRecipe.slots[index];
  slot.locked = !slot.locked;
  selectedSlot = index;
  render(currentRecipe);
  // Keep keyboard focus on the same lock button after re-rendering.
  focus()?.focus();
}

// lastFree: on phones the free slots are drawn as one short row ("Slots 4–5 free")
// instead of a tall box each; null draws one box for this slot.
function renderEmptySlot(index, lastFree = null) {
  const li = el('li', lastFree === null ? 'pedal empty' : 'pedal empty compact');
  if (lastFree === null) {
    li.append(el('span', 'slot-no', String(index + 1)), el('span', 'empty-text', 'Empty slot'));
  } else {
    const which = lastFree > index ? `Slots ${index + 1}–${lastFree + 1}` : `Slot ${index + 1}`;
    li.append(el('span', 'empty-text', `${which} free`));
  }
  // While editing, the first empty slot offers new effects (they go to their place in the order).
  // Otherwise an Add button turns editing on (in Build mode the library below adds them).
  if (editingChain && index === currentRecipe.slots.length) {
    li.append(effectSelect(null, 'Add an effect'));
  } else if (index === currentRecipe.slots.length && currentRecipe.slots.length) {
    const add = el('button', 'add-effect', 'Add effect');
    add.type = 'button';
    add.addEventListener('click', () => {
      if (currentMode() === 'build') {
        els.librarySearch.focus();
        return;
      }
      toggleEditChain();
      els.slots.lastElementChild?.querySelector('.edit-effect')?.focus();
    });
    li.append(add);
  }
  addSlotDropTarget(li, index);
  return li;
}

function render(recipe) {
  // "Back to the one before" only goes back from a variation.
  if (!recipe.near && nearBack) {
    nearBack = null;
    els.nearBack.disabled = true;
  }
  const items = [];
  // The G2 Four's 7th slot is only for a pedal effect, so it shows when the expression pedal is on.
  const slotCount = Math.max(recipe.slots.length,
    els.includePedal.checked ? pedal.maxEffects : pedal.maxOtherEffects);
  for (let i = 0; i < slotCount; i++) {
    if (recipe.slots[i]) {
      items.push(renderSlot(recipe.slots[i], i));
    } else {
      // The free slots are one short item ("Slots 4–5 free") with an Add button.
      items.push(renderEmptySlot(i, slotCount - 1));
      break;
    }
  }
  els.slots.replaceChildren(...items);
  markRowEnds(els.slots);
  selectedSlot = clampSelection(selectedSlot, recipe.slots.length);
  markSelected();
  inspector?.render(recipe, recipe.slots.length ? selectedSlot : -1);
  layoutChain();

  renderRecipeMeta(recipe);
  updateRollLabel();
  renderRating();
  const empty = recipe.slots.length === 0;
  els.copy.disabled = empty;
  els.copyLink.disabled = empty;
  els.practiseTone.disabled = empty;
  els.practiseTone.hidden = pedal.instrument !== 'bass';
  els.submitGallery.disabled = empty;
  els.saveImage.disabled = empty;
  els.editChain.disabled = empty;
  els.moreLike.disabled = empty;
  els.lessLike.disabled = empty;
  els.patchName.value = recipe.patchName ?? '';
  els.patchLevel.value = recipe.level ?? '';
  els.patchNotes.value = recipe.notes ?? '';
  renderCredit(recipe);
  els.saveFav.disabled = empty;
  pedalUi?.refresh();
  previewUi?.refresh();
  if (currentMode() === 'build') renderLibrary();
  updateLink();
}

// --- Pedal library (Build mode): pick pedals to build a tone by hand ---

function libraryOptions() {
  return { includePedal: els.includePedal.checked, installedAddons: installedAddons() };
}

// Searching or picking a category chip opens what it finds.
function libraryGroupOpen(category) {
  if (libraryCategory || els.librarySearch.value.trim()) return true;
  return libraryOpen.get(category) ?? !narrowScreen.matches;
}

function renderLibraryFilters() {
  if (!pedal.categoryOrder.includes(libraryCategory)) libraryCategory = '';
  const chip = (category, label) => {
    const button = el('button', 'chip', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(libraryCategory === category));
    button.addEventListener('click', () => {
      libraryCategory = category;
      renderLibraryFilters();
      renderLibrary();
    });
    return button;
  };
  els.libraryFilters.replaceChildren(
    chip('', `All ${effects.length}`),
    ...categoryCounts(effects, pedal).map(({ category, count }) => chip(category, `${category} ${count}`)),
  );
}

function libraryItem({ effect, blocker }) {
  const item = el('li', 'lib-item');
  const inChain = currentRecipe.slots.filter((s) => s.effectId === effect.id).length;
  item.classList.toggle('blocked', Boolean(blocker) && !inChain);
  item.classList.toggle('in-chain', inChain > 0);
  const board = el('ul', 'lib-pedal');
  const slot = { name: effect.name, category: effect.category, values: startValues(effect), locked: false };
  const look = lookFor(effect.id, looks);
  board.append(renderPedal(slot, effect, look));
  board.setAttribute('aria-hidden', 'true');
  item.append(board);
  item.classList.toggle('wide', look.width > 260);
  // On a phone the pedal is too small to read its name, so it is written below.
  item.append(el('span', 'lib-name', effect.name));
  if (inChain) item.append(el('span', 'lib-badge', inChain > 1 ? `In the chain \u00d7${inChain}` : 'In the chain'));
  if (blocker && inChain) {
    // Already there: the badge says enough.
  } else if (blocker) {
    // The reason stands where the button would be; the name is for screen readers.
    const reason = el('span', 'lib-reason', blocker);
    reason.setAttribute('aria-label', `${effect.name}: ${blocker}`);
    item.append(reason);
  } else {
    const add = el('button', 'lib-add', 'Add');
    add.append(el('span', 'lib-add-more', ' to chain'));
    add.type = 'button';
    add.setAttribute('aria-label', `Add ${effect.name} (${effect.category}) to the chain`);
    add.addEventListener('click', () => addFromLibrary(effect));
    item.append(add);
    // Drag it onto the chain (mouse); the button stays for keyboard and touch.
    item.draggable = true;
    item.title = 'Drag onto the chain, or press Add to chain';
    item.addEventListener('dragstart', (event) => {
      draggedEffect = effect;
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/plain', effect.name); // Firefox needs data to start a drag
      event.dataTransfer.setDragImage(board.firstChild, 40, 40);
      item.classList.add('dragging');
      els.slots.classList.add('drop-ready');
      // The chain is often scrolled out of view, so a drop bar shows at the top too.
      const index = addEffect(currentRecipe.slots, effect, startValues(effect), pedal).findIndex((s) => s.effectId === effect.id && !currentRecipe.slots.some((c) => c === s));
      els.dropDock.textContent = `Drop here to add ${effect.name} to the chain (slot ${index + 1})`;
      els.dropDock.hidden = false;
    });
    item.addEventListener('dragend', () => {
      draggedEffect = null;
      item.classList.remove('dragging');
      els.slots.classList.remove('drop-ready', 'drop-over');
      els.dropDock.hidden = true;
    });
  }
  // '?': what the pedal and its knobs do (js/learn-ui.js), next to Add or the reason.
  if (learnUi) {
    const about = el('button', 'lib-help', '?');
    about.type = 'button';
    about.setAttribute('aria-label', `What ${effect.name} and its knobs do`);
    about.title = 'What this pedal and its knobs do';
    about.addEventListener('click', () => learnUi.open(effect));
    const last = item.lastElementChild;
    const row = el('div', 'lib-actions');
    if (last.matches('.lib-add, .lib-reason')) row.append(last);
    row.append(about);
    item.append(row);
  }
  return item;
}

function renderLibrary() {
  if (!currentRecipe) return;
  const groups = libraryGroups(effects, currentRecipe.slots, effectsById, pedal,
    { category: libraryCategory, search: els.librarySearch.value, hideBlocked: els.libraryHide.checked, ...libraryOptions() });
  // Each category folds. A folded one draws its pedals only when it is opened,
  // which keeps redraws quick with 150 pedals.
  const sections = groups.map(({ category, effects: list }) => {
    const section = el('details', 'lib-group');
    const summary = el('summary', 'side-heading', `${category} (${list.length})`);
    const list_ = el('ul', 'lib-grid');
    const fill = () => {
      if (section.open && !list_.childElementCount) list_.append(...list.map(libraryItem));
    };
    summary.addEventListener('click', () => libraryOpen.set(category, !section.open));
    section.addEventListener('toggle', fill);
    section.open = libraryGroupOpen(category);
    fill();
    section.append(summary, list_);
    return section;
  });
  if (!sections.length) sections.push(el('p', 'muted', 'No pedals match.'));
  els.libraryList.replaceChildren(...sections);
  const shown = groups.reduce((n, g) => n + g.effects.length, 0);
  const max = els.includePedal.checked ? pedal.maxEffects : pedal.maxOtherEffects;
  els.libraryCount.textContent = `${shown} ${shown === 1 ? "pedal" : "pedals"} · ${currentRecipe.slots.length} of ${max} in the chain`;
}

function addFromLibrary(effect) {
  const slots = addEffect(currentRecipe.slots, effect, startValues(effect), pedal);
  const index = slots.findIndex((s) => s.effectId === effect.id && !currentRecipe.slots.includes(s));
  currentRecipe.slots = slots;
  markEdited();
  render(currentRecipe);
  els.libraryStatus.textContent = `${effect.name} added to slot ${index + 1}.`;
}

// The chain on the recipe card takes pedals dropped from the library. Where
// they land doesn't matter: each one goes to its place in the chain order.
function initChainDrop() {
  for (const zone of [els.slots, els.dropDock]) {
    zone.addEventListener('dragover', (event) => {
      if (!draggedEffect) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      zone.classList.add('drop-over');
    });
    zone.addEventListener('dragleave', (event) => {
      if (!zone.contains(event.relatedTarget)) zone.classList.remove('drop-over');
    });
    zone.addEventListener('drop', (event) => {
      if (!draggedEffect) return;
      event.preventDefault();
      const effect = draggedEffect;
      draggedEffect = null;
      els.slots.classList.remove('drop-ready', 'drop-over');
      els.dropDock.classList.remove('drop-over');
      els.dropDock.hidden = true;
      addFromLibrary(effect);
    });
  }
}

// Build mode starts from the recipe on the card, so a roll can be finished by
// hand; "Start over" empties the chain.
function startBuild(keep) {
  if (keep && currentRecipe) {
    for (const slot of currentRecipe.slots) slot.locked = false;
  } else {
    currentRecipe = { pedal: pedal.id, seed: null, edited: true, built: true, slots: [] };
  }
  els.seedInput.value = '';
  els.status.textContent = '';
  els.libraryStatus.textContent = '';
  renderLibraryFilters();
  render(currentRecipe);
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

// "Select all" is ticked when every add-on is, and half-ticked when only some are.
function updateAddonAll() {
  const boxes = [...els.addonList.querySelectorAll('input')];
  const ticked = boxes.filter((box) => box.checked).length;
  els.addonAll.checked = boxes.length > 0 && ticked === boxes.length;
  els.addonAll.indeterminate = ticked > 0 && ticked < boxes.length;
}

function selectAllAddons() {
  for (const box of els.addonList.querySelectorAll('input')) box.checked = els.addonAll.checked;
  updateAddonAll();
  saveInstalledAddons();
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
    input.addEventListener('change', () => {
      updateAddonAll();
      saveInstalledAddons();
    });
    label.append(input, ` ${effect.name} (${effect.category})`);
    return label;
  }));
  updateAddonAll();
}

function saveText(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Not saved; the field still works for this visit.
  }
}

function saveFlag(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Not saved; the checkbox still works for this visit.
  }
}

function updateRollLabel() {
  if (currentMode() === 'build') {
    els.roll.textContent = 'Start over';
  } else if (currentMode() === 'describe' && aiUi?.isOn()) {
    els.roll.textContent = els.roll.disabled ? 'Asking your AI…' : 'Ask my AI';
  } else if (currentMode() === 'style' || currentMode() === 'describe') {
    els.roll.textContent = 'Create recipe';
  } else {
    els.roll.textContent = lockedSlots().length ? 'Reroll the others' : 'Roll a new recipe';
  }
  // The phone bottom bar's Create button does the same thing (#152).
  els.rollPhone.textContent = currentMode() === 'build' ? 'Start over' : 'Create';
  els.rollPhone.title = els.roll.textContent;
  els.rollPhone.disabled = els.roll.disabled;
  els.rollPhone.hidden = currentMode() === 'audio';
}

function styleChoice() {
  return { genre: els.genre.value, playingStyle: els.playingStyle.value, tone: els.tone.value };
}

// Weights from ratings, or undefined when the bias is off or nothing is rated
// (then the generator works exactly as without ratings).
// force: lean even when the switch is off ("Less like this").
function currentWeights(force = false) {
  return (force || els.useRatings.checked) && ratings.length ? effectWeights(ratings, effects) : undefined;
}

// Knob leanings from ratings (#120), or undefined like currentWeights.
function currentLean(force = false) {
  if (!(force || els.useRatings.checked) || !ratings.length) return undefined;
  const lean = knobLeanings(ratings, effects);
  return lean.size ? lean : undefined;
}

// Makes a recipe in the current mode. In mode B, locked slots are kept.
// forceLean: lean to the ratings for this roll even if the switch is off.
// askAi: in Describe mode with "Use my AI" on, ask the user's AI (#166). Only
// the user's own actions pass it (Create, Enter, an example), so switching
// modes or pedals never sends a request; those use the word list.
function show(seed, { forceLean = false, askAi = false } = {}) {
  const weights = currentWeights(forceLean);
  const lean = currentLean(forceLean);
  if (currentMode() === 'describe') {
    const text = els.describeText.value.trim();
    if (!text) {
      els.status.textContent = 'Describe the sound first, for example "warm 80s chorus".';
      els.describeText.focus();
      return;
    }
    if (askAi && aiUi?.isOn()) {
      showAiRecipe(text);
      return;
    }
    aiAsk++;
    const { recipe, description } = recipeFromDescription(effects, styles, describeVocab(), seed, text, {
      pedal, weights, lean, includePedal: els.includePedal.checked, installedAddons: installedAddons(),
    });
    currentRecipe = recipe;
    renderDescription(description);
  } else {
    currentRecipe = currentMode() === 'style'
      ? generateFromStyle(effects, styles, seed, styleChoice(), { pedal, weights, lean })
      : generateRandom(effects, seed, {
        pedal, locked: lockedSlots(), includePedal: els.includePedal.checked,
        installedAddons: installedAddons(), weights, lean,
      });
  }
  if (weights) currentRecipe.biased = true;
  render(currentRecipe);
  els.seedInput.value = String(seed);
  els.status.textContent = '';
  pedalUi?.recipeChanged();
}

// Describe mode with the user's own AI (#166). The answer is already checked
// and repaired (ai-tone.js). If the AI fails, the word list makes the recipe
// and the card says why.
async function showAiRecipe(text) {
  const ask = ++aiAsk;
  const askedPedal = pedal;
  const label = aiUi.label();
  els.status.textContent = `Asking ${label}…`;
  els.describeResult.replaceChildren(el('p', 'describe-note', `Asking ${label}…`));
  els.roll.disabled = true;
  updateRollLabel();
  try {
    const usable = usableEffects(effects, pedal, { includePedal: els.includePedal.checked, installedAddons: installedAddons() });
    const result = await aiUi.ask(text, usable, pedal);
    if (ask !== aiAsk || askedPedal !== pedal || currentMode() !== 'describe') return;
    currentRecipe = result.recipe;
    render(currentRecipe);
    els.seedInput.value = '';
    els.status.textContent = `Recipe from ${label} (${result.recipe.ai.model}). Adjust by ear.`;
    renderAiResult(result);
    pedalUi?.recipeChanged();
  } catch (err) {
    if (ask !== aiAsk || askedPedal !== pedal || currentMode() !== 'describe') return;
    show(randomSeed());
    els.status.textContent = `${err.message} This recipe comes from the built-in word list.`;
    els.describeResult.prepend(el('p', 'ai-error', err.message));
  } finally {
    if (ask === aiAsk) {
      els.roll.disabled = false;
      updateRollLabel();
    }
  }
}

// What the AI said about its recipe, and what the app had to fix.
function renderAiResult({ summary, why, fixes }) {
  const parts = [el('h3', '', 'Your AI says')];
  if (summary) parts.push(el('p', 'ai-summary', summary));
  if (why.length) {
    const list = el('ul', 'ai-why');
    for (const { name, text } of why) {
      const li = el('li');
      li.append(el('strong', '', name), `: ${text}`);
      list.append(li);
    }
    parts.push(list);
  }
  if (fixes.length) {
    parts.push(el('p', 'ai-fixes', `Fixed to fit the pedal: ${fixes.slice(0, 6).join('; ')}${fixes.length > 6 ? `; and ${fixes.length - 6} more` : ''}.`));
  }
  els.describeResult.replaceChildren(...parts);
}

// A recipe read from the pedal (pedal-ui.js). It replaces the card like a new
// roll, but is not saved as a favourite unless the user saves it.
function showPedalRecipe(recipe, notes) {
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = '';
  els.favName.value = recipe.patchName ?? '';
  els.status.textContent = notes.length
    ? `Patch "${recipe.patchName}" read from the pedal. ${notes.join('. ')}.`
    : `Patch "${recipe.patchName}" read from the pedal.`;
  showRecipeView();
}

// A recipe matched from an audio clip (match-ui.js). Like a pedal read, it has no seed.
function showMatchedRecipe(recipe, message) {
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = '';
  els.status.textContent = message;
  pedalUi?.recipeChanged();
  showRecipeView({ scroll: narrowScreen.matches });
}

// The patch of the day (daily-ui.js). Its style goes into the Style dropdowns,
// so in Style mode its seed loads the same patch again.
function showDailyRecipe(recipe) {
  currentRecipe = recipe;
  if (styles && recipe.style) {
    els.genre.value = recipe.style.genre;
    els.playingStyle.value = recipe.style.playingStyle;
    els.tone.value = recipe.style.tone;
  }
  render(currentRecipe);
  els.seedInput.value = String(recipe.seed);
  els.favName.value = `Patch of the day ${recipe.daily}`;
  els.status.textContent = `Patch of the day for ${recipe.daily}: the same for everyone with the ${pedal.name} today.`;
  pedalUi?.recipeChanged();
  showRecipeView();
}

// Recipe A from the Listen A/B compare (preview-ui.js), back on the card.
function showComparedRecipe(recipe) {
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = Number.isInteger(recipe.seed) ? String(recipe.seed) : '';
  els.status.textContent = 'Recipe A is back on the card.';
  pedalUi?.recipeChanged();
}

// --- "Sounds like" presets ---

// The same array while the pedal stays (Describe caches on it); borrowed presets
// (MS-60B+ from the B2 FOUR) are built once per pedal.
const presetCache = new Map(); // pedal id -> presets
function currentPresets() {
  if (!presetCache.has(pedal.id)) presetCache.set(pedal.id, presetsFor(soundsLike, pedal, effectsById));
  return presetCache.get(pedal.id);
}

// A "Sounds like" preset (sounds-like-ui.js), opened like a favourite.
function showPresetRecipe(recipe, preset) {
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = '';
  els.favName.value = preset.name;
  els.status.textContent = `"${preset.name}" opened: inspired by ${preset.inspiredBy}. Turn the knobs to taste.`;
  pedalUi?.recipeChanged();
  showRecipeView();
}

// A researched tone (tone-library-ui.js), opened like a favourite. view: false
// changes only the card, so a phone stays on the tone's page while it plays.
function showToneRecipe(recipe, tone, { view = true } = {}) {
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = '';
  els.favName.value = tone.name;
  els.status.textContent = `"${tone.name}" opened from the tone library.${tone.status === 'TESTED' ? '' : ' Not tested on a pedal yet.'}`;
  pedalUi?.recipeChanged();
  if (view) showRecipeView();
}

// The library tone a recipe came from, while it still has that tone's effects.
function toneOf(recipe) {
  const tone = recipe?.tone ? toneLibrary?.tones.find((t) => t.id === recipe.tone) : null;
  const same = tone?.slots.length === recipe?.slots.length && tone.slots.every((s, i) => s.effect === recipe.slots[i].effectId);
  return same ? tone : null;
}

// Saves a tone as a favourite without opening it. Returns the line to show.
function saveToneFavourite(recipe, name) {
  const fav = makeFavourite(recipe, name);
  const same = favourites.find((f) => JSON.stringify(f.recipe) === JSON.stringify(fav.recipe));
  if (same) return `Already in your favourites as "${same.name}".`;
  commitFavourites(addFavourite(favourites, fav), `Saved as favourite: "${fav.name}".`);
  askPersistentStorage();
  return els.favStatus.textContent;
}

// Copies text for the patch of the day section; true if it worked.
async function toClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithTextarea(text);
  }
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

async function copyText(text, done, statusEl = els.status) {
  const ok = await toClipboard(text);
  statusEl.textContent = ok ? done : 'Copy failed. The browser did not allow clipboard access.';
}

// The recipe, its notes and credit, and the link that opens it (#74).
async function copyRecipe() {
  if (!currentRecipe?.slots.length) return;
  writeLink();
  await copyText(shareText(sharedRecipe(), effectsById, pedal, shareUrl(), currentPracticeLine()),
    'Recipe copied to the clipboard, with its share link.');
}

function nickname() {
  return cleanNickname(els.nickname.value);
}

// "Shared by Mia · based on Funk by Leo" under the patch fields.
function renderCredit(recipe) {
  const text = creditLine(recipe);
  els.recipeCredit.textContent = text;
  els.recipeCredit.hidden = !text;
  renderNotes(recipe);
}

// The notes are edited in the Share menu; the card shows them so a link's notes are seen.
function renderNotes(recipe) {
  const notes = recipe?.notes?.trim() ?? '';
  els.recipeNotes.textContent = notes;
  els.recipeNotes.hidden = !notes;
}

// --- Sections menu and Pedal side bar (#89, #124) and the phone layout ---

// After a recipe is opened from any section or the Pedal side bar: phones show
// it (Create, controls folded, side bar closed, since it covers the screen) and
// scroll to it; wider screens always show the card.
function showRecipeView({ scroll = true } = {}) {
  if (narrowScreen.matches) {
    tabs?.show('create');
    tabs?.closePedal();
    foldCreate(true);
  }
  if (scroll) els.slots.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// The one line the folded Create controls show on phones, e.g. "Funk · Fingers · Warm".
function createSummaryText() {
  const picked = (select) => (select.value ? select.selectedOptions[0]?.textContent : '');
  switch (currentMode()) {
    case 'style': return [picked(els.genre), picked(els.playingStyle), picked(els.tone)].filter(Boolean).join(' · ') || 'Style';
    case 'describe': {
      const text = els.describeText.value.trim();
      return text ? `“${text.length > 36 ? `${text.slice(0, 35)}…` : text}”` : 'Describe';
    }
    case 'random': return 'Random';
    case 'build': return 'Build by hand';
    default: return 'Match from audio';
  }
}

// Phones only: fold the Create controls away so the recipe is on the first
// screen; "Change" in the patch bar opens them again. Audio mode never folds:
// its file picker is the whole point.
function foldCreate(fold) {
  const folded = fold && narrowScreen.matches && currentMode() !== 'audio';
  els.createPanel.classList.toggle('folded', folded);
  els.createSummary.hidden = !narrowScreen.matches || currentMode() === 'audio';
  els.createSummary.setAttribute('aria-expanded', String(!folded));
  els.createSummary.textContent = folded ? 'Change' : 'Done';
  els.createSummary.setAttribute('aria-label', folded
    ? `Change how recipes are made (now: ${createSummaryText()})`
    : 'Done: fold the recipe settings away');
}

function closeShareMenu() {
  els.shareMenu.open = false;
}

// --- Share links (#56): the recipe lives in the page address (js/share-link.js) ---

// The recipe as it goes out: someone else's keeps their nickname, your own gets yours.
function sharedRecipe() {
  const author = currentRecipe.author || nickname();
  return author ? { ...currentRecipe, author } : currentRecipe;
}

function shareHash() {
  return currentRecipe?.slots.length ? `#${encodeRecipe(sharedRecipe(), effectsById, pedal)}` : '';
}

// BassPractice (a separate app, same origin) shows exercises that suit a recipe
// link: https://onnihanski.github.io/BassPractice/#tone/v2/<pedal>/...
const BASSPRACTICE_URL = 'https://onnihanski.github.io/BassPractice/';

function pageUrl(hash) {
  return `${location.origin}${location.pathname}${location.search}${hash}`;
}

function shareUrl() {
  return pageUrl(shareHash());
}

// Puts the current recipe in the address without adding a history entry, so a
// reload keeps it. Waits a moment, because Firefox limits how often a page may
// change its address and a knob drag changes it many times a second.
function updateLink() {
  clearTimeout(linkTimer);
  linkTimer = setTimeout(writeLink, 300);
}

function writeLink() {
  clearTimeout(linkTimer);
  linkTimer = null;
  const hash = shareHash();
  if (hash === writtenHash && hash === location.hash) return;
  writtenHash = hash;
  try {
    history.replaceState(history.state, '', hash || `${location.pathname}${location.search}`);
  } catch {
    // The address stays as it was; the recipe card still works.
  }
  try {
    sessionStorage.setItem(LAST_LINK_KEY, JSON.stringify({
      hash, style: currentRecipe?.style ?? null, tone: currentRecipe?.tone,
    }));
  } catch {
    // Not remembered; a reload just shows the recipe without its style name.
  }
}

// After a reload the address holds the link this tab wrote; put back the style
// the recipe was rolled from (and pick it in the menus, so the next roll keeps it).
function restoreStyle(recipe, hash) {
  let last = null;
  try {
    last = JSON.parse(sessionStorage.getItem(LAST_LINK_KEY) ?? 'null');
  } catch {
    return;
  }
  if (last?.hash !== hash) return;
  if (last.tone) recipe.tone = last.tone;
  if (!last.style) return;
  recipe.style = last.style;
  const pick = (select, value) => {
    if ([...select.options].some((o) => o.value === value)) select.value = value;
  };
  pick(els.genre, last.style.genre);
  pick(els.playingStyle, last.style.playingStyle);
  pick(els.tone, last.style.tone);
}

async function copyShareLink() {
  if (!currentRecipe?.slots.length) return;
  closeShareMenu();
  writeLink();
  const name = currentRecipe.patchName?.trim();
  await shareOrCopy(shareUrl(), {
    title: name ? `${name}: ${pedal.name} recipe` : `${pedal.name} recipe`,
    text: currentRecipe.notes?.trim() || `A ${pedal.name} patch`,
  }, 'Share link copied. Anyone who opens it gets this recipe.', els.status);
}

// The system share sheet on phones; elsewhere, or if sharing fails, the link
// is copied. Closing the share sheet without sharing does nothing.
async function shareOrCopy(url, { title, text }, copiedMessage, statusEl) {
  if (shareSheet) {
    try {
      await navigator.share({ title, text, url });
      statusEl.textContent = 'Shared.';
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      // e.g. NotAllowedError: copy instead
    }
  }
  await copyText(url, copiedMessage, statusEl);
}

// Opens the community gallery's "Submit a patch" form on GitHub with this
// recipe's share link and name filled in (#70).
function submitToGallery() {
  if (!currentRecipe?.slots.length) return;
  writeLink();
  const link = `${location.origin}${location.pathname}${location.search}${shareHash()}`;
  window.open(submitUrl({ link, title: currentRecipe.patchName?.trim() ?? '' }), '_blank', 'noopener');
}

// --- Save as image (#68): a PNG of the board to post (js/image-export.js) ---

async function saveImage() {
  if (!currentRecipe?.slots.length || els.saveImage.dataset.busy) return;
  writeLink();
  els.saveImage.dataset.busy = 'true';
  els.status.textContent = 'Drawing the image…';
  try {
    els.status.textContent = await saveRecipeImage({
      recipe: currentRecipe,
      pedal,
      effectsById,
      lookFor: (id) => lookFor(id, looks),
      link: `${location.origin}${location.pathname}${location.search}${shareHash()}`,
      // A name typed for a favourite, or the favourite this recipe came from.
      typedName: els.favName.value.trim() || currentRecipe.favouriteName || '',
    });
  } catch (error) {
    els.status.textContent = `The image could not be made: ${error.message}`;
  } finally {
    delete els.saveImage.dataset.busy;
  }
}

// Opens the recipe in a share link. Returns true if it was opened; false if the
// address holds no link or a bad one (then the status line says why).
async function openLink(hash) {
  const id = linkPedalId(hash);
  if (id === null) return false;
  const kind = linkKind(hash);
  const fail = (reason) => {
    els.status.textContent = `This share link can't be opened: ${reason}.`;
    return false;
  };
  const linkPedal = PEDALS[id];
  if (!linkPedal) return fail(`it is for a pedal this app doesn't know (${id})`);
  if (linkPedal !== pedal) {
    if (!(await usePedal(linkPedal))) return false;
    onModeChange(); // the switch cleared the card; roll one in case the link is bad
  }
  if (kind === 'setlist') {
    tabs?.show('saved', { remember: false });
    return openSetlistLink(hash, fail);
  }
  const { recipe, error } = decodeRecipe(hash, effectsById, pedal);
  if (error) return fail(error);
  restoreStyle(recipe, hash);
  fromGallery(recipe);
  currentRecipe = recipe;
  render(currentRecipe);
  els.seedInput.value = recipe.seed === null ? '' : String(recipe.seed);
  const credit = creditLine(recipe);
  els.status.textContent = `Recipe opened from a share link${credit ? ` (${credit.charAt(0).toLowerCase()}${credit.slice(1)})` : ''}.`;
  pedalUi?.recipeChanged();
  if (narrowScreen.matches) {
    tabs?.show('create', { remember: false });
    foldCreate(true);
  }
  return true;
}

// A patch opened from the community gallery (?gallery=<id>&by=<login>, #70):
// an edit here is then credited as based on that gallery patch. The parameters
// are read once and taken out of the address, so later links don't carry them.
function fromGallery(recipe) {
  const gallery = readGalleryParams(location.search);
  if (!gallery) return;
  recipe.galleryId = gallery.galleryId;
  const author = recipe.author || cleanNickname(gallery.author);
  if (author) recipe.author = author;
  try {
    history.replaceState(history.state, '', `${location.pathname}${withoutGalleryParams(location.search)}${location.hash}`);
  } catch {
    // The address keeps them; the next link opened would be credited the same way.
  }
}

// --- Setlists (#75): all favourites in one link ---

async function openSetlistLink(hash, fail) {
  let result;
  try {
    result = await decodeSetlist(hash, effectsById, pedal);
  } catch {
    result = { error: 'this browser cannot unpack it (it needs CompressionStream)' };
  }
  if (result.error) return fail(result.error);
  openSetlist = result.setlist;
  renderSetlist();
  // Keep the setlist link in the address until a recipe from it is opened,
  // so a reload shows the list again.
  clearTimeout(linkTimer);
  linkTimer = null;
  writtenHash = location.hash;
  const count = countPatches(openSetlist.patches.length);
  els.favStatus.textContent = result.skipped
    ? `Setlist opened: ${count}. ${result.skipped} could not be opened in this version of the app.`
    : `Setlist opened: ${count}.`;
  els.status.textContent = 'A setlist was opened: see Favourites.';
  els.setlist.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}

function countPatches(n) {
  return `${n} ${n === 1 ? 'patch' : 'patches'}`;
}

function renderSetlist() {
  els.setlist.hidden = !openSetlist;
  if (!openSetlist) return;
  els.setlistTitle.textContent = openSetlist.name ? `Setlist: ${openSetlist.name}` : 'Shared setlist';
  els.setlistMeta.textContent = [countPatches(openSetlist.patches.length),
    openSetlist.author ? `shared by ${openSetlist.author}` : ''].filter(Boolean).join(', ');
  els.setlistList.replaceChildren(...openSetlist.patches.map((patch) => {
    const li = el('li');
    const button = el('button', '', patch.name);
    button.type = 'button';
    button.title = 'Open on the recipe card';
    button.addEventListener('click', () => {
      currentRecipe = structuredClone(patch.recipe);
      render(currentRecipe);
      els.seedInput.value = currentRecipe.seed === null ? '' : String(currentRecipe.seed);
      els.status.textContent = `"${patch.name}" opened from the setlist.`;
      pedalUi?.recipeChanged();
      showRecipeView();
    });
    li.append(button);
    if (patch.recipe.notes) li.append(el('span', 'setlist-notes', patch.recipe.notes));
    return li;
  }));
}

function saveSetlist() {
  if (!openSetlist) return;
  const imported = openSetlist.patches.map((patch) => makeFavourite(patch.recipe, patch.name));
  const { list, added, duplicates } = mergeFavourites(favourites, imported);
  const parts = [`Saved ${countFavourites(added)} from the setlist.`];
  if (duplicates) parts.push(`${duplicates} already in the list.`);
  commitFavourites(list, parts.join(' '));
}

async function shareFavourites() {
  if (!favourites.length) return;
  let hash;
  try {
    hash = `#${await encodeSetlist(favourites, effectsById, pedal, { name: els.setlistName.value, author: nickname() })}`;
  } catch {
    els.favStatus.textContent = 'This browser cannot pack a setlist (it needs CompressionStream).';
    return;
  }
  const name = els.setlistName.value.trim();
  const over = favourites.length > MAX_SETLIST ? ` It holds the first ${MAX_SETLIST} favourites.` : '';
  await shareOrCopy(pageUrl(hash), {
    title: name ? `${name}: ${pedal.name} setlist` : `${pedal.name} setlist`,
    text: `${countPatches(Math.min(favourites.length, MAX_SETLIST))} for the ${pedal.name}`,
  }, `Setlist link copied: ${countPatches(Math.min(favourites.length, MAX_SETLIST))}.${over}`, els.favStatus);
}

// --- Describe mode ---

// The vocabulary plus this pedal's "Sounds like" presets, so "big muff" or
// "sansamp" in a description brings in that preset's effects and settings.
// Songs and bands (data/song-tones.json) come on top, so "Blue Monday by New
// Order" brings in that song's words.
function describeVocab() {
  return toneWords && withSongs(withPresets(toneWords, currentPresets()), currentSongs());
}

// This pedal's songs and bands, the same array each time (withSongs caches on it).
let songsCache = { pedal: null, list: [] };
function currentSongs() {
  if (songsCache.pedal !== pedal || songsCache.data !== songTones) {
    songsCache = { pedal, data: songTones, list: songsFor(songTones, pedal) };
  }
  return songsCache.list;
}

// While typing: songs and bands the words seem to be about. Picking one puts
// its full name in the box and creates the recipe.
function renderSongSuggestions() {
  const found = toneWords ? suggestSongs(els.describeText.value, currentSongs()) : [];
  els.describeSongs.hidden = !found.length;
  if (!found.length) {
    els.describeSongs.replaceChildren();
    return;
  }
  const chips = found.map((entry) => {
    const chip = el('button', 'chip song-chip');
    chip.type = 'button';
    chip.append(el('span', 'song-title', entryLabel(entry)), el('span', 'song-player', entry.player));
    chip.addEventListener('click', () => {
      els.describeText.value = entryQuery(entry);
      renderSongSuggestions();
      show(randomSeed(), { askAi: true });
    });
    return chip;
  });
  els.describeSongs.replaceChildren(el('span', 'song-lead', 'Songs:'), ...chips);
}

// Which song or band was recognised, how sure that is, and where it comes from.
function songNotes(songs) {
  return songs.map((entry) => {
    const p = el('p', 'describe-song');
    p.append(el('strong', '', entryLabel(entry)), ` (${entry.player}). `,
      el('span', 'song-match', `${MATCH_LABELS[entry.match]}: `), MATCH_HINTS[entry.match]);
    if (entry.note) p.append(` ${entry.note}`);
    if (entry.source) {
      const a = el('a', '', 'Source');
      a.href = entry.source;
      a.target = '_blank';
      a.rel = 'noopener';
      p.append(' ', a);
    }
    return p;
  });
}

const DESCRIBE_EXAMPLES = [
  'warm 80s chorus', 'growly pick rock, a touch of grit', 'very fuzzy stoner, no reverb',
  'dub reggae with tape echo', 'Flea slap', 'clean jazz, a little more mids', 'Seven Nation Army',
];

// What the description was understood as. description: describeTone's result,
// or recipeFromDescription's (which also says which genre was used and why).
function renderDescription(description) {
  const parts = [];
  if (description.understood.length) {
    const list = el('ul', 'understood');
    for (const { phrase, meaning } of description.understood) {
      const li = el('li');
      li.append(el('span', 'phrase', phrase), el('span', 'meaning', meaning));
      list.append(li);
    }
    parts.push(el('h3', '', 'Understood'), list);
  }
  if (description.genreHow && description.genreHow !== 'named') {
    const genre = styles.genres.find((g) => g.id === description.genre);
    parts.push(el('p', 'describe-note', description.genreHow === 'fits'
      ? `No genre named, so the recipe is built on ${genre.label}, which fits the words.`
      : `No genre named, so the recipe is built on ${genre.label}. Add one (e.g. "funk") to steer it.`));
  }
  parts.push(...songNotes(description.songs ?? []));
  for (const note of description.notes ?? []) parts.push(el('p', 'describe-note', note));
  if (description.unknown.length) {
    parts.push(el('p', 'unknown', `Not understood: ${description.unknown.join(', ')}`));
  }
  els.describeResult.replaceChildren(...parts);
}

// While typing: show what the words mean, without making a recipe yet.
function previewDescription() {
  if (!toneWords || !styles) return;
  // With "Use my AI" on, the word list's reading would only confuse.
  if (aiUi?.isOn()) return;
  const text = els.describeText.value.trim();
  if (!text) {
    els.describeResult.replaceChildren();
    return;
  }
  renderDescription(describeTone(text, describeVocab(), styles));
}

function initDescribe() {
  els.describeExamples.replaceChildren(...DESCRIBE_EXAMPLES.map((text) => {
    const chip = el('button', 'chip', text);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      els.describeText.value = text;
      show(randomSeed(), { askAi: true });
    });
    return chip;
  }));
  els.describeText.addEventListener('input', () => {
    previewDescription();
    renderSongSuggestions();
  });
  els.describeText.addEventListener('keydown', (event) => {
    // Enter creates the recipe; Shift+Enter still makes a new line.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      show(randomSeed(), { askAi: true });
    }
  });
}

function fillSelect(select, items, emptyLabel) {
  const options = items.map((item) => new Option(item.label, item.id));
  if (emptyLabel) options.unshift(new Option(emptyLabel, ''));
  select.replaceChildren(...options);
}

function onModeChange({ initial = false } = {}) {
  const mode = currentMode();
  if (!initial) saveText(MODE_KEY, mode);
  els.styleControls.hidden = mode !== 'style';
  els.describeControls.hidden = mode !== 'describe';
  els.seedForm.hidden = mode === 'build';
  els.library.hidden = mode !== 'build';
  els.matchSection.hidden = mode !== 'audio';
  els.createControls.hidden = mode === 'audio';
  updateRollLabel();
  if (mode === 'build') {
    // Edit chain is on while building, for moving and removing pedals.
    if (!editingChain) { toggleEditChain(); buildOpenedEditing = true; }
    startBuild(true);
    return;
  }
  // Leaving Build: put the chain back to normal (help buttons, locks) unless
  // Edit chain was already on before Build.
  if (buildOpenedEditing && editingChain) toggleEditChain();
  buildOpenedEditing = false;
  // Locks belong to mode B; drop them when switching so they don't come back unexpectedly.
  if (currentRecipe) {
    for (const slot of currentRecipe.slots) slot.locked = false;
  }
  if (mode === 'audio') {
    // The card keeps what it has until a file is matched.
    currentRecipe ??= { pedal: pedal.id, seed: null, edited: true, slots: [] };
    render(currentRecipe);
    return;
  }
  if (mode === 'describe' && !els.describeText.value.trim()) {
    // Nothing to describe yet: keep the card as it is (an empty one after a
    // pedal switch) and wait for words.
    currentRecipe ??= { pedal: pedal.id, seed: null, edited: true, slots: [] };
    render(currentRecipe);
    if (!initial) els.describeText.focus();
    return;
  }
  show(randomSeed());
}

// The mode picked last time, if it is still one of the choices.
function restoreMode() {
  let mode = null;
  try {
    mode = localStorage.getItem(MODE_KEY);
  } catch {
    return;
  }
  const input = [...els.modeInputs].find((i) => i.value === mode);
  if (input && !input.disabled) input.checked = true;
}

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

// --- More like this / Less like this (#121) ---

function nearDistanceName() {
  return els.nearMenu.querySelector('input[name="near-distance"]:checked')?.value ?? 'vary';
}

function initNearDistance() {
  let saved = null;
  try {
    saved = localStorage.getItem(NEAR_DISTANCE_KEY);
  } catch {
    // Not remembered; Vary is the default.
  }
  const input = els.nearMenu.querySelector(`input[name="near-distance"][value="${saved in NEAR_DISTANCES ? saved : 'vary'}"]`);
  if (input) input.checked = true;
  els.nearMenu.addEventListener('change', () => {
    try {
      localStorage.setItem(NEAR_DISTANCE_KEY, nearDistanceName());
    } catch {
      // Not remembered between visits.
    }
  });
}

// A new recipe close to the one on the card. The patch name, level and notes
// stay; someone else's recipe gets credited as "based on", as when edited.
function moreLikeThis() {
  if (!currentRecipe || currentRecipe.slots.length === 0) return;
  const parent = currentRecipe;
  const name = nearDistanceName();
  const lean = currentLean();
  const child = generateNear(effects, parent, randomSeed(), {
    distance: NEAR_DISTANCES[name], pedal, lean, installedAddons: installedAddons(),
  });
  for (const key of ['patchName', 'level', 'notes', 'author', 'galleryId', 'basedOn']) {
    if (parent[key] !== undefined) child[key] = parent[key];
  }
  markRemix(child, nickname());
  if (lean) child.biased = true;
  currentRecipe = child;
  render(currentRecipe);
  els.seedInput.value = '';
  nearBack = parent;
  els.nearBack.disabled = false;
  els.status.textContent = `A variation (${name}) of ${child.near.of}. Try again for another, or Vary > Back to the one before.`;
  els.nearMenu.open = false;
  pedalUi?.recipeChanged();
}

// Back to the recipe before the last "More like this".
function nearGoBack() {
  if (!nearBack) return;
  currentRecipe = nearBack;
  nearBack = null;
  els.nearBack.disabled = true;
  render(currentRecipe);
  els.seedInput.value = currentRecipe.seed !== null && !currentRecipe.near ? String(currentRecipe.seed) : '';
  els.status.textContent = 'Back to the recipe before the variation.';
  els.nearMenu.open = false;
  pedalUi?.recipeChanged();
}

// Dislikes the recipe (when it can be rated) and makes a new one leaning away from it.
function lessLikeThis() {
  if (!currentRecipe) return;
  const rateable = currentRecipe.seed !== null;
  if (rateable && ratingOf(ratings, currentRecipe) !== -1) {
    commitRatings(rateRecipe(ratings, currentRecipe, -1), '');
  }
  els.nearMenu.open = false;
  show(randomSeed(), { forceLean: true });
  if (!els.status.textContent) {
    els.status.textContent = rateable
      ? 'Disliked the last recipe; this one leans away from it.'
      : 'A new recipe leaning to your ratings. (An edited recipe can\'t be rated, so it wasn\'t disliked.)';
  }
}

// --- Ratings ---

function renderRating() {
  const value = currentRecipe ? ratingOf(ratings, currentRecipe) : 0;
  els.like.setAttribute('aria-pressed', String(value === 1));
  els.dislike.setAttribute('aria-pressed', String(value === -1));
  // Ratings are keyed by seed, so an edited recipe or a patch read from the pedal can't be rated.
  els.like.disabled = els.dislike.disabled = !currentRecipe || currentRecipe.seed === null;
}

function renderRatingsBar() {
  const likes = ratings.filter((r) => r.value === 1).length;
  els.ratingsCount.textContent = ratings.length
    ? `${likes} liked, ${ratings.length - likes} disliked`
    : 'No ratings yet';
  els.resetRatings.disabled = ratings.length === 0;
  els.resetRatings.textContent = confirmReset ? 'Confirm reset' : 'Reset ratings';
  els.resetRatings.classList.toggle('danger', confirmReset);
  renderLearned();
}

// "What your ratings changed" (#120): the strongest knob leanings, each with Forget.
function renderLearned() {
  const top = topLeanings(knobLeanings(ratings, effects));
  els.ratingsLearned.hidden = top.length === 0;
  els.ratingsLearnedList.replaceChildren(...top.map((row) => {
    const effect = effectsById.get(row.effectId);
    const param = effect?.params.find((p) => p.name === row.param);
    const li = document.createElement('li');
    const text = document.createElement('span');
    let where = `avoids ${row.disliked} disliked setting${row.disliked === 1 ? '' : 's'}`;
    if (row.centre !== null && param) {
      const value = param.type === 'list' ? row.centre : snapToGrid(param, row.centre);
      where = `${param.type === 'list' ? 'mostly' : 'around'} ${formatValue(param, value)}`;
    }
    const counts = [row.liked ? `${row.liked} liked` : '', row.disliked ? `${row.disliked} disliked` : ''].filter(Boolean).join(', ');
    text.textContent = `${effect?.name ?? row.effectId} ${row.param}: ${where} (${counts})`;
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'small';
    forget.textContent = 'Forget';
    forget.setAttribute('aria-label', `Forget ${effect?.name ?? row.effectId} ${row.param}`);
    forget.addEventListener('click', () => {
      commitRatings(forgetKnob(ratings, row.effectId, row.param), `Rolls no longer lean ${effect?.name ?? row.effectId} ${row.param}.`);
    });
    li.append(text, forget);
    return li;
  }));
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
  const message = next === 1 ? 'Liked. Future rolls lean toward these effects and knob settings.'
    : next === -1 ? 'Disliked. Future rolls use these effects and knob settings less.'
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
  const origin = fav.recipe.edited ? 'edited' : fav.recipe.seed === null ? 'from the pedal' : `seed ${fav.recipe.seed}`;
  return [origin, formatDate(fav.savedAt), chain].filter(Boolean).join(' · ');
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
      if (storage()) recordDeletion(storage(), pedal.id, 'favourite', fav.id);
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
  els.shareSetlist.disabled = favourites.length === 0;
  setlistUi?.favouritesChanged();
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

// A song from a saved setlist (#126) on the recipe card.
function openSetlistSong(recipe, name, title = name) {
  currentRecipe = recipe;
  currentRecipe.favouriteName = name;
  render(currentRecipe);
  els.seedInput.value = currentRecipe.seed === null ? '' : String(currentRecipe.seed);
  els.status.textContent = `"${title}" opened from the setlist.`;
  pedalUi?.recipeChanged();
  showRecipeView();
}

// A saved setlist (#126) as a set1 link: list is favourite-shaped items.
async function shareSetlistLink(list, name, statusEl) {
  let hash;
  try {
    hash = `#${await encodeSetlist(list, effectsById, pedal, { name, author: nickname() })}`;
  } catch {
    statusEl.textContent = 'This browser cannot pack a setlist (it needs CompressionStream).';
    return;
  }
  const count = countPatches(Math.min(list.length, MAX_SETLIST));
  await shareOrCopy(pageUrl(hash), {
    title: name ? `${name}: ${pedal.name} setlist` : `${pedal.name} setlist`,
    text: `${count} for the ${pedal.name}`,
  }, `Setlist link copied: ${count}.`, statusEl);
}

function openFavourite(fav) {
  currentRecipe = favouriteToRecipe(fav);
  currentRecipe.favouriteName = fav.name; // the title of a saved image (#68)
  render(currentRecipe);
  els.seedInput.value = currentRecipe.seed === null ? '' : String(currentRecipe.seed);
  els.status.textContent = `Favourite "${fav.name}" opened.`;
  showRecipeView();
}

function saveCurrent(event) {
  event.preventDefault();
  if (!currentRecipe) return;
  const fav = makeFavourite(currentRecipe, els.favName.value);
  currentRecipe.favouriteName = fav.name;
  els.favName.value = '';
  confirmDeleteId = null;
  commitFavourites(addFavourite(favourites, fav), `Saved as favourite: "${fav.name}".`);
  askPersistentStorage();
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
  els.shareSetlist.addEventListener('click', shareFavourites);
  els.setlistSave.addEventListener('click', saveSetlist);
  els.setlistSaveGig.addEventListener('click', () => {
    if (openSetlist) setlistUi?.saveShared(openSetlist);
  });
  els.setlistClose.addEventListener('click', () => {
    openSetlist = null;
    renderSetlist();
  });
}

// --- Back up everything (#146) ---

const BACKUP_NOTE_KEY = 'bassfxgen.backupNote'; // the restore result, shown after the reload

function backupToFile() {
  const store = storage();
  if (!store) {
    els.backupStatus.textContent = 'This browser does not let the page read its saved data.';
    return;
  }
  const backup = makeBackup(store, Object.values(PEDALS));
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = `bassfxgen-backup-${backup.exportedAt.slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const n = backupCounts(backup);
  els.backupStatus.textContent = `Backed up ${countFavourites(n.favourites)}, ${n.ratings} ratings and ${n.setlists} setlists.`;
}

async function restoreFromFile() {
  const file = els.backupFile.files[0];
  els.backupFile.value = '';
  const store = storage();
  if (!file || !store) return;
  let text;
  try {
    text = await file.text();
  } catch {
    els.backupStatus.textContent = 'Could not read the file.';
    return;
  }
  const { backup, error } = parseBackup(text);
  if (error) {
    els.backupStatus.textContent = `"${file.name}" is not a BassFXGen backup (${error}), so nothing was restored. A favourites file goes in "Import from JSON file" above.`;
    return;
  }
  const pedals = Object.values(PEDALS);
  const effectsByPedal = new Map();
  for (const p of pedals) {
    const { effects: list } = await loadPedalData(p);
    effectsByPedal.set(p.id, new Map(list.map((e) => [e.id, e])));
  }
  const both = els.backupSettings.checked;
  const { writes, summary } = planRestore(store, backup, pedals, effectsByPedal, { settings: both, calibration: both });
  if (!writes.length) {
    els.backupStatus.textContent = describeRestore(summary);
    return;
  }
  if (!applyRestore(store, writes)) {
    els.backupStatus.textContent = 'The browser did not let the page save everything (storage full or blocked). Some items may be restored.';
    return;
  }
  // Reload, so every part of the page (favourites, setlists, settings) shows what was restored.
  try { sessionStorage.setItem(BACKUP_NOTE_KEY, describeRestore(summary)); } catch { /* shown nowhere */ }
  location.reload();
}

function initBackup() {
  els.backupSave.addEventListener('click', backupToFile);
  els.backupRestore.addEventListener('click', () => els.backupFile.click());
  els.backupFile.addEventListener('change', restoreFromFile);
  try {
    const note = sessionStorage.getItem(BACKUP_NOTE_KEY);
    if (note) {
      sessionStorage.removeItem(BACKUP_NOTE_KEY);
      els.backupStatus.textContent = note;
    }
  } catch { /* storage blocked */ }
}

// --- Pedal switch ---

async function loadPedalData(p) {
  if (!dataCache.has(p.id)) {
    const [pedalEffects, pedalStyles] = await Promise.all([
      loadJson(p.effectsPath).then((d) => d.effects),
      p.stylesPath ? loadJson(p.stylesPath) : null,
    ]);
    // A pedal that shares another pedal's templates (MS-60B+ uses the B2's) only
    // gets the choices whose effects it has.
    const byId = new Map(pedalEffects.map((e) => [e.id, e]));
    dataCache.set(p.id, { effects: pedalEffects, styles: stylesForEffects(pedalStyles, byId) });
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
  // A pedal without an expression pedal input (MS-60B+) has no PEDAL effects to offer.
  els.includePedalOption.hidden = !p.pedalEffects;

  // Describe mode builds on the style templates too.
  els.styleModeInput.disabled = !styles;
  els.describeModeInput.disabled = !styles || !toneWords;
  els.styleModeNote.hidden = Boolean(styles);
  if (styles) {
    fillSelect(els.genre, styles.genres);
    fillSelect(els.playingStyle, styles.playingStyles, '(none)');
    fillSelect(els.tone, styles.tones, '(none)');
  } else if (currentMode() === 'style' || currentMode() === 'describe') {
    document.querySelector('input[name="mode"][value="random"]').checked = true;
  }

  renderAddons();
  matchUi?.pedalChanged();
  dailyUi?.pedalChanged();
  soundsLikeUi?.pedalChanged();
  currentRecipe = null; // a recipe for the other pedal doesn't carry over
  loadPedalFavourites();
  setlistUi?.pedalChanged();
  toneLibraryUi?.pedalChanged();
  loadPedalRatings();
  openSetlist = null; // a setlist belongs to its pedal
  renderSetlist();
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

// Rows of pedals change when the window is resized, and with them the cables.
new ResizeObserver(() => markRowEnds(els.slots)).observe(els.slots);

// --- Editor layout (#152): inspector, chain fitting, Listen bar on phones ---

function initEditor() {
  inspector = initInspector({
    effectOf: (slot) => effectsById.get(slot.effectId),
    learn: () => learnData,
    onChange: inspectorChange,
    onToggle: (i) => toggleOn(i, () => document.getElementById('insp-onoff')),
    onLock: (i) => toggleLock(i, () => document.getElementById('insp-lock')),
    onSelect: (i) => select(i),
    onHelp: (i) => openHelp(i),
    phone: () => narrowScreen.matches,
    lockable: () => currentMode() === 'random',
  });
  // Re-fit when the room for the chain changes (window size, side bar, fonts).
  let frame = 0;
  const refit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => currentRecipe && layoutChain());
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(refit).observe(els.chain);
  else window.addEventListener('resize', refit);
  // The inspector's columns depend on its width too.
  let lastWidth = 0;
  window.addEventListener('resize', () => {
    const width = document.getElementById('inspector').clientWidth;
    if (currentRecipe?.slots.length && Math.abs(width - lastWidth) > 40) {
      lastWidth = width;
      inspector.render(currentRecipe, selectedSlot);
    }
  });
  placeListenGroups();
}

// Phones: the Listen bar holds Play, More and Create; the tempo, source and
// drum controls move into More's pop-up. Wider screens show them in the bar.
function placeListenGroups() {
  const groups = [...document.querySelectorAll('.transport .t-group')];
  const pop = els.listenMore.querySelector('.listen-pop');
  if (narrowScreen.matches) pop.prepend(...groups);
  else els.listenMore.before(...groups);
}

async function init() {
  els.addonAll.addEventListener('change', selectAllAddons);
  // Pedal looks are only decoration: without them every effect gets a plain fallback look.
  try {
    looks = await loadJson('data/looks.json');
  } catch {
    // keep the empty looks
  }
  initFavourites();
  initBackup();
  setlistUi = initSetlists({
    getPedal: () => pedal, getEffectsById: () => effectsById, getFavourites: () => favourites,
    openRecipe: openSetlistSong, share: shareSetlistLink,
    copyCueSheet: (setlist, statusEl) => copyText(cueSheetText(setlist, effectsById, pedal), 'Cue sheet copied, with every knob.', statusEl),
    saveCueImage: (setlist) => saveCueSheetImage({ setlist, pedal }),
    getPedalUi: () => pedalUi,
  });
  // Describe mode is optional: without its vocabulary the other modes still work.
  try {
    toneWords = await loadJson('data/tone-words.json');
  } catch {
    toneWords = null;
  }
  // Songs and bands for Describe are optional too.
  try {
    songTones = await loadJson('data/song-tones.json');
  } catch {
    songTones = null;
  }
  initDescribe();
  // "Sounds like" presets are optional too.
  try {
    soundsLike = await loadJson('data/sounds-like.json');
  } catch {
    soundsLike = null;
  }
  // So is the tone library.
  try {
    toneLibrary = await loadJson('data/tone-library.json');
  } catch {
    toneLibrary = null;
  }
  // Help texts for effects and knobs ('?' buttons) are optional as well.
  try {
    learnData = await loadJson('data/learn.json');
    learnUi = initLearn(learnData);
  } catch {
    learnUi = null;
  }
  // A share link in the address picks the pedal; otherwise the remembered one.
  // Falls back to the B2 Four if that pedal's data can't be loaded.
  const first = PEDALS[linkPedalId(location.hash)] ?? loadSelectedPedal();
  const ok = await usePedal(first) || (first !== DEFAULT_PEDAL && await usePedal(DEFAULT_PEDAL));
  if (!ok) {
    els.roll.disabled = true;
    return;
  }
  els.pedalSelect.addEventListener('change', onPedalChange);
  initEditor();
  pedalUi = initPedal(() => currentRecipe, () => effectsById, () => pedal, showPedalRecipe);
  previewUi = initPreview({
    getRecipe: () => currentRecipe, getEffectsById: () => effectsById, getPedal: () => pedal,
    getPractice: () => (currentRecipe?.slots.length ? practiceHint(styles, currentRecipe) : null),
    openRecipe: showComparedRecipe, onPlayChange: () => toneLibraryUi?.playChanged(),
  });
  aiUi = initAi({ onSwitch: updateRollLabel });
  matchUi = initMatch({
    getPedal: () => pedal, getEffects: () => effects, getInstalledAddons: installedAddons, showRecipe: showMatchedRecipe,
  });

  dailyUi = initDaily({
    getPedal: () => pedal, getData: () => ({ effects, effectsById, styles }),
    openRecipe: showDailyRecipe, copy: toClipboard,
  });

  soundsLikeUi = initSoundsLike({
    getPedal: () => pedal, getEffectsById: () => effectsById, getPresets: currentPresets,
    groups: soundsLike?.groups ?? [], openRecipe: showPresetRecipe, copy: toClipboard,
  });

  toneLibraryUi = initToneLibrary({
    getPedal: () => pedal, getEffectsById: () => effectsById, library: toneLibrary, storage,
    getRecipe: () => currentRecipe, openRecipe: showToneRecipe, copy: toClipboard,
    getPreview: () => previewUi, getSetlists: () => setlistUi, saveFavourite: saveToneFavourite,
    keepStorage: askPersistentStorage,
    switchPedal: () => {
      els.pedalSelect.value = toneLibrary.pedal;
      els.pedalSelect.dispatchEvent(new Event('change'));
    },
  });
  els.toneNotes.addEventListener('click', () => {
    const id = currentRecipe?.tone;
    tabs?.show('tones');
    toneLibraryUi.open(id);
  });

  initRatings();

  els.includePedal.checked = loadFlag(PEDAL_KEY, false);
  els.includePedal.addEventListener('change', () => saveFlag(PEDAL_KEY, els.includePedal.checked));

  els.roll.addEventListener('click', () => {
    if (currentMode() === 'build') startBuild(false);
    else show(randomSeed(), { askAi: true });
    foldCreate(true);
  });
  els.createSummary.addEventListener('click', () => {
    if (!els.createPanel.classList.contains('folded')) {
      foldCreate(true);
      return;
    }
    tabs?.show('create');
    foldCreate(false);
    els.createPanel.querySelector('.segmented input:checked')?.focus({ preventScroll: true });
    els.createPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // The phone bar's Create: back to the recipe, then the same as Create recipe.
  els.rollPhone.addEventListener('click', () => {
    if (els.createControls.hidden) return;
    tabs?.show('create');
    els.roll.click();
  });
  // The drop-down menus (Vary, Share, More, Listen's More) close on Escape,
  // on a click anywhere else, and when another one opens.
  const menus = [els.shareMenu, els.nearMenu, els.moreMenu, els.listenMore];
  for (const menu of menus) {
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
    menu.addEventListener('toggle', () => {
      if (menu.open) for (const other of menus) if (other !== menu) other.open = false;
    });
  }
  document.addEventListener('click', (event) => {
    for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  els.moreLike.addEventListener('click', moreLikeThis);
  els.lessLike.addEventListener('click', lessLikeThis);
  els.nearBack.addEventListener('click', nearGoBack);
  initNearDistance();
  els.librarySearch.addEventListener('input', renderLibrary);
  els.libraryHide.checked = loadFlag(HIDE_BLOCKED_KEY, false);
  els.libraryHide.addEventListener('change', () => {
    saveFlag(HIDE_BLOCKED_KEY, els.libraryHide.checked);
    renderLibrary();
  });
  initChainDrop();
  els.includePedal.addEventListener('change', () => currentRecipe && render(currentRecipe));
  els.copy.addEventListener('click', copyRecipe);
  els.copyLink.addEventListener('click', copyShareLink);
  els.practiseTone.addEventListener('click', () => {
    const hash = shareHash();
    if (hash) window.open(`${BASSPRACTICE_URL}#tone/${hash.slice(1)}`, '_blank', 'noopener');
    closeShareMenu();
  });
  els.submitGallery.addEventListener('click', () => {
    closeShareMenu();
    submitToGallery();
  });
  els.saveImage.addEventListener('click', () => {
    closeShareMenu();
    saveImage();
  });
  // Patch name and level belong to the recipe: copied, saved with favourites
  // and sent to the pedal (pedal-ui.js reads the same fields).
  els.patchName.addEventListener('input', () => {
    if (!currentRecipe) return;
    const name = els.patchName.value;
    if (name.trim()) currentRecipe.patchName = name;
    else delete currentRecipe.patchName;
    updateLink();
  });
  els.patchLevel.addEventListener('input', () => {
    if (!currentRecipe) return;
    const level = Number(els.patchLevel.value);
    if (els.patchLevel.value.trim() !== '' && Number.isInteger(level) && level >= 0 && level <= 100) currentRecipe.level = level;
    else delete currentRecipe.level;
    previewUi?.refresh();
    updateLink();
  });
  els.patchNotes.addEventListener('input', () => {
    if (!currentRecipe) return;
    if (els.patchNotes.value.trim()) currentRecipe.notes = els.patchNotes.value;
    else delete currentRecipe.notes;
    renderNotes(currentRecipe);
    updateLink();
  });
  try {
    els.nickname.value = localStorage.getItem(NICKNAME_KEY) ?? '';
  } catch {
    // not remembered; the field still works for this visit
  }
  els.nickname.addEventListener('input', () => {
    saveText(NICKNAME_KEY, els.nickname.value.trim());
    updateLink();
  });
  if (shareSheet) els.copyLink.textContent = 'Share link';
  els.editChain.addEventListener('click', toggleEditChain);
  els.editDone.addEventListener('click', () => {
    toggleEditChain();
    els.slots.querySelector('.pedal.selected > .pick')?.focus();
  });
  // Phones draw the chain and the Listen bar differently (layoutChain, placeListenGroups).
  narrowScreen.addEventListener('change', () => {
    placeListenGroups();
    if (currentRecipe) render(currentRecipe);
    foldCreate(narrowScreen.matches);
  });

  for (const select of [els.genre, els.playingStyle, els.tone]) {
    select.addEventListener('change', () => show(randomSeed()));
  }
  for (const input of els.modeInputs) {
    input.addEventListener('change', () => {
      onModeChange();
      foldCreate(false);
    });
  }
  els.seedForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const seed = Number(els.seedInput.value);
    if (els.seedInput.value === '' || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
      els.status.textContent = `The seed must be a whole number from 0 to ${MAX_SEED}.`;
      return;
    }
    show(seed);
  });

  tabs = initTabs();
  restoreMode();
  onModeChange({ initial: true });
  foldCreate(true);
  // A link pasted into the address bar of an open page only changes the hash.
  window.addEventListener('hashchange', () => {
    if (location.hash !== writtenHash) openLink(location.hash);
  });
  // A reload right after a knob turn keeps that turn.
  window.addEventListener('pagehide', () => linkTimer && writeLink());
  const toneId = readToneParam(location.search);
  const opened = await openLink(location.hash);
  if (toneId) openToneLink(toneId, opened);
}

// A tone's own address (?tone=<id>#v2/...): its page opens with the recipe on the
// card. The parameter is taken out again, so later links don't carry it.
function openToneLink(id, opened) {
  if (opened && pedal.id === toneLibrary?.pedal) {
    currentRecipe.tone = id;
    if (toneOf(currentRecipe)) renderRecipeMeta(currentRecipe);
    else delete currentRecipe.tone;
  }
  if (toneLibraryUi?.open(id, { onCard: !opened })) tabs?.show('tones', { remember: false });
  try {
    history.replaceState(history.state, '', `${location.pathname}${withToneParam(location.search, null)}${location.hash}`);
  } catch {
    // The address keeps it; a reload opens the same tone.
  }
}

init();
