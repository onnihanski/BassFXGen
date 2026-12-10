// Pedal backup files: every memory slot of a pedal as JSON, so patches can be
// browsed, compared and written back unchanged. Pure, no DOM, no MIDI.
//
// Written as format "msplus.patch-backup" version 1. Files made by BassFXGen
// before msplus-kit ("bassfxgen.zoom-backup" version 1) have the same fields and
// are read the same way.

import { parsePTCF, isEmptyPatch, isSkippedId } from './patch.js';
import { pedalForMidiName } from './pedals.js';

export const BACKUP_FORMAT = 'msplus.patch-backup';
export const BACKUP_VERSION = 1;
// Older names of the same format, still read.
export const LEGACY_BACKUP_FORMATS = ['bassfxgen.zoom-backup'];

const hexId = (zoomId) => `0x${zoomId.toString(16).toUpperCase().padStart(8, '0')}`;
const toHexString = (data) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');

// Hex text to bytes, or null if it is not whole bytes of hex.
export function hexToBytes(text) {
  if (typeof text !== 'string' || text.length % 2 !== 0 || /[^0-9a-f]/i.test(text)) return null;
  return Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16));
}

// A backup of every memory slot, as a JSON-ready object. patches:
// [{ bank, program, data (8-bit PTCF) }]. Each entry keeps the whole patch as
// hex, so it can be written back unchanged; name and effectIds are for reading.
// pedalName: the name in the pedal's identity reply ("B2 FOUR").
// options.format: write an older format name (e.g. for a tool that only reads that).
export function makeBackup({ pedalName, firmware, patchesPerBank, patches, now = new Date() }, { format = BACKUP_FORMAT } = {}) {
  return {
    format,
    version: BACKUP_VERSION,
    pedal: pedalName,
    firmware,
    createdAt: now.toISOString(),
    patchesPerBank,
    patches: patches.map(({ bank, program, data }) => {
      let name = '';
      let effectIds = [];
      try {
        const patch = parsePTCF(data);
        name = patch.name;
        effectIds = patch.effects.filter((e) => !isSkippedId(e.zoomId)).map((e) => hexId(e.zoomId));
      } catch {
        // Keep the raw data even if it can't be read here.
      }
      return { number: bank * patchesPerBank + program + 1, bank, program, name, effectIds, data: toHexString(data) };
    }),
  };
}

// True for a backup file's JSON in this format or an older name of it.
export function isPatchBackup(json) {
  return Boolean(json && typeof json === 'object'
    && (json.format === BACKUP_FORMAT || LEGACY_BACKUP_FORMATS.includes(json.format)));
}

// One slot of a backup: { number, bank, program, name, empty, effects, data, error }.
// effects: [{ position (0 = input side), on, zoomId }] without empty positions and BPM.
// error: why the patch could not be read (the slot is still listed).
function readSlot(entry) {
  const slot = {
    number: entry.number, bank: entry.bank, program: entry.program,
    name: typeof entry.name === 'string' ? entry.name.trimEnd() : '', empty: false, effects: [], data: null, error: null,
  };
  const data = hexToBytes(entry.data);
  if (!data) {
    slot.error = 'No patch data';
    return slot;
  }
  slot.data = data;
  try {
    const patch = parsePTCF(data);
    slot.name = patch.name.trimEnd();
    slot.empty = isEmptyPatch(patch);
    slot.effects = patch.effects.filter((e) => !isSkippedId(e.zoomId))
      .map(({ slot: position, on, zoomId }) => ({ position, on, zoomId }));
  } catch (err) {
    slot.error = err.message;
  }
  return slot;
}

// A backup file's JSON (already parsed) as { format, pedalName, profile, firmware,
// createdAt, patchesPerBank, slots } sorted by slot number. profile: the pedal
// profile for the backup's pedal, or null. Throws an Error with a sentence for the
// user if the file is not a pedal backup or is from a newer version.
export function readBackup(json) {
  if (!isPatchBackup(json)) {
    throw new Error('This is not a pedal backup file (one made with "Back up all patches").');
  }
  if (json.version > BACKUP_VERSION) {
    throw new Error(`This backup is version ${json.version}; this tool reads version ${BACKUP_VERSION}. Update the tool to open it.`);
  }
  if (!Array.isArray(json.patches) || json.patches.length === 0) throw new Error('The backup has no patches.');
  const patchesPerBank = Number.isInteger(json.patchesPerBank) && json.patchesPerBank > 0 ? json.patchesPerBank : 10;
  const slots = json.patches
    .filter((p) => p && Number.isInteger(p.number))
    .map(readSlot)
    .sort((a, b) => a.number - b.number);
  return {
    format: json.format,
    pedalName: String(json.pedal ?? ''),
    profile: pedalForMidiName(json.pedal),
    firmware: json.firmware ?? null,
    createdAt: json.createdAt ?? null,
    patchesPerBank,
    slots,
  };
}
