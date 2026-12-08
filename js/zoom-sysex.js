// Zoom SysEx messages. Pure functions, no Web MIDI and no DOM, so they can be
// tested with node --test.
//
// Zoom does not document this protocol. Everything here comes from community
// reverse engineering, mainly thammer/zoom-explorer (MIT licence, README and
// src/ZoomDevice.ts) and mungewell/zoom-zt2 issue #64. Lines marked GUESS have
// not been checked on a real B2 Four yet.

export const ZOOM_MANUFACTURER_ID = 0x52;

// Identity Request (universal SysEx, any device).
export const IDENTITY_REQUEST = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7];

// Pedals we know by their identity reply: family code and model number
// (both 2 bytes, LSB first). Source: zoom-explorer src/miditools.ts.
// The device ID is the byte used in Zoom's own messages (F0 52 00 <id> ...).
// nameLength: the NAME chunk has 16 bytes, but patches saved by the B2 FOUR hold
// 14 characters and two zero bytes (all 300 patches in a backup, 2026-12-08). maxLevel is a GUESS:
// the patch level range is not documented.
export const KNOWN_PEDALS = [
  { name: 'B2 FOUR', family: [0x6e, 0x00], model: [0x21, 0x00], deviceId: 0x6e, maxEffects: 5, nameLength: 14, maxLevel: 100 },
  { name: 'G2/G2X FOUR', family: [0x6e, 0x00], model: [0x1c, 0x00], deviceId: 0x6e, maxEffects: 6, nameLength: 16, maxLevel: 100 },
];

const hex2 = (b) => b.toString(16).toUpperCase().padStart(2, '0');

export function toHex(bytes) {
  return Array.from(bytes, hex2).join(' ');
}

// Identity Reply: F0 7E <channel> 06 02 <manufacturer> <family 2> <model 2> <version 4> F7
// Returns { manufacturer, family, model, version, pedal } or null if the
// message is not an identity reply. pedal is the KNOWN_PEDALS entry or null.
export function parseIdentityReply(data) {
  const d = Array.from(data);
  if (d.length < 15 || d[0] !== 0xf0 || d[1] !== 0x7e || d[3] !== 0x06 || d[4] !== 0x02) return null;
  if (d[d.length - 1] !== 0xf7) return null;
  const manufacturer = d[5];
  const family = [d[6], d[7]];
  const model = [d[8], d[9]];
  // Zoom sends the firmware version as ASCII, e.g. "1.10" (31 2E 31 30).
  const version = String.fromCharCode(...d.slice(10, 14)).replace(/[^\x20-\x7e]/g, '').trim();
  const pedal = manufacturer === ZOOM_MANUFACTURER_ID
    ? KNOWN_PEDALS.find((p) =>
      p.family[0] === family[0] && p.family[1] === family[1] &&
      p.model[0] === model[0] && p.model[1] === model[1]) ?? null
    : null;
  return { manufacturer, family, model, version, pedal };
}

function zoomMessage(deviceId, body) {
  return [0xf0, ZOOM_MANUFACTURER_ID, 0x00, deviceId, ...body, 0xf7];
}

// "Parameter edit enable": the pedal then accepts and reports parameter edits.
export const editEnable = (deviceId) => zoomMessage(deviceId, [0x50]);
export const editDisable = (deviceId) => zoomMessage(deviceId, [0x51]);

// A value as five 7-bit groups, LSB first (SysEx data bytes must be < 0x80).
export function encode7(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError(`value must be a whole number 0–4294967295, got ${value}`);
  }
  return [0, 7, 14, 21, 28].map((shift) => Math.floor(value / 2 ** shift) & 0x7f);
}

export function decode7(bytes) {
  return bytes.reduce((sum, b, i) => sum + b * 2 ** (7 * i), 0);
}

// Parameter numbers in a slot: 0 = effect on/off, 1 = effect ID, 2 = first knob.
export const PARAM_ON_OFF = 0;
export const PARAM_EFFECT_ID = 1;
export const FIRST_KNOB = 2;

// Edit one parameter of the current patch:
// F0 52 00 <id> 64 20 00 <slot> <param> <value as 5 x 7 bits> F7
export function paramEdit(deviceId, slot, param, value) {
  return zoomMessage(deviceId, [0x64, 0x20, 0x00, slot, param, ...encode7(value)]);
}

// The pedal's answer to paramEdit when it accepted the value:
// F0 52 00 <id> 64 20 01 <slot> <param> <value as 5 x 7 bits> F7
// Returns { slot, param, value } or null.
export function parseParamAck(data) {
  const d = Array.from(data);
  if (d.length !== 15 || d[0] !== 0xf0 || d[1] !== ZOOM_MANUFACTURER_ID) return null;
  if (d[4] !== 0x64 || d[5] !== 0x20 || d[6] !== 0x01) return null;
  return { slot: d[7], param: d[8], value: decode7(d.slice(9, 14)) };
}

