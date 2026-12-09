// Patch librarian page (librarian.html, #98): opens a backup file and shows
// every slot by bank. Read-only: this page sends nothing to the pedal.

import {
  readBackup, effectLookup, nameEffect, groupByBank, filterSlots, backupStats, slotRecipe, slotLink, backupFileName,
  diffBackups, diffCounts, orderByDate,
} from './librarian.js';
import { connectPedal, downloadAllPatches, midiSupported, formatLogLine } from './midi.js';
import { makeBackup } from './zoom-patch.js';
import { askPersistentStorage } from './offline.js';
import { loadFavourites, saveFavourites, addFavourite, makeFavourite, defaultName } from './favourites.js';

const $ = (id) => document.getElementById(id);
const els = {
  file: $('lib-file'), status: $('lib-status'), main: $('lib-main'),
  search: $('lib-search'), category: $('lib-category'), show: $('lib-show'), count: $('lib-count'),
  banks: $('lib-banks'), slots: $('lib-slots'), detail: $('lib-detail'),
  compareFile: $('lib-compare-file'), comparePedal: $('lib-compare-pedal'), compareStop: $('lib-compare-stop'),
  compareStatus: $('lib-compare-status'), changedOption: document.querySelector('#lib-show option[value="changed"]'),
  read: $('lib-read'), save: $('lib-save'), logBox: $('lib-log-box'), log: $('lib-log'), copyLog: $('lib-copy-log'),
};

const state = {
  backup: null, effects: [], midiMap: null, lookup: new Map(),
  bank: null, // null = all banks
  selected: null, // slot number
  json: null, // the backup as read from the pedal, for "Save as backup file"
  busy: false,
  changes: null, // Map slot number -> { kind, text } while comparing (#100)
};

const KIND_LABELS = {
  new: 'New', emptied: 'Emptied', moved: 'Moved', copied: 'Copied', renamed: 'Renamed', effects: 'Effects changed',
  knobs: 'Knobs changed', other: 'Changed', unreadable: 'Can’t compare',
};
const logLines = [];

