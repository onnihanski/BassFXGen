// UI for the "Pedal (MIDI)" section: connect, send the recipe, show the MIDI log.
// Experimental: the Zoom protocol is reverse engineered (see zoom-sysex.js).

import {
  connectPedal, sendMessages, readCurrentPatch, downloadAllPatches, formatLogLine, midiSupported,
} from './midi.js';
import { parseCurrentPatchDump, parsePTCF, patchToRecipe, makeBackup } from './zoom-patch.js';
import { recipeToMessages, checkPatchName, toHex } from './zoom-sysex.js';

const MAX_LOG_LINES = 500;

const els = {
  connect: document.getElementById('midi-connect'),
  device: document.getElementById('midi-device'),
  confirm: document.getElementById('midi-confirm'),
  send: document.getElementById('midi-send'),
  read: document.getElementById('midi-read'),
  backup: document.getElementById('midi-backup'),
  audition: document.getElementById('midi-audition'),
  name: document.getElementById('midi-name'),
  level: document.getElementById('midi-level'),
  status: document.getElementById('midi-status'),
  log: document.getElementById('midi-log'),
  copyLog: document.getElementById('midi-copy-log'),
};

let connection = null;
let firmware = '';
const midiMaps = new Map(); // midiPath -> effects
let busy = false;
const logLines = [];

function log(direction, bytes, note) {
  logLines.push(formatLogLine(direction, bytes, note));
  if (logLines.length > MAX_LOG_LINES) logLines.splice(0, logLines.length - MAX_LOG_LINES);
  els.log.textContent = logLines.join('\n');
  els.log.scrollTop = els.log.scrollHeight;
}

function updateButtons(getRecipe) {
  els.connect.disabled = busy || !midiSupported();
  els.send.disabled = busy || !connection || !connection.pedal || !els.confirm.checked || !getRecipe();
  els.read.disabled = busy || !connection || !connection.pedal;
  els.backup.disabled = els.read.disabled;
}

async function onConnect(getRecipe) {
  busy = true;
  updateButtons(getRecipe);
  els.status.textContent = 'Connecting…';
  if (connection) connection.close();
  connection = null;
  try {
    const result = await connectPedal(log);
    connection = result.connection;
    const { identity } = result;
    firmware = identity.version;
    if (identity.pedal) {
      els.device.textContent = `${identity.pedal.name}, firmware ${identity.version}`;
      els.status.textContent = 'Pedal connected.';
    } else {
      els.device.textContent = `Unknown device (family ${toHex(identity.family)}, model ${toHex(identity.model)})`;
      els.status.textContent = 'A device answered, but it is not a pedal this page knows. Sending is off.';
    }
  } catch (err) {
    els.device.textContent = '';
    els.status.textContent = err.message;
  }
  busy = false;
  updateButtons(getRecipe);
}

async function loadMidiMap(path) {
  if (!midiMaps.has(path)) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    midiMaps.set(path, (await response.json()).effects);
  }
  return midiMaps.get(path);
}

// The name and level fields: { name?, level? } (empty = keep), or { error }.
function nameAndLevel(pedal) {
  const result = {};
  const name = els.name.value;
  if (name.trim() !== '') {
    const error = checkPatchName(name, pedal.nameLength);
    if (error) return { error };
    result.name = name;
    result.nameLength = pedal.nameLength;
  }
  const levelText = els.level.value.trim();
  if (levelText !== '') {
    const level = Number(levelText);
    if (!Number.isInteger(level) || level < 0 || level > pedal.maxLevel) {
      return { error: `The patch level must be a whole number from 0 to ${pedal.maxLevel}.` };
    }
    result.level = level;
  }
  return result;
}

// null if the selected pedal profile can talk to the connected pedal, otherwise the reason.
function profileProblem(profile) {
  if (!profile.midiPath) return `MIDI for the ${profile.name} is not possible yet. It works for the B2 Four.`;
  if (connection.pedal.name !== profile.midiName) {
    return `The page is set to the ${profile.name}, but the connected pedal is a ${connection.pedal.name}.`;
  }
  return null;
}

async function onSend(getRecipe, effectsById, profile, recipe = getRecipe()) {
  if (!recipe || !connection?.pedal) return;
  const problem = profileProblem(profile);
  if (problem) {
    els.status.textContent = problem;
    return;
  }
  const extras = nameAndLevel(connection.pedal);
  if (extras.error) {
    els.status.textContent = extras.error;
    return;
  }
  busy = true;
  updateButtons(getRecipe);
  try {
    const map = await loadMidiMap(profile.midiPath);
    const messages = recipeToMessages(recipe, effectsById, map, connection.pedal.deviceId,
      { ...extras, clearSlotsUpTo: connection.pedal.maxEffects });
    log('info', null, `Sending recipe (seed ${recipe.seed}), ${messages.length} messages`);
    const result = await sendMessages(connection, messages, (done, total) => {
      els.status.textContent = `Sending… ${done}/${total}`;
    });
    const same = result.unchanged.length
      ? ` ${result.unchanged.length === 1 ? '1 value was' : `${result.unchanged.length} values were`} already set on the pedal.`
      : '';
    els.status.textContent = result.failed.length === 0
      ? `Sent ${result.sent} messages.${same} Check the patch on the pedal.`
      : `Sent, but the pedal did not answer ${result.failed.length} of ${result.sent} messages ` +
        `(first: ${result.failed[0]}). Copy the MIDI log and share it.`;
    if (result.unchanged.length) log('info', null, `No echo (value already set): ${result.unchanged.join('; ')}`);
  } catch (err) {
    els.status.textContent = `Sending failed: ${err.message}`;
    log('info', null, `Error: ${err.message}`);
  }
  busy = false;
  updateButtons(getRecipe);
  if (auditionQueued) {
    auditionQueued = false;
    onSend(getRecipe, effectsById, profile);
  }
}