// Zoom's short "OK" reply: F0 52 00 <id> 00 00 F7
export function isZoomOk(data) {
  const d = Array.from(data);
  return d.length === 7 && d[1] === ZOOM_MANUFACTURER_ID && d[4] === 0x00 && d[5] === 0x00;
}

// The current patch as a full dump: F0 52 00 <id> 64 12 ... F7 (PTCF data, see #24).
export function isCurrentPatchDump(data) {
  return data.length > 10 && data[1] === ZOOM_MANUFACTURER_ID && data[4] === 0x64 && data[5] === 0x12;
}

// What answer to wait for after sending a message. Seen on a real B2 FOUR
// (firmware 1.00, 2026-12-08):
// - "Parameter edit enable" is answered with OK.
// - Changing a slot's effect ID is answered with the whole current patch (64 12),
//   not with an acknowledgement. The new effect starts with its default values.
// - Other parameter edits are echoed (64 20 01) only when the value changes.
//   If the pedal already has that value (e.g. the effect's default), nothing
//   comes back, so no answer is not an error.
// Returns { match(data) -> boolean, required }.
export function expectedReply(bytes) {
  const b = Array.from(bytes);
  if (b[4] === 0x50) return { match: isZoomOk, required: true };
  const isParamEdit = b[4] === 0x64 && b[5] === 0x20 && b[6] === 0x00;
  if (isParamEdit && b[7] < NAME_SLOT && b[8] === PARAM_EFFECT_ID) {
    return { match: isCurrentPatchDump, required: true };
  }
  if (isParamEdit) {
    return {
      match: (data) => {
        const ack = parseParamAck(data);
        return ack !== null && ack.slot === b[7] && ack.param === b[8];
      },
      required: false,
    };
  }
  return { match: () => false, required: false };
}

// --- Patch name and level ---------------------------------------------------

