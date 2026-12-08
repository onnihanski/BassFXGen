// Zoom patch data (PTCF) from the pedal, turned into a recipe. Pure functions,
// no Web MIDI and no DOM, so they can be tested with node --test.
//
// Layout from thammer/zoom-explorer (src/ZoomPatch.ts, src/tools.ts, MIT) and
// checked against dumps from a real B2 FOUR (tests/fixtures/b2four-patch-dumps.json).

// SysEx can only carry 7-bit bytes. Zoom packs 7 data bytes into 8: the first
// byte of each group holds the top bit of the next 7 (first byte's bit in 0x40).
export function sevenToEight(seven) {
  const out = [];
  for (let g = 0; g < seven.length; g += 8) {
    const high = seven[g];
    for (let j = 1; j < 8 && g + j < seven.length; j++) {
      out.push(seven[g + j] | (((high >> (7 - j)) & 1) << 7));
    }
  }
  return Uint8Array.from(out);
}

export function eightToSeven(eight) {
  const out = [];
  for (let g = 0; g < eight.length; g += 7) {
    const block = Array.from(eight.slice(g, g + 7));
    let high = 0;
    block.forEach((b, j) => { high |= ((b >> 7) & 1) << (6 - j); });
    out.push(high, ...block.map((b) => b & 0x7f));
  }
  return out;
}

let crcTable = null;
function crc32(data) {
  if (!crcTable) {
    crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
  }
  let crc = 0xffffffff;
  for (const b of data) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

// The checksum at the end of a dump: CRC-32 of the 8-bit data without the
// final inversion (checked on real dumps), sent as five 7-bit groups, LSB first.
export function zoomChecksum(data) {
  return (~crc32(data)) >>> 0;
}

// The packed patch and checksum at the end of a dump, from index start:
// <length LSB> <length MSB> <patch, 7-bit packed> <checksum, 5 bytes> F7.
// length is the size of the unpacked patch. Returns { data, checksumOk } or null.
function unpackDump(m, start) {
  const length = m[start] | (m[start + 1] << 7);
  const data = sevenToEight(m.slice(start + 2, -6)).slice(0, length);
  if (data.length !== length) return null;
  const sent = m.slice(-6, -1).reduce((sum, b, i) => sum + b * 2 ** (7 * i), 0);
  return { data, checksumOk: sent === zoomChecksum(data) };
}

// Current-patch dump: F0 52 00 <id> 64 12 00 <length 2> <patch> <checksum 5> F7
export function parseCurrentPatchDump(message) {
  const m = Array.from(message);
  if (m.length < 16 || m[0] !== 0xf0 || m[4] !== 0x64 || m[5] !== 0x12 || m.at(-1) !== 0xf7) return null;
  return unpackDump(m, 7);
}

// --- Memory slots (bank and program) -----------------------------------------
// GUESSES from zoom-explorer's MS Plus notes; the 45 00 dump format was seen on
// a real B2 FOUR (it sends one by itself when AUTO SAVE stores a patch).

// Ask how many patches there are: F0 52 00 <id> 44 F7, answered with
// F0 52 00 <id> 43 <count 2> <patch length 2> <unknown 2> <patches per bank 2> ... F7 (2 = LSB, MSB, 7 bits each)
export const requestBankInfo = (deviceId) => [0xf0, 0x52, 0x00, deviceId, 0x44, 0xf7];

export function isBankInfo(message) {
  return message.length > 13 && message[1] === 0x52 && message[4] === 0x43;
}

export function parseBankInfo(message) {
  const m = Array.from(message);
  if (!isBankInfo(m)) return null;
  const two = (i) => m[i] | (m[i + 1] << 7);
  return { patchCount: two(5), patchLength: two(7), patchesPerBank: two(11) };
}

const lsbMsb = (n) => [n & 0x7f, (n >> 7) & 0x7f];

// Ask for the patch in a memory slot: F0 52 00 <id> 46 00 00 <bank 2> <program 2> F7
export function requestSlotPatch(deviceId, bank, program) {
  return [0xf0, 0x52, 0x00, deviceId, 0x46, 0x00, 0x00, ...lsbMsb(bank), ...lsbMsb(program), 0xf7];
}

// Memory-slot dump: F0 52 00 <id> 45 00 00 <bank 2> <program 2> <length 2> <patch> <checksum 5> F7
export function isSlotPatchDump(message) {
  return message.length > 20 && message[1] === 0x52 && message[4] === 0x45 && message[5] === 0x00;
}

// Returns { bank, program, data, checksumOk } or null.
export function parseSlotPatchDump(message) {
  const m = Array.from(message);
  if (!isSlotPatchDump(m) || m.at(-1) !== 0xf7) return null;
  const unpacked = unpackDump(m, 11);
  if (!unpacked) return null;
  return { bank: m[7] | (m[8] << 7), program: m[9] | (m[10] << 7), ...unpacked };
}

const readU32 = (d, at) => (d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24)) >>> 0;
const readText = (d, at, n) => String.fromCharCode(...d.slice(at, at + n));

