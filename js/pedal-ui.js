// UI for the "Pedal (MIDI)" section: connect, send the recipe, show the MIDI log.
// Experimental: the Zoom protocol is reverse engineered (see zoom-sysex.js).

import {
  connectPedal, sendMessages, readCurrentPatch, downloadAllPatches, readSlot, writeSlot, formatLogLine, midiSupported,
} from './midi.js';
import {
  parseCurrentPatchDump, parsePTCF, patchToRecipe, makeBackup, isEmptyPatch, buildPatch,
} from './zoom-patch.js';
import { recipeToMessages, checkPatchName, rawValue, toHex } from './zoom-sysex.js';
import { liveDiff, applySent, applyIncoming } from './live-sync.js';
import { findEmptyRun, pedalNameFor } from './setlist.js';

const MAX_LOG_LINES = 500;

const els = {
  connect: document.getElementById('midi-connect'),
  device: document.getElementById('midi-device'),
  confirm: document.getElementById('midi-confirm'),
  send: document.getElementById('midi-send'),
  read: document.getElementById('midi-read'),
  backup: document.getElementById('midi-backup'),
  live: document.getElementById('midi-live'),
  slot: document.getElementById('midi-slot'),
  write: document.getElementById('midi-write'),
  name: document.getElementById('midi-name'),
  level: document.getElementById('midi-level'),
  status: document.getElementById('midi-status'),
  log: document.getElementById('midi-log'),
  copyLog: document.getElementById('midi-copy-log'),
  help: document.getElementById('midi-help'),
  confirmRow: document.getElementById('midi-confirm-row'),
  liveRow: document.getElementById('midi-live-row'),
  slotRow: document.getElementById('midi-slot-row'),
  connectRow: document.getElementById('midi-connect-row'),
  actionsRow: document.getElementById('midi-actions-row'),
  logBox: document.getElementById('midi-log-box'),
  librarianLink: document.getElementById('midi-librarian-link'),
  calibrateLink: document.getElementById('midi-calibrate-link'),
};

// The help text for a pedal that can take recipes over MIDI (now the B2 Four),
// and for one that can't yet (the G2 Four: its effect IDs are not known).
function helpText(profile) {
  if (!profile.midiName) {
    return `The ${profile.name} can't be reached over MIDI yet: how it talks over USB hasn't been checked. ` +
      'Type the recipe into the pedal by hand.';
  }
  if (!profile.midiPath) {
    return `Sending recipes to the ${profile.name} is not possible yet, because its effect numbers ` +
      `are not known. You can connect the ${profile.name} with USB and back up all its patches to a file; ` +
      'that changes nothing on the pedal. The MIDI log below helps to add the pedal later.';
  }
  return `Connect the ${profile.name} to this computer with USB. The recipe goes into the patch ` +
    "that is selected on the pedal. AUTO SAVE is on by default, so that patch is overwritten: " +
    "first select a patch you don't need, or turn AUTO SAVE off (manual p. 77). " +
    '"Read patch from pedal" copies the selected patch onto the recipe card, and "Back up all patches" ' +
    'saves every patch to a file. Neither changes anything on the pedal. After a backup, the recipe can ' +
    'be saved into an empty memory slot (named "Empty"); other slots are never written.';
}

// Shows only the controls the selected pedal can use.
function showProfile(profile) {
  const text = helpText(profile);
  if (els.help.textContent !== text) els.help.textContent = text;
  const canSend = Boolean(profile.midiPath);
  for (const node of [els.confirmRow, els.liveRow, els.send, els.read, els.slotRow]) node.hidden = !canSend;
  // A pedal the app has no MIDI support for (no known identity, e.g. the MS-60B+) gets
  // no connect, backup or librarian tools; only the B2 Four can be calibrated.
  const hasMidi = Boolean(profile.midiName);
  for (const node of [els.connectRow, els.actionsRow, els.status, els.logBox, els.librarianLink]) node.hidden = !hasMidi;
  els.calibrateLink.hidden = !profile.calibration;
  if (!canSend) {
    els.confirm.checked = false;
    els.live.checked = false;
  }
}

let connection = null;
let firmware = '';
let backedUp = null; // { patchesPerBank, empty: [patch numbers] } after a backup in this session
const midiMaps = new Map(); // midiPath -> effects
let busy = false;
const logLines = [];

// Live mode (see live-sync.js): what we believe the pedal's current patch has
// (null = unknown), whether a change is waiting, and the running sync.
const LIVE_ECHO_TIMEOUT_MS = 150;
let known = null;
let liveWanted = false;
let liveLoop = null;
let kickLive = () => {}; // set by initPedal