// Characters the pedal allows in a patch name (manual p. 44).
const NAME_CHARS = /^[!%&'+,\-.=_ A-Za-z0-9]*$/;

// null if the name can be sent, otherwise the reason in words.
export function checkPatchName(name, maxLength) {
  if (name.length > maxLength) return `The name can have at most ${maxLength} characters.`;
  if (!NAME_CHARS.test(name)) {
    return "The name can only have A–Z, a–z, 0–9, spaces and ! % & ' + , - . = _";
  }
  return null;
}

// One message per character: F0 52 00 <id> 64 20 00 5F <index> <ASCII> 00 00 00 00 F7.
// This is the same layout as a parameter edit with "slot" 5F, so the pedal
// should acknowledge it the same way. The name is padded with spaces so no
// letters of the old name are left at the end (GUESS).
export const NAME_SLOT = 0x5f;
export function patchNameMessages(deviceId, name, length) {
  return [...name.padEnd(length, ' ')].map((ch, i) => paramEdit(deviceId, NAME_SLOT, i, ch.charCodeAt(0)));
}

// F0 52 00 <id> 64 20 00 64 00 <level> 00 00 00 00 F7
export const PATCH_SLOT = 0x64;
export const PATCH_PARAM_LEVEL = 0x00;
export function patchLevelMessage(deviceId, level) {
  return paramEdit(deviceId, PATCH_SLOT, PATCH_PARAM_LEVEL, level);
}

// --- Recipe values to the pedal's raw values ---------------------------------

const normalise = (text) => String(text).replace(/\s+/g, '').toUpperCase();

// A value text as a number, so "1.6 kHz" and "1600Hz" compare. null if it is not numeric.
function textToNumber(text) {
  const m = /^(-?\d+(?:\.\d+)?)(K?)HZ$/.exec(normalise(text)) ?? /^(-?\d+(?:\.\d+)?)()$/.exec(normalise(text));
  if (!m) return null;
  return Number(m[1]) * (m[2] === 'K' ? 1000 : 1);
}

// The raw number the pedal uses for one knob value.
// param: the effects.json parameter; spec: the matching entry in zoom-b2four-midi.json.
//   index:  raw = position in the param's list, or value - min for a range
//   linear: raw = round((value - start) / step), clamped to 0..(max - start) / step
//   table:  raw = position of the value text in spec.values; if the exact text
//           is missing, the nearest numeric value (the pedal has fewer steps
//           than effects.json for some knobs)
export function rawValue(param, spec, value) {
  if (spec.raw === 'index') {
    if (param.type === 'list') {
      const i = param.values.findIndex((v) => normalise(v) === normalise(value));
      if (i === -1) throw new RangeError(`${param.name}: ${value} is not in the list`);
      return i;
    }
    const factor = 10 ** (param.decimals ?? 0);
    return Math.round((value - param.min) * factor);
  }
  if (spec.raw === 'linear') {
    const steps = Math.round((spec.max - spec.start) / spec.step);
    return Math.min(steps, Math.max(0, Math.round((value - spec.start) / spec.step)));
  }
  if (spec.raw === 'table') {
    const exact = spec.values.findIndex((v) => normalise(v) === normalise(value));
    if (exact !== -1) return exact;
    const target = typeof value === 'number' ? value : textToNumber(value);
    if (target === null) throw new RangeError(`${param.name}: ${value} is not in the pedal's list`);
    let best = -1;
    let bestDistance = Infinity;
    spec.values.forEach((v, i) => {
      const n = textToNumber(v);
      if (n !== null && Math.abs(n - target) < bestDistance) {
        best = i;
        bestDistance = Math.abs(n - target);
      }
    });
    if (best === -1) throw new RangeError(`${param.name}: no numeric values to round ${value} to`);
    return best;
  }
  throw new Error(`Unknown raw value type "${spec.raw}"`);
}

// Slot 0 on the pedal is the first effect in the chain (input side):
// checked on a real B2 FOUR, 2026-12-08.
export function pedalSlotFor(recipeIndex, recipeLength, firstSlotIsInput = true) {
  return firstSlotIsInput ? recipeIndex : recipeLength - 1 - recipeIndex;
}

// All messages that put a recipe into the pedal's current patch, in order.
// effectsById: Map of effects.json effects; midiMap: zoom-b2four-midi.json "effects".
// options.clearSlotsUpTo: empty the pedal slots after the recipe, up to this many slots.
// options.name / options.level: also set the patch name (padded to
// options.nameLength) and level; leave them out to keep what the pedal has.
// Returns [{ bytes, label }], where label says in words what the message does.
export function recipeToMessages(recipe, effectsById, midiMap, deviceId, options = {}) {
  const firstSlotIsInput = options.firstSlotIsInput ?? true;
  const messages = [{ bytes: editEnable(deviceId), label: 'Parameter edit enable' }];
  if (options.name !== undefined) {
    const length = options.nameLength ?? options.name.length;
    patchNameMessages(deviceId, options.name, length).forEach((bytes, i) => {
      messages.push({ bytes, label: `Patch name character ${i + 1}` });
    });
  }
  if (options.level !== undefined) {
    messages.push({ bytes: patchLevelMessage(deviceId, options.level), label: `Patch level = ${options.level}` });
  }
  recipe.slots.forEach((slot, index) => {
    const effect = effectsById.get(slot.effectId);
    const map = midiMap[slot.effectId];
    if (!effect || !map) throw new Error(`No MIDI data for effect "${slot.effectId}"`);
    const pedalSlot = pedalSlotFor(index, recipe.slots.length, firstSlotIsInput);
    const where = `Slot ${index + 1} (pedal slot ${pedalSlot})`;
    messages.push({
      bytes: paramEdit(deviceId, pedalSlot, PARAM_EFFECT_ID, Number(map.zoomId)),
      label: `${where}: effect ${effect.name}`,
    });
    effect.params.forEach((param, i) => {
      const value = slot.values[param.name];
      const raw = rawValue(param, map.params[i], value);
      messages.push({
        bytes: paramEdit(deviceId, pedalSlot, FIRST_KNOB + i, raw),
        label: `${where}: ${param.name} = ${value}`,
      });
    });
    messages.push({
      bytes: paramEdit(deviceId, pedalSlot, PARAM_ON_OFF, slot.off ? 0 : 1),
      label: `${where}: effect ${slot.off ? 'off' : 'on'}`,
    });
  });
  // GUESS: an empty slot has effect ID 0 (as in the patch dumps), so setting
  // ID 0 empties the slots after the recipe and no old effects are left over.
  // If the slot was empty already the pedal may not answer, so it is optional.
  if (options.clearSlotsUpTo !== undefined) {
    for (let index = recipe.slots.length; index < options.clearSlotsUpTo; index++) {
      const pedalSlot = pedalSlotFor(index, options.clearSlotsUpTo, firstSlotIsInput);
      messages.push({
        bytes: paramEdit(deviceId, pedalSlot, PARAM_EFFECT_ID, 0),
        label: `Pedal slot ${pedalSlot}: empty`,
        optional: true,
      });
    }
  }
  return messages;
}