// Bit widths of the knobs in one EDTB entry, after 1 bit on/off and 29 bits
// effect ID. The 24-byte entry is read as one little-endian number from bit 0.
const EDTB_ENTRY_SIZE = 24;
const EDTB_PARAM_WIDTHS = [12, 12, 12, 12, 12, 8, 8, 8, 12, 8, 8, 8, 12, 8, 8, 8, 1, 1, 1];

function readBits(entry, start, width) {
  let value = 0;
  for (let i = 0; i < width; i++) {
    const bit = start + i;
    value += ((entry[bit >> 3] >> (bit & 7)) & 1) * 2 ** i;
  }
  return value;
}

// PTCF patch: "PTCF" <length> <version> <number of effects> <target> 6 bytes
// <short name, 10 chars> <effect IDs, 4 bytes each> then chunks
// (TXJ1, TXE1, EDTB = effect settings, PRM2, NAME = full name), each "<ID> <length> <data>".
// Returns { name, effects: [{ slot, on, zoomId, raw: [knob values] }] }.
export function parsePTCF(data) {
  if (readText(data, 0, 4) !== 'PTCF') throw new Error('Not a Zoom patch (no PTCF header)');
  const total = readU32(data, 4);
  const count = readU32(data, 12);
  const shortName = readText(data, 26, 10);
  let at = 36 + 4 * count;
  const chunks = new Map();
  while (at + 8 <= total) {
    const id = readText(data, at, 4);
    const length = readU32(data, at + 4);
    chunks.set(id, data.slice(at + 8, at + 8 + length));
    at += 8 + length;
  }
  const edtb = chunks.get('EDTB');
  if (!edtb) throw new Error('The patch has no effect settings (EDTB)');
  const effects = [];
  for (let slot = 0; slot < count; slot++) {
    const entry = edtb.slice(slot * EDTB_ENTRY_SIZE, (slot + 1) * EDTB_ENTRY_SIZE);
    let bit = 30;
    const raw = EDTB_PARAM_WIDTHS.map((width) => {
      const v = readBits(entry, bit, width);
      bit += width;
      return v;
    });
    effects.push({ slot, on: readBits(entry, 0, 1) === 1, zoomId: readBits(entry, 1, 29), raw });
  }
  const name = (chunks.has('NAME') ? readText(chunks.get('NAME'), 0, chunks.get('NAME').length) : shortName)
    .replace(/\0/g, '').trimEnd();
  return { name, effects };
}

// --- Raw values back to recipe values ---------------------------------------

const normalise = (text) => String(text).replace(/\s+/g, '').toUpperCase();

function textToNumber(text) {
  const m = /^(-?\d+(?:\.\d+)?)(K?)HZ$/.exec(normalise(text)) ?? /^(-?\d+(?:\.\d+)?)()$/.exec(normalise(text));
  return m ? Number(m[1]) * (m[2] === 'K' ? 1000 : 1) : null;
}

function nearestInRange(param, value) {
  const factor = 10 ** (param.decimals ?? 0);
  const clamped = Math.min(param.max, Math.max(param.min, value));
  return Math.round(clamped * factor) / factor;
}

function nearestInList(param, value) {
  const exact = param.values.find((v) => normalise(v) === normalise(value));
  if (exact !== undefined) return exact;
  const target = typeof value === 'number' ? value : textToNumber(value);
  if (target === null) return undefined;
  let best;
  let bestDistance = Infinity;
  for (const v of param.values) {
    const n = typeof v === 'number' ? v : textToNumber(v);
    if (n !== null && Math.abs(n - target) < bestDistance) {
      best = v;
      bestDistance = Math.abs(n - target);
    }
  }
  return best;
}