const dataCache = new Map();
async function loadJson(path) {
  if (!dataCache.has(path)) {
    dataCache.set(path, fetch(path).then((r) => {
      if (!r.ok) throw new Error(`could not load ${path}`);
      return r.json();
    }));
  }
  return dataCache.get(path);
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function chip(effect) {
  const classes = ['chip', effect.on ? '' : 'off', effect.known ? '' : 'unknown'].filter(Boolean).join(' ');
  return el('span', { class: classes, title: effect.category ?? 'Effect not in this app’s data', text: effect.name });
}

const slotLabel = (slot) => (slot.error ? 'Unreadable' : slot.empty ? 'Empty' : slot.name || '(no name)');

function changeBadge(number) {
  const change = state.changes?.get(number);
  if (!change || change.kind === 'same') return null;
  return el('span', { class: `badge k-${change.kind}`, text: KIND_LABELS[change.kind] ?? 'Changed' });
}

function slotButton(slot) {
  const chain = el('span', { class: 'chain' }, ...slot.effects.map((e) => chip(nameEffect(e, state.lookup))));
  const button = el('button', {
    type: 'button', class: `lib-slot${slot.empty || slot.error ? ' empty' : ''}`,
    'aria-pressed': String(slot.number === state.selected), 'data-number': slot.number,
  }, el('span', { class: 'num', text: String(slot.number).padStart(3, '0') }),
  el('span', { class: 'name-line' }, el('span', { class: 'name', text: slotLabel(slot) }), changeBadge(slot.number)), chain);
  return el('li', {}, button);
}

function renderBanks() {
  const { backup } = state;
  const banks = groupByBank(backup.slots, backup.patchesPerBank);
  const allButton = el('button', { type: 'button', 'data-bank': 'all', 'aria-current': String(state.bank === null) },
    el('span', { text: 'All banks' }), el('span', { class: 'used', text: `${backupStats(backup.slots).used}` }));
  els.banks.replaceChildren(el('li', {}, allButton), ...banks.map((b) => el('li', {}, el('button', {
    type: 'button', 'data-bank': String(b.bank), 'aria-current': String(state.bank === b.bank),
    title: `Slots ${b.first}–${b.last}: ${b.used} used`,
  }, el('span', { text: `Bank ${b.bank + 1}` }), el('span', { class: 'used', text: `${b.used}/${b.slots.length}` })))));
}

function renderSlots() {
  const { backup } = state;
  const filter = { text: els.search.value, category: els.category.value, show: els.show.value };
  const inBank = state.bank === null ? backup.slots
    : backup.slots.filter((s) => Math.floor((s.number - 1) / backup.patchesPerBank) === state.bank);
  const changedOnly = filter.show === 'changed';
  const pool = changedOnly ? inBank.filter((s) => (state.changes?.get(s.number)?.kind ?? 'same') !== 'same') : inBank;
  const found = filterSlots(pool, changedOnly ? { ...filter, show: 'all' } : filter, state.lookup);
  const items = [];
  for (const group of groupByBank(found, backup.patchesPerBank)) {
    if (state.bank === null) items.push(el('li', { class: 'lib-bank-head', text: `Bank ${group.bank + 1} · ${group.first}–${group.last}` }));
    items.push(...group.slots.map(slotButton));
  }
  if (found.length === 0) items.push(el('li', { class: 'hint', text: 'No slots match.' }));
  els.slots.replaceChildren(...items);
  const where = state.bank === null ? '' : ` in bank ${state.bank + 1}`;
  els.count.textContent = `${found.length} of ${inBank.length} slots${where}`;
}

function formatValue(value) {
  return typeof value === 'number' ? String(value) : String(value ?? '');
}

function renderDetail() {
  const { backup } = state;
  const slot = backup.slots.find((s) => s.number === state.selected);
  if (!slot) {
    els.detail.replaceChildren(el('p', { class: 'hint', text: 'Pick a slot to see its effects and knobs.' }));
    return;
  }
  const bank = Math.floor((slot.number - 1) / backup.patchesPerBank) + 1;
  const parts = [
    el('h3', { text: slotLabel(slot) }),
    el('p', { class: 'meta', text: `Slot ${slot.number} · bank ${bank}, patch ${slot.program + 1}` }),
  ];
  const change = state.changes?.get(slot.number);
  if (change) parts.push(el('p', { class: 'lib-change', text: change.kind === 'same' ? 'No change since the older backup.' : change.text }));
  if (slot.error) {
    parts.push(el('p', { class: 'lib-notes', text: `This slot could not be read: ${slot.error}. Its data is still in the backup file.` }));
  } else if (slot.empty) {
    parts.push(el('p', { class: 'hint', text: 'An empty slot: no effects.' }));
  } else {
    const result = slotRecipe(slot, state.effects, state.midiMap, backup.profile?.id);
    if (result?.recipe.slots.length) parts.push(slotActions(slot, result.recipe));
    const byPosition = new Map();
    if (result) {
      // patchToRecipe keeps the pedal's order but drops unknown effects: match them up by name order.
      const known = slot.effects.map((e) => nameEffect(e, state.lookup)).filter((e) => e.known);
      known.forEach((e, i) => byPosition.set(e.position, result.recipe.slots[i]));
    }
    for (const raw of slot.effects) {
      const effect = nameEffect(raw, state.lookup);
      const recipeSlot = byPosition.get(raw.position);
      const head = el('h4', {}, el('span', { text: effect.name }),
        el('small', { text: [effect.category ?? 'Unknown effect', effect.on ? null : 'off'].filter(Boolean).join(' · ') }));
      const body = recipeSlot
        ? el('dl', { class: 'lib-knobs' }, ...Object.entries(recipeSlot.values)
          .map(([name, value]) => el('div', {}, el('dt', { text: name }), el('dd', { text: formatValue(value) }))))
        : el('p', { class: 'lib-notes', text: state.midiMap
          ? 'This effect is not in the app’s data (maybe an add-on), so its knobs can’t be shown.'
          : `Knob values can’t be shown for the ${backup.profile?.name ?? 'pedal'} yet: the app has no MIDI data for it.` });
      parts.push(el('div', { class: 'lib-effect' }, head, body));
    }
    if (result?.notes.length) {
      parts.push(el('p', { class: 'lib-notes', text: `Rounded or left out: ${result.notes.join('; ')}.` }));
    }
  }
  els.detail.replaceChildren(...parts);
}

// Open in the generator, copy its link, or keep it as a favourite (#99).
function slotActions(slot, recipe) {
  const pedal = state.backup.profile;
  const effectsById = new Map(state.effects.map((e) => [e.id, e]));
  const link = slotLink(recipe, effectsById, pedal, location.href);
  const open = el('a', { class: 'button', href: link, text: 'Open in generator' });
  const copy = el('button', { type: 'button', text: 'Copy link' });
  const favourite = el('button', { type: 'button', text: 'Add to favourites' });
  const note = el('p', { class: 'lib-notes', role: 'status' });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      note.textContent = 'Link copied.';
    } catch {
      note.textContent = `Copy failed. The link: ${link}`;
    }
  });
  favourite.addEventListener('click', () => {
    try {
      const { favourites, ok } = loadFavourites(localStorage, pedal);
      if (!ok) throw new Error('the saved favourites could not be read, so they were left as they are');
      const name = slot.name.trim() || defaultName(recipe);
      if (!saveFavourites(localStorage, addFavourite(favourites, makeFavourite(recipe, name)), pedal)) {
        throw new Error('this browser did not let the page save it');
      }
      note.textContent = `Added "${name}" to your ${pedal.name} favourites. Reload the generator to see it.`;
      favourite.disabled = true;
      askPersistentStorage();
    } catch (err) {
      note.textContent = `Could not save the favourite: ${err.message}`;
    }
  });
  return el('div', {}, el('div', { class: 'lib-actions' }, open, copy, favourite), note);
}

