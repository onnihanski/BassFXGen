// UI for the "Pedal (MIDI)" section: connect, send the recipe, show the MIDI log.
// Experimental: the Zoom protocol is reverse engineered (see zoom-sysex.js).

import { connectPedal, sendMessages, formatLogLine, midiSupported } from './midi.js';
import { recipeToMessages, toHex } from './zoom-sysex.js';

const MAX_LOG_LINES = 500;

const els = {
  connect: document.getElementById('midi-connect'),
  device: document.getElementById('midi-device'),
  confirm: document.getElementById('midi-confirm'),
  send: document.getElementById('midi-send'),
  status: document.getElementById('midi-status'),
  log: document.getElementById('midi-log'),
  copyLog: document.getElementById('midi-copy-log'),
};

let connection = null;
let midiMap = null;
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

async function loadMidiMap() {
  if (!midiMap) {
    const response = await fetch('data/zoom-b2four-midi.json');
    if (!response.ok) throw new Error(`data/zoom-b2four-midi.json: HTTP ${response.status}`);
    midiMap = (await response.json()).effects;
  }
  return midiMap;
}

async function onSend(getRecipe, effectsById) {
  const recipe = getRecipe();
  if (!recipe || !connection?.pedal) return;
  if (connection.pedal.name !== 'B2 FOUR') {
    els.status.textContent = `Sending is only made for the B2 FOUR so far, not the ${connection.pedal.name}.`;
    return;
  }
  busy = true;
  updateButtons(getRecipe);
  try {
    const map = await loadMidiMap();
    const messages = recipeToMessages(recipe, effectsById, map, connection.pedal.deviceId);
    log('info', null, `Sending recipe (seed ${recipe.seed}), ${messages.length} messages`);
    const result = await sendMessages(connection, messages, (done, total) => {
      els.status.textContent = `Sending… ${done}/${total}`;
    });
    els.status.textContent = result.failed.length === 0
      ? `Sent. The pedal accepted all ${result.sent} messages. Check the patch on the pedal.`
      : `Sent, but the pedal did not answer ${result.failed.length} of ${result.sent} messages ` +
        `(first: ${result.failed[0]}). Copy the MIDI log and share it.`;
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

// getRecipe(): the recipe on the card now (or null). Call refresh() when it changes.
export function initPedal(getRecipe, effectsById) {
  if (!midiSupported()) {
    els.connect.disabled = true;
    els.status.textContent = 'This browser has no Web MIDI, so the pedal cannot be reached from here.';
  }
  els.connect.addEventListener('click', () => onConnect(getRecipe));
  els.send.addEventListener('click', () => onSend(getRecipe, effectsById()));
  els.confirm.addEventListener('change', () => updateButtons(getRecipe));
  els.copyLog.addEventListener('click', copyLog);
  updateButtons(getRecipe);
  return { refresh: () => updateButtons(getRecipe) };
}