// Let a running live sync finish before another job talks to the pedal.
async function startJob(getRecipe) {
  if (liveLoop) await liveLoop;
  busy = true;
  updateButtons(getRecipe);
}

function endJob(getRecipe) {
  busy = false;
  updateButtons(getRecipe);
  if (liveWanted) kickLive();
}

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
  els.slot.disabled = els.read.disabled || els.slot.options.length === 0 || els.slot.value === '';
  els.write.disabled = els.slot.disabled || !getRecipe();
}

async function onConnect(getRecipe) {
  await startJob(getRecipe);
  known = null;
  els.status.textContent = 'Connecting…';
  if (connection) connection.close();
  connection = null;
  try {
    const result = await connectPedal(log);
    connection = result.connection;
    // A knob turned on the pedal, or a patch change there, updates what we know.
    connection.onUnsolicited = (data) => { known = applyIncoming(known, data); };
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
  endJob(getRecipe);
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
  await startJob(getRecipe);
  try {
    const messages = await recipeMessages(recipe, effectsById, profile, extras);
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
    known = applySent(null, messages, result.ok);
  } catch (err) {
    els.status.textContent = `Sending failed: ${err.message}`;
    log('info', null, `Error: ${err.message}`);
  }
  endJob(getRecipe);
}

// All messages that put this recipe (and name/level extras) into the current patch.
async function recipeMessages(recipe, effectsById, profile, extras = {}) {
  const map = await loadMidiMap(profile.midiPath);
  return recipeToMessages(recipe, effectsById, map, connection.pedal.deviceId,
    { ...extras, clearSlotsUpTo: connection.pedal.maxEffects });
}

function liveOn() {
  return els.live.checked && els.confirm.checked && Boolean(connection?.pedal);
}

// Live mode: after any change on the card, send only what differs from the
// pedal. While a change is being sent, newer changes wait, and only the newest
// value of each knob goes out next, so a fast knob drag doesn't pile up.
async function runLive(getRecipe, effectsById, getProfile) {
  while (liveWanted && liveOn() && !busy) {
    liveWanted = false;
    const recipe = getRecipe();
    if (!recipe) break;
    const profile = getProfile();
    const problem = profileProblem(profile);
    if (problem) {
      els.status.textContent = problem;
      break;
    }
    // A name or level that can't be sent yet (e.g. half typed) is left out.
    const { error, ...extras } = nameAndLevel(connection.pedal);
    try {
      const messages = liveDiff(await recipeMessages(recipe, effectsById, profile, error ? {} : extras), known);
      if (messages.length === 0) continue;
      if (known === null) els.status.textContent = 'Live: sending the whole recipe…';
      const result = await sendMessages(connection, messages, undefined, { echoTimeout: LIVE_ECHO_TIMEOUT_MS });
      known = applySent(known, messages, result.ok);
      const what = messages.length === 1 ? messages[0].label : `${messages.length} changes`;
      els.status.textContent = result.failed.length === 0
        ? `Live: sent ${what}.${error ? ` ${error}` : ''}`
        : `Live: the pedal did not answer "${result.failed[0]}". Copy the MIDI log and share it.`;
    } catch (err) {
      els.status.textContent = `Live sending failed: ${err.message}`;
      log('info', null, `Error: ${err.message}`);
      break;
    }
  }
}

async function onRead(getRecipe, effects, profile, onRecipe) {
  if (!connection?.pedal) return;
  const problem = profileProblem(profile);
  if (problem) {
    els.status.textContent = problem;
    return;
  }
  await startJob(getRecipe);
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
    // The pedal has exactly this now, so live mode starts from here.
    const nameOk = checkPatchName(recipe.patchName, connection.pedal.nameLength) === null;
    const extras = nameOk ? { name: recipe.patchName, nameLength: connection.pedal.nameLength } : {};
    const messages = recipeToMessages(recipe, new Map(effects.map((e) => [e.id, e])), map,
      connection.pedal.deviceId, { ...extras, clearSlotsUpTo: connection.pedal.maxEffects });
    known = applySent(null, messages, messages.map(() => true));
    onRecipe(recipe, notes);
    els.status.textContent = `Read "${recipe.patchName}" from the pedal.`;
    log('info', null, `Read patch "${recipe.patchName}": ${recipe.slots.map((s) => s.name).join(', ')}`);
  } catch (err) {
    els.status.textContent = `Reading failed: ${err.message}. Copy the MIDI log and share it.`;
    log('info', null, `Error: ${err.message}`);
  }
  endJob(getRecipe);
}