function renderCategories() {
  const categories = [...new Set(state.effects.map((e) => e.category))];
  els.category.replaceChildren(el('option', { value: '', text: 'Any' }), ...categories.map((c) => el('option', { value: c, text: c })));
}

async function openBackup(file) {
  els.status.textContent = `Opening ${file.name}…`;
  let json;
  try {
    json = JSON.parse(await file.text());
  } catch {
    els.status.textContent = `${file.name} is not a JSON file.`;
    return;
  }
  state.json = null;
  els.save.hidden = true;
  await showBackup(json);
}

async function showBackup(json, source = 'backup') {
  try {
    const backup = readBackup(json);
    const profile = backup.profile;
    state.effects = profile ? (await loadJson(profile.effectsPath)).effects : [];
    state.midiMap = profile?.midiPath ? (await loadJson(profile.midiPath)).effects : null;
    state.lookup = effectLookup(state.effects, state.midiMap);
    state.backup = backup;
    stopComparing(false);
    state.bank = null;
    state.selected = null;
    const stats = backupStats(backup.slots);
    const day = backup.createdAt ? new Date(backup.createdAt).toLocaleString() : 'unknown date';
    const pedal = profile?.name ?? (backup.pedalName || 'unknown pedal');
    const extra = [
      stats.unreadable ? `${stats.unreadable} unreadable` : null,
      profile ? null : 'this pedal is not supported, so effects show as IDs',
    ].filter(Boolean).join(', ');
    els.status.textContent = `${pedal} ${source} from ${day}${backup.firmware ? ` (firmware ${backup.firmware})` : ''}: `
      + `${stats.used} used, ${stats.empty} empty${extra ? `, ${extra}` : ''}.`;
    renderCategories();
    renderBanks();
    renderSlots();
    renderDetail();
    els.main.hidden = false;
    updateButtons();
  } catch (err) {
    els.status.textContent = err.message;
  }
}

// --- Read all slots from the pedal (#99): the same messages as "Back up all patches" ---

function log(direction, bytes, note) {
  logLines.push(formatLogLine(direction, bytes, note));
  if (logLines.length > 2000) logLines.splice(0, logLines.length - 2000);
  els.log.textContent = logLines.slice(-200).join('\n');
  els.logBox.hidden = false;
}

// Reads every slot; returns the backup JSON (as from "Back up all patches") or null.
async function readPedalBackup(statusEl) {
  if (state.busy) return null;
  state.busy = true;
  updateButtons();
  statusEl.textContent = 'Connecting…';
  let connection = null;
  try {
    const result = await connectPedal(log);
    connection = result.connection;
    const { identity } = result;
    if (!identity.pedal) throw new Error('A device answered, but it is not a pedal this page knows.');
    const { info, patches, failed } = await downloadAllPatches(connection, (done, total) => {
      statusEl.textContent = `Reading… ${done}/${total}`;
    });
    if (failed.length) {
      log('info', null, `Not read: ${failed.join(', ')}`);
    }
    const json = makeBackup({
      pedalName: identity.pedal.name, firmware: identity.version, patchesPerBank: info.patchesPerBank, patches,
    });
    return { json, failed };
  } catch (err) {
    statusEl.textContent = `Reading failed: ${err.message}`;
    log('info', null, `Error: ${err.message}`);
    return null;
  } finally {
    connection?.close();
    state.busy = false;
    updateButtons();
  }
}

const failedText = (failed) => (failed.length
  ? ` Not read: ${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ' …' : ''}. Copy the MIDI log and share it.` : '');

async function readFromPedal() {
  const result = await readPedalBackup(els.status);
  if (!result) return;
  state.json = result.json;
  els.save.hidden = false;
  await showBackup(JSON.parse(JSON.stringify(result.json)), 'read just now');
  els.status.textContent += failedText(result.failed);
}