// Audition: send each newly rolled recipe right away. While a send is running,
// only the newest roll is queued, so quick rolls don't pile up.
let auditionQueued = false;
function onRecipeChanged(getRecipe, effectsById, profile) {
  const recipe = getRecipe();
  if (!els.audition.checked || !els.confirm.checked || !connection?.pedal || !recipe) return;
  if (recipe.seed === null) return; // read from the pedal: it is already there
  if (busy) {
    auditionQueued = true;
    return;
  }
  onSend(getRecipe, effectsById, profile);
}

async function onRead(getRecipe, effects, profile, onRecipe) {
  if (!connection?.pedal) return;
  const problem = profileProblem(profile);
  if (problem) {
    els.status.textContent = problem;
    return;
  }
  busy = true;
  updateButtons(getRecipe);
  els.status.textContent = 'Reading the current patch…';
  try {
    const map = await loadMidiMap(profile.midiPath);
    const dump = await readCurrentPatch(connection);
    if (!dump) throw new Error('the pedal did not send the patch');
    const parsed = parseCurrentPatchDump(dump);
    if (!parsed) throw new Error('the patch data was not in the expected format');
    if (!parsed.checksumOk) throw new Error('the patch data was damaged on the way (checksum)');
    const { recipe, notes } = patchToRecipe(parsePTCF(parsed.data), effects, map, profile.id);
    if (recipe.slots.length === 0) throw new Error('the patch has no effects this page knows');
    els.name.value = recipe.patchName;
    onRecipe(recipe, notes);
    els.status.textContent = `Read "${recipe.patchName}" from the pedal.`;
    log('info', null, `Read patch "${recipe.patchName}": ${recipe.slots.map((s) => s.name).join(', ')}`);
  } catch (err) {
    els.status.textContent = `Reading failed: ${err.message}. Copy the MIDI log and share it.`;
    log('info', null, `Error: ${err.message}`);
  }
  busy = false;
  updateButtons(getRecipe);
}

function downloadJson(object, fileName) {
  const blob = new Blob([JSON.stringify(object, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function onBackup(getRecipe) {
  if (!connection?.pedal) return;
  busy = true;
  updateButtons(getRecipe);
  els.status.textContent = 'Backing up…';
  try {
    const { info, patches, failed } = await downloadAllPatches(connection, (done, total) => {
      els.status.textContent = `Backing up… ${done}/${total}`;
    });
    const backup = makeBackup({
      pedalName: connection.pedal.name, firmware, patchesPerBank: info.patchesPerBank, patches,
    });
    const day = backup.createdAt.slice(0, 10);
    downloadJson(backup, `${connection.pedal.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-backup-${day}.json`);
    els.status.textContent = failed.length === 0
      ? `Saved all ${patches.length} patches to a file.`
      : `Saved ${patches.length} of ${info.patchCount} patches. Not read: ${failed.slice(0, 10).join(', ')}` +
        `${failed.length > 10 ? ' …' : ''}. Copy the MIDI log and share it.`;
    log('info', null, `Backup: ${info.patchCount} patches, ${info.patchesPerBank} per bank, ${failed.length} failed`);
  } catch (err) {
    els.status.textContent = `Backup failed: ${err.message}. Copy the MIDI log and share it.`;
    log('info', null, `Error: ${err.message}`);
  }
  busy = false;
  updateButtons(getRecipe);
}

async function copyLog() {
  try {
    await navigator.clipboard.writeText(logLines.join('\n'));
    els.status.textContent = 'MIDI log copied to the clipboard.';
  } catch {
    els.status.textContent = 'Copy failed. Select the log text and copy it by hand.';
  }
}

// getRecipe(): the recipe on the card now (or null); effectsById(): its effects;
// getProfile(): the selected pedal profile (pedals.js); onRecipe(recipe, notes):
// show a recipe read from the pedal. Call refresh() when they change.
export function initPedal(getRecipe, effectsById, getProfile, onRecipe) {
  if (!midiSupported()) {
    els.connect.disabled = true;
    els.status.textContent = 'This browser has no Web MIDI, so the pedal cannot be reached from here.';
  }
  els.connect.addEventListener('click', () => onConnect(getRecipe));
  els.send.addEventListener('click', () => onSend(getRecipe, effectsById(), getProfile()));
  els.read.addEventListener('click', () => onRead(getRecipe, [...effectsById().values()], getProfile(), onRecipe));
  els.backup.addEventListener('click', () => onBackup(getRecipe));
  els.confirm.addEventListener('change', () => updateButtons(getRecipe));
  els.copyLog.addEventListener('click', copyLog);
  updateButtons(getRecipe);
  return {
    refresh: () => updateButtons(getRecipe),
    // Call after a new roll (not after a lock change).
    recipeChanged: () => onRecipeChanged(getRecipe, effectsById(), getProfile()),
  };
}
