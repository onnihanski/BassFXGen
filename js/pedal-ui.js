// UI for the "Pedal (MIDI)" section: connect, send the recipe, show the MIDI log.
// Experimental: the Zoom protocol is reverse engineered (see zoom-sysex.js).

import { connectPedal, sendMessages, formatLogLine, midiSupported } from './midi.js';
import { recipeToMessages, checkPatchName, toHex } from './zoom-sysex.js';

const MAX_LOG_LINES = 500;

const els = {
  connect: document.getElementById('midi-connect'),
  device: document.getElementById('midi-device'),
  confirm: document.getElementById('midi-confirm'),
  send: document.getElementById('midi-send'),
  name: document.getElementById('midi-name'),
  level: document.getElementById('midi-level'),
  status: document.getElementById('midi-status'),
  log: document.getElementById('midi-log'),
  copyLog: document.getElementById('midi-copy-log'),
};

let connection = null;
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

async function onSend(getRecipe, effectsById, profile) {
  const recipe = getRecipe();
  if (!recipe || !connection?.pedal) return;
  if (!profile.midiPath) {
    els.status.textContent = `Sending to the ${profile.name} is not possible yet. It works for the B2 Four.`;
    return;
  }
  if (connection.pedal.name !== profile.midiName) {
    els.status.textContent = `The recipe is for the ${profile.name}, but the connected pedal is a ${connection.pedal.name}.`;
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
    const messages = recipeToMessages(recipe, effectsById, map, connection.pedal.deviceId, extras);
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
// getProfile(): the selected pedal profile (pedals.js). Call refresh() when they change.
export function initPedal(getRecipe, effectsById, getProfile) {
  if (!midiSupported()) {
    els.connect.disabled = true;
    els.status.textContent = 'This browser has no Web MIDI, so the pedal cannot be reached from here.';
  }
  els.connect.addEventListener('click', () => onConnect(getRecipe));
  els.send.addEventListener('click', () => onSend(getRecipe, effectsById(), getProfile()));
  els.confirm.addEventListener('change', () => updateButtons(getRecipe));
  els.copyLog.addEventListener('click', copyLog);
  updateButtons(getRecipe);
  return { refresh: () => updateButtons(getRecipe) };
}