// After a backup: offer the empty memory slots for "Save recipe to this slot".
function fillEmptySlots(patches, patchesPerBank) {
  backedUp = { patchesPerBank, empty: [] };
  const options = [];
  for (const { bank, program, data } of patches) {
    let empty = false;
    try { empty = isEmptyPatch(parsePTCF(data)); } catch { empty = false; }
    if (empty) {
      const number = bank * patchesPerBank + program + 1;
      backedUp.empty.push(number);
      options.push(new Option(`Patch ${number}`, `${bank}:${program}`));
    }
  }
  if (options.length === 0) options.push(new Option('No empty slots', ''));
  els.slot.replaceChildren(...options);
}

// Save the recipe into an empty memory slot. Safety: only after a backup in
// this session, only to a slot the backup found empty, and the slot is read
// again right before writing; it must still be empty.
async function onWrite(getRecipe, effectsById, profile) {
  const recipe = getRecipe();
  if (!recipe || !connection?.pedal || !backedUp || els.slot.value === '') return;
  const problem = profileProblem(profile);
  if (problem) {
    els.status.textContent = problem;
    return;
  }
  const name = els.name.value.trim() || 'BassFXGen';
  const nameError = checkPatchName(name, connection.pedal.nameLength);
  if (nameError) {
    els.status.textContent = nameError;
    return;
  }
  const [bank, program] = els.slot.value.split(':').map(Number);
  const number = bank * backedUp.patchesPerBank + program + 1;
  await startJob(getRecipe);
  try {
    const map = await loadMidiMap(profile.midiPath);
    els.status.textContent = `Checking that patch ${number} is still empty…`;
    const before = await readSlot(connection, bank, program);
    if (!before || !before.checksumOk) throw new Error(`could not read patch ${number}`);
    if (!isEmptyPatch(parsePTCF(before.data))) throw new Error(`patch ${number} is not empty any more, nothing was written`);
    const data = buildPatch(before.data, recipe, effectsById, map, name, rawValue, connection.pedal.nameLength);
    els.status.textContent = `Saving to patch ${number}…`;
    log('info', null, `Writing "${name}" to patch ${number} (bank ${bank}, program ${program})`);
    if (!(await writeSlot(connection, bank, program, data))) throw new Error('the pedal did not confirm the write');
    // Read it back and compare byte for byte.
    const after = await readSlot(connection, bank, program);
    const same = after && after.checksumOk && after.data.length === data.length && after.data.every((b, i) => b === data[i]);
    els.status.textContent = same
      ? `Saved "${name}" to patch ${number}, and read it back unchanged.`
      : `Saved "${name}" to patch ${number}, but reading it back gave different data. Copy the MIDI log and share it.`;
    // The slot is not empty any more.
    markUsed(bank, program);
  } catch (err) {
    els.status.textContent = `Saving failed: ${err.message}.`;
    log('info', null, `Error: ${err.message}`);
  }
  endJob(getRecipe);
}

// A patch the app just wrote is no longer offered as empty.
function markUsed(bank, program) {
  [...els.slot.options].find((o) => o.value === `${bank}:${program}`)?.remove();
  if (els.slot.options.length === 0) els.slot.append(new Option('No empty slots', ''));
  if (backedUp) {
    const number = bank * backedUp.patchesPerBank + program + 1;
    backedUp.empty = backedUp.empty.filter((n) => n !== number);
  }
}

// Why a setlist can't be loaded now, or null. songs: how many patches it needs.
function setlistProblem(profile, songs) {
  if (!profile.midiPath) return `Loading into the pedal works for the B2 Four only. The ${profile.name} has no MIDI data yet.`;
  if (!connection?.pedal) return 'Open Pedal (MIDI) from the menu and connect the pedal first.';
  const problem = profileProblem(profile);
  if (problem) return problem;
  if (!backedUp) return 'Open Pedal (MIDI) from the menu and back up all patches first. The setlist is only written to patches the backup found empty.';
  if (!findEmptyRun(backedUp.empty, songs)) {
    return `The pedal has no ${songs} empty patches in a row. Erase some patches on the pedal (manual p. 47), back up again and retry.`;
  }
  return null;
}