function updateButtons() {
  els.read.disabled = state.busy || !midiSupported();
  els.comparePedal.disabled = state.busy || !midiSupported() || !state.backup;
}

// --- Compare (#100) ---

function stopComparing(render = true) {
  state.changes = null;
  els.compareStop.hidden = true;
  els.compareStatus.textContent = '';
  els.changedOption.hidden = true;
  if (els.show.value === 'changed') els.show.value = 'all';
  if (render && state.backup) {
    renderSlots();
    renderDetail();
  }
}

function compareWith(json, label) {
  let other;
  try {
    other = readBackup(json);
  } catch (err) {
    els.compareStatus.textContent = err.message;
    return;
  }
  if (other.pedalName !== state.backup.pedalName) {
    els.compareStatus.textContent = `That backup is from another pedal (${other.pedalName || 'unknown'}).`;
    return;
  }
  const [before, after] = orderByDate(other, state.backup);
  const diff = diffBackups(before, after, {
    lookup: state.lookup, effects: state.effects, midiMap: state.midiMap, pedalId: state.backup.profile?.id,
  });
  state.changes = new Map(diff.map((d) => [d.number, d]));
  const counts = diffCounts(diff);
  const changed = diff.length - (counts.same ?? 0);
  const parts = Object.entries(counts).filter(([k]) => k !== 'same')
    .map(([k, n]) => `${KIND_LABELS[k] ?? k} ${n}`);
  const direction = before === other ? `since ${label}` : `in ${label}, which is newer than the open backup`;
  els.compareStatus.textContent = changed === 0
    ? `No changes ${direction}.`
    : `${changed} slot${changed === 1 ? '' : 's'} changed ${direction}: ${parts.join(', ')}.`;
  els.compareStop.hidden = false;
  els.changedOption.hidden = false;
  if (changed > 0) els.show.value = 'changed';
  renderSlots();
  renderDetail();
}

const dateLabel = (json) => (json.createdAt ? new Date(json.createdAt).toLocaleString() : 'an unknown date');

els.compareFile.addEventListener('change', async () => {
  const file = els.compareFile.files[0];
  if (!file || !state.backup) return;
  els.compareFile.value = '';
  try {
    const json = JSON.parse(await file.text());
    compareWith(json, `the backup from ${dateLabel(json)}`);
  } catch {
    els.compareStatus.textContent = `${file.name} is not a JSON file.`;
  }
});

els.comparePedal.addEventListener('click', async () => {
  const result = await readPedalBackup(els.compareStatus);
  if (!result) return;
  compareWith(JSON.parse(JSON.stringify(result.json)), 'the pedal now');
  els.compareStatus.textContent += failedText(result.failed);
});

els.compareStop.addEventListener('click', () => stopComparing());

function saveBackupFile() {
  if (!state.json) return;
  const blob = new Blob([JSON.stringify(state.json, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: backupFileName(state.json.pedal, state.json.createdAt) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

updateButtons();
if (!midiSupported()) $('lib-midi-hint').textContent = 'This browser has no Web MIDI, so the pedal can’t be read here. Open a backup file instead.';
els.read.addEventListener('click', readFromPedal);
els.save.addEventListener('click', saveBackupFile);
els.copyLog.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(logLines.join('\n'));
    els.status.textContent = 'MIDI log copied.';
  } catch {
    els.status.textContent = 'Copy failed. Select the log text and copy it by hand.';
  }
});

els.file.addEventListener('change', () => {
  if (els.file.files[0]) openBackup(els.file.files[0]);
});

for (const input of [els.search, els.category, els.show]) {
  input.addEventListener(input === els.search ? 'input' : 'change', () => state.backup && renderSlots());
}

els.banks.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-bank]');
  if (!button) return;
  state.bank = button.dataset.bank === 'all' ? null : Number(button.dataset.bank);
  renderBanks();
  renderSlots();
});

els.slots.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-number]');
  if (!button) return;
  state.selected = Number(button.dataset.number);
  for (const b of els.slots.querySelectorAll('button[data-number]')) b.setAttribute('aria-pressed', String(b === button));
  renderDetail();
  if (matchMedia('(max-width: 900px)').matches) els.detail.scrollIntoView({ block: 'start' });
});

// Drop a backup file anywhere on the page.
document.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault();
    document.body.classList.add('dragging');
  }
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dragging');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  const file = event.dataTransfer?.files[0];
  if (file) openBackup(file);
});
