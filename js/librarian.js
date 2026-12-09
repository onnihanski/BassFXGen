// Pedal librarian (#98): the memory slots of a backup file as a list you can
// browse and search. Pure, no DOM, no MIDI: nothing here talks to the pedal.

import { BACKUP_FORMAT, BACKUP_VERSION, hexToBytes, parsePTCF, isEmptyPatch, isSkippedId, patchToRecipe } from './zoom-patch.js';
import { PEDALS } from './pedals.js';
import { encodeRecipe } from './share-link.js';

const hexId = (zoomId) => `0x${zoomId.toString(16).toUpperCase().padStart(8, '0')}`;

// The pedal profile for a backup's pedal name ("B2 FOUR"), or null.
export function profileForBackup(pedalName) {
  return Object.values(PEDALS).find((p) => p.midiName === pedalName) ?? null;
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

// A backup file's JSON (already parsed) as { pedalName, profile, firmware, createdAt,
// patchesPerBank, slots } sorted by slot number. Throws an Error with a readable
// message if the file is not a BassFXGen backup.
export function readBackup(json) {
  if (!json || typeof json !== 'object' || json.format !== BACKUP_FORMAT) {
    throw new Error('This is not a BassFXGen pedal backup (made with "Back up all patches").');
  }
  if (json.version > BACKUP_VERSION) {
    throw new Error(`This backup is version ${json.version}; this page reads version ${BACKUP_VERSION}. Reload the page to update it.`);
  }
  if (!Array.isArray(json.patches) || json.patches.length === 0) throw new Error('The backup has no patches.');
  const patchesPerBank = Number.isInteger(json.patchesPerBank) && json.patchesPerBank > 0 ? json.patchesPerBank : 10;
  const slots = json.patches
    .filter((p) => p && Number.isInteger(p.number))
    .map(readSlot)
    .sort((a, b) => a.number - b.number);
  return {
    pedalName: String(json.pedal ?? ''),
    profile: profileForBackup(json.pedal),
    firmware: json.firmware ?? null,
    createdAt: json.createdAt ?? null,
    patchesPerBank,
    slots,
  };
}

// Zoom effect ID -> { id, name, category } for one pedal. effects: effects.json
// list; midiMap: the "effects" object of the pedal's MIDI file (or null: no names).
export function effectLookup(effects, midiMap) {
  const lookup = new Map();
  if (!midiMap) return lookup;
  const byId = new Map(effects.map((e) => [e.id, e]));
  for (const [id, map] of Object.entries(midiMap)) {
    const effect = byId.get(id);
    if (effect) lookup.set(Number(map.zoomId), { id, name: effect.name, category: effect.category });
  }
  return lookup;
}

// An effect of a slot with its name: known effects get name and category,
// unknown ones (e.g. an add-on we have no data for) show their Zoom ID.
export function nameEffect(effect, lookup) {
  const known = lookup.get(effect.zoomId);
  return known
    ? { ...effect, effectId: known.id, name: known.name, category: known.category, known: true }
    : { ...effect, effectId: null, name: hexId(effect.zoomId), category: null, known: false };
}

// Slots grouped by bank: [{ bank (0-based), first, last, slots, used }].
export function groupByBank(slots, patchesPerBank) {
  const banks = new Map();
  for (const slot of slots) {
    const bank = Math.floor((slot.number - 1) / patchesPerBank);
    if (!banks.has(bank)) {
      banks.set(bank, { bank, first: bank * patchesPerBank + 1, last: (bank + 1) * patchesPerBank, slots: [], used: 0 });
    }
    const group = banks.get(bank);
    group.slots.push(slot);
    if (!slot.empty) group.used++;
  }
  return [...banks.values()].sort((a, b) => a.bank - b.bank);
}

const fold = (text) => String(text).toLowerCase().replace(/\s+/g, ' ').trim();

// The slots that match a filter: { text, category, show: 'all' | 'used' | 'empty' }.
// text matches the patch name, an effect name or the slot number; every word must match.
export function filterSlots(slots, filter, lookup) {
  const words = fold(filter.text ?? '').split(' ').filter(Boolean);
  const category = filter.category || null;
  const show = filter.show ?? 'all';
  return slots.filter((slot) => {
    if (show === 'used' && slot.empty) return false;
    if (show === 'empty' && !slot.empty) return false;
    const effects = slot.effects.map((e) => nameEffect(e, lookup));
    if (category && !effects.some((e) => e.category === category)) return false;
    if (words.length === 0) return true;
    const haystack = [fold(slot.name), ...effects.map((e) => fold(e.name))];
    return words.every((w) => String(slot.number) === w || haystack.some((h) => h.includes(w)));
  });
}

// Counts for the summary line: { total, used, empty, unreadable }.
export function backupStats(slots) {
  const unreadable = slots.filter((s) => s.error).length;
  const empty = slots.filter((s) => s.empty).length;
  return { total: slots.length, used: slots.length - empty - unreadable, empty, unreadable };
}

// The slot as a recipe with knob values, for the detail view. Returns
// { recipe, notes } or null when the pedal has no MIDI data or the patch can't be read.
export function slotRecipe(slot, effects, midiMap, pedalId) {
  if (!slot.data || slot.error || !midiMap) return null;
  return patchToRecipe(parsePTCF(slot.data), effects, midiMap, pedalId);
}

// The generator's address for a slot's recipe (#99): a share link (share-link.js),
// so the generator opens it as an editable recipe. base: the generator page's URL.
export function slotLink(recipe, effectsById, pedal, base) {
  const url = new URL('index.html', base);
  url.hash = encodeRecipe(recipe, effectsById, pedal);
  return url.href;
}

// The file name "Back up all patches" uses, e.g. b2-four-backup-2026-12-09.json.
export function backupFileName(pedalName, createdAt) {
  return `${String(pedalName).replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-backup-${String(createdAt).slice(0, 10)}.json`;
}

// --- Compare two backups (#100) ----------------------------------------------

const sameBytes = (a, b) => a && b && a.length === b.length && a.every((v, i) => v === b[i]);
const bytesKey = (data) => (data ? Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('') : '');

function effectWords(slot, lookup) {
  return slot.effects.map((e) => nameEffect(e, lookup).name).join(', ') || 'no effects';
}

// The first knob that differs between two slots with the same effects, in words,
// e.g. "CHORUS RATE 12 → 20", or null when it can't be said (no MIDI data).
function firstKnobChange(before, after, context) {
  const { effects, midiMap, pedalId } = context;
  const a = slotRecipe(before, effects, midiMap, pedalId);
  const b = slotRecipe(after, effects, midiMap, pedalId);
  if (!a || !b || a.recipe.slots.length !== b.recipe.slots.length) return null;
  const changes = [];
  a.recipe.slots.forEach((slotA, i) => {
    const slotB = b.recipe.slots[i];
    if (Boolean(slotA.off) !== Boolean(slotB.off)) changes.push(`${slotA.name} turned ${slotB.off ? 'off' : 'on'}`);
    for (const [name, value] of Object.entries(slotA.values)) {
      if (slotB.values[name] !== value) changes.push(`${slotA.name} ${name} ${value} → ${slotB.values[name]}`);
    }
  });
  return changes;
}

// Per slot number, what changed from `before` to `after` (both from readBackup).
// kinds: same, new, emptied, moved, copied, renamed, effects, knobs, other, unreadable.
// Returns [{ number, kind, text, from? }] in slot order. context: { lookup, effects,
// midiMap, pedalId } as for the page (midiMap null = no knob details).
export function diffBackups(before, after, context) {
  const { lookup } = context;
  const beforeByNumber = new Map(before.slots.map((s) => [s.number, s]));
  const beforeByBytes = new Map();
  for (const s of before.slots) {
    if (s.data && !s.empty && !beforeByBytes.has(bytesKey(s.data))) beforeByBytes.set(bytesKey(s.data), s);
  }
  const numbers = [...new Set([...before.slots, ...after.slots].map((s) => s.number))].sort((x, y) => x - y);
  return numbers.map((number) => {
    const a = beforeByNumber.get(number);
    const b = after.slots.find((s) => s.number === number);
    if (!a) return { number, kind: 'new', text: 'Not in the older backup' };
    if (!b) return { number, kind: 'emptied', text: 'Not in the newer backup' };
    if (a.error || b.error) return { number, kind: 'unreadable', text: 'Can’t compare: a patch could not be read' };
    if (sameBytes(a.data, b.data)) return { number, kind: 'same', text: 'No change' };
    if (!b.empty) {
      const source = beforeByBytes.get(bytesKey(b.data));
      if (source && source.number !== number) {
        const stayed = sameBytes(after.slots.find((s) => s.number === source.number)?.data, source.data);
        return stayed
          ? { number, kind: 'copied', from: source.number, text: `Copied here from slot ${source.number}` }
          : { number, kind: 'moved', from: source.number, text: `Moved here from slot ${source.number}` };
      }
    }
    if (a.empty && !b.empty) return { number, kind: 'new', text: `New: ${b.name} (${effectWords(b, lookup)})` };
    if (!a.empty && b.empty) return { number, kind: 'emptied', text: `Emptied (was ${a.name})` };
    const renamed = a.name !== b.name ? `renamed from “${a.name}”` : null;
    const sameChain = a.effects.length === b.effects.length
      && a.effects.every((e, i) => e.zoomId === b.effects[i].zoomId && e.position === b.effects[i].position);
    if (!sameChain) {
      const text = `Effects were ${effectWords(a, lookup)}. Now ${effectWords(b, lookup)}`;
      return { number, kind: 'effects', text: renamed ? `${text}; ${renamed}` : text };
    }
    const knobs = firstKnobChange(a, b, context);
    if (knobs === null || knobs.length) {
      const text = knobs === null ? 'Knob settings changed'
        : `${knobs.slice(0, 3).join('; ')}${knobs.length > 3 ? `; and ${knobs.length - 3} more` : ''}`;
      return { number, kind: 'knobs', text: renamed ? `${text}; ${renamed}` : text };
    }
    if (renamed) return { number, kind: 'renamed', text: `Renamed from “${a.name}”` };
    return { number, kind: 'other', text: 'Other settings changed (for example the patch level)' };
  });
}

// How many slots of each kind: { same: 280, knobs: 12, ... }.
export function diffCounts(diff) {
  const counts = {};
  for (const { kind } of diff) counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
}

// Which backup is older, by createdAt (the first one if a date is missing).
export function orderByDate(a, b) {
  const ta = Date.parse(a.createdAt ?? '');
  const tb = Date.parse(b.createdAt ?? '');
  return Number.isFinite(ta) && Number.isFinite(tb) && tb < ta ? [b, a] : [a, b];
}