// Writes a setlist (#128) into consecutive EMPTY patches, in song order.
// Same safety as onWrite: only after a backup in this session, only to
// patches the backup found empty, each read again right before writing and
// read back after. Stops at the first problem. Returns { numbers, error }:
// numbers[i] is where song i went (null if not written).
async function loadSetlist(getRecipe, effectsById, profile, setlist, onProgress) {
  const items = setlist.items;
  const problem = setlistProblem(profile, items.length);
  if (problem) return { numbers: [], error: problem };
  const run = findEmptyRun(backedUp.empty, items.length);
  const numbers = items.map(() => null);
  let error = null;
  await startJob(getRecipe);
  try {
    const map = await loadMidiMap(profile.midiPath);
    for (const [i, item] of items.entries()) {
      const number = run[i];
      const bank = Math.floor((number - 1) / backedUp.patchesPerBank);
      const program = (number - 1) % backedUp.patchesPerBank;
      const name = pedalNameFor(item, connection.pedal.nameLength);
      onProgress(`Song ${i + 1} of ${items.length}: checking that patch ${number} is still empty…`);
      const before = await readSlot(connection, bank, program);
      if (!before || !before.checksumOk) throw new Error(`could not read patch ${number}`);
      if (!isEmptyPatch(parsePTCF(before.data))) throw new Error(`patch ${number} is not empty any more`);
      const data = buildPatch(before.data, item.recipe, effectsById, map, name, rawValue, connection.pedal.nameLength);
      onProgress(`Song ${i + 1} of ${items.length}: writing "${name}" to patch ${number}…`);
      log('info', null, `Setlist "${setlist.name}": writing song ${i + 1} "${name}" to patch ${number} (bank ${bank}, program ${program})`);
      if (!(await writeSlot(connection, bank, program, data))) throw new Error(`the pedal did not confirm the write to patch ${number}`);
      markUsed(bank, program);
      const after = await readSlot(connection, bank, program);
      const same = after && after.checksumOk && after.data.length === data.length && after.data.every((b, k) => b === data[k]);
      if (!same) throw new Error(`patch ${number} read back different from what was written`);
      numbers[i] = number;
    }
  } catch (err) {
    error = err.message;
    log('info', null, `Error: ${err.message}`);
  }
  endJob(getRecipe);
  return { numbers, error };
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
  await startJob(getRecipe);
  els.status.textContent = 'Backing up…';
  try {
    const { info, patches, failed } = await downloadAllPatches(connection, (done, total) => {
      els.status.textContent = `Backing up… ${done}/${total}`;
    });
    const backup = makeBackup({
      pedalName: connection.pedal.name, firmware, patchesPerBank: info.patchesPerBank, patches,
    });
    fillEmptySlots(patches, info.patchesPerBank);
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
  endJob(getRecipe);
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
  kickLive = () => {
    if (!liveOn() || !getRecipe()) return;
    liveWanted = true;
    if (!liveLoop && !busy) {
      liveLoop = runLive(getRecipe, effectsById(), getProfile).finally(() => { liveLoop = null; });
    }
  };
  els.connect.addEventListener('click', () => onConnect(getRecipe));
  els.send.addEventListener('click', () => onSend(getRecipe, effectsById(), getProfile()));
  els.read.addEventListener('click', () => onRead(getRecipe, [...effectsById().values()], getProfile(), onRecipe));
  els.backup.addEventListener('click', () => onBackup(getRecipe));
  els.slot.addEventListener('change', () => updateButtons(getRecipe));
  els.write.addEventListener('click', () => onWrite(getRecipe, effectsById(), getProfile()));
  els.confirm.addEventListener('change', () => { updateButtons(getRecipe); kickLive(); });
  els.live.addEventListener('change', () => kickLive());
  els.name.addEventListener('input', () => kickLive());
  els.level.addEventListener('input', () => kickLive());
  els.copyLog.addEventListener('click', copyLog);
  updateButtons(getRecipe);
  showProfile(getProfile());
  return {
    // Call whenever the recipe or the selected pedal changes (a roll, a knob, an edit).
    refresh: () => {
      showProfile(getProfile());
      updateButtons(getRecipe);
      kickLive();
    },
    recipeChanged: () => kickLive(),
    // Setlists (#128): the patches a load would use (or null with the reason), and the load.
    setlistPlan: (songs) => {
      const problem = setlistProblem(getProfile(), songs);
      return problem ? { error: problem } : { numbers: findEmptyRun(backedUp.empty, songs) };
    },
    loadSetlist: (setlist, onProgress) => loadSetlist(getRecipe, effectsById(), getProfile(), setlist, onProgress),
  };
}