// The recipe value for a raw pedal value: the inverse of rawValue() in zoom-sysex.js.
// Returns { value, exact }. exact is false when the pedal's value is not one that
// effects.json allows (e.g. a tempo-synced delay time); value is then the nearest one.
export function valueFromRaw(param, spec, raw) {
  let pedalValue;
  if (spec.raw === 'index') {
    if (param.type === 'list') {
      if (raw < param.values.length) return { value: param.values[raw], exact: true };
      return { value: param.values.at(-1), exact: false };
    }
    pedalValue = param.min + raw / 10 ** (param.decimals ?? 0);
  } else if (spec.raw === 'linear') {
    pedalValue = spec.start + raw * spec.step;
  } else if (spec.raw === 'table') {
    pedalValue = spec.values[raw];
    if (pedalValue === undefined) return { value: undefined, exact: false };
  } else {
    throw new Error(`Unknown raw value type "${spec.raw}"`);
  }
  if (param.type === 'list') {
    const value = nearestInList(param, pedalValue);
    return { value, exact: value !== undefined && normalise(value) === normalise(pedalValue) };
  }
  const number = typeof pedalValue === 'number' ? pedalValue : textToNumber(pedalValue);
  if (number === null) {
    // e.g. a tempo-synced note value on a delay TIME knob
    return { value: undefined, exact: false };
  }
  const value = nearestInRange(param, number);
  return { value, exact: Math.abs(value - number) < 1e-9 };
}

// Effect IDs that are not effects in a recipe: 0 = empty slot, 0x1C... = BPM.
const isSkippedId = (zoomId) => zoomId === 0 || zoomId >>> 24 === 0x1c;

// A parsed patch as a recipe. effects: effects.json list; midiMap: zoom-b2four-midi.json "effects".
// Returns { recipe, notes }, where notes lists, in words, what could not be copied exactly.
// The recipe has seed null (it was not generated) and patchName from the pedal.
export function patchToRecipe(patch, effects, midiMap, pedalId) {
  const byZoomId = new Map(Object.entries(midiMap).map(([id, m]) => [Number(m.zoomId), id]));
  const effectsById = new Map(effects.map((e) => [e.id, e]));
  const notes = [];
  const slots = [];
  for (const { slot, on, zoomId, raw } of patch.effects) {
    if (isSkippedId(zoomId)) continue;
    const effectId = byZoomId.get(zoomId);
    const effect = effectsById.get(effectId);
    if (!effect) {
      notes.push(`Pedal slot ${slot + 1}: unknown effect 0x${zoomId.toString(16).toUpperCase()} left out`);
      continue;
    }
    if (!on) notes.push(`${effect.name} is off on the pedal`);
    const values = {};
    effect.params.forEach((param, i) => {
      const result = valueFromRaw(param, midiMap[effectId].params[i], raw[i]);
      if (result.value === undefined) {
        values[param.name] = param.type === 'list' ? param.values[0] : param.min;
        notes.push(`${effect.name} ${param.name}: the pedal's setting can't be shown here, set to ${values[param.name]}`);
      } else {
        values[param.name] = result.value;
        if (!result.exact) notes.push(`${effect.name} ${param.name}: rounded to ${result.value}`);
      }
    });
    slots.push({ effectId, name: effect.name, category: effect.category, values, locked: false });
  }
  const recipe = { pedal: pedalId, seed: null, source: 'pedal', patchName: patch.name, slots };
  return { recipe, notes };
}

// --- Backup file -----------------------------------------------------------

export const BACKUP_FORMAT = 'bassfxgen.zoom-backup';
export const BACKUP_VERSION = 1;

const toHexString = (data) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');

export function hexToBytes(text) {
  if (typeof text !== 'string' || text.length % 2 !== 0 || /[^0-9a-f]/i.test(text)) return null;
  return Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16));
}

// A backup of every memory slot, as a JSON-ready object. patches:
// [{ bank, program, data (8-bit PTCF) }]. Each entry keeps the whole patch as
// hex, so it can be written back unchanged; name and effects are for reading.
export function makeBackup({ pedalName, firmware, patchesPerBank, patches, now = new Date() }) {
  return {
    format: BACKUP_FORMAT,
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
        effectIds = patch.effects.filter((e) => !isSkippedId(e.zoomId))
          .map((e) => `0x${e.zoomId.toString(16).toUpperCase().padStart(8, '0')}`);
      } catch {
        // Keep the raw data even if it can't be read here.
      }
      return { number: bank * patchesPerBank + program + 1, bank, program, name, effectIds, data: toHexString(data) };
    }),
  };
}

// Ask for the current patch: F0 52 00 <id> 64 13 F7 (answered with 64 12).
export const requestCurrentPatch = (deviceId) => [0xf0, 0x52, 0x00, deviceId, 0x64, 0x13, 0xf7];
