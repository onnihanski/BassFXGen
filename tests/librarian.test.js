import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBackup, hexToBytes } from '../js/zoom-patch.js';
import {
  readBackup, profileForBackup, effectLookup, nameEffect, groupByBank, filterSlots, backupStats, slotRecipe, slotLink, backupFileName,
  diffBackups, diffCounts, orderByDate,
} from '../js/librarian.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const saved = load('./fixtures/b2four-backup-patches.json');
const effects = load('../vendor/msplus-kit/data/b2four/effects.json').effects;
const midiMap = load('../vendor/msplus-kit/data/b2four/midi.json').effects;
const lookup = effectLookup(effects, midiMap);

// A 20-slot backup (2 banks) made the way the Pedal tab makes one: slot 3 is
// "Tididi", slot 12 is a copy of it, the rest are empty.
function sampleBackup() {
  const patches = [];
  for (let n = 0; n < 20; n++) {
    const data = hexToBytes(n === 2 || n === 11 ? saved.tididi.data : saved.empty.data);
    patches.push({ bank: Math.floor(n / 10), program: n % 10, data });
  }
  // JSON round trip, as when the file is opened again
  return JSON.parse(JSON.stringify(makeBackup({ pedalName: 'B2 FOUR', firmware: '1.00', patchesPerBank: 10, patches })));
}

test('readBackup lists every slot with name, empty flag and effects', () => {
  const backup = readBackup(sampleBackup());
  assert.equal(backup.slots.length, 20);
  assert.equal(backup.profile.id, 'b2four');
  assert.equal(backup.patchesPerBank, 10);
  const tididi = backup.slots[2];
  assert.equal(tididi.number, 3);
  assert.equal(tididi.name, 'Tididi');
  assert.equal(tididi.empty, false);
  assert.ok(tididi.effects.length > 0);
  assert.ok(tididi.effects.every((e) => typeof e.zoomId === 'number' && e.zoomId !== 0));
  assert.equal(backup.slots[0].empty, true);
  assert.equal(backup.slots[0].effects.length, 0);
});

test('readBackup refuses files that are not backups', () => {
  assert.throws(() => readBackup({ format: 'something' }), /not a pedal backup file/);
  assert.throws(() => readBackup(null), /not a pedal backup file/);
  assert.throws(() => readBackup({ format: 'bassfxgen.zoom-backup', version: 1, patches: [] }), /no patches/);
  assert.throws(() => readBackup({ format: 'bassfxgen.zoom-backup', version: 99, patches: [{}] }), /version 99/);
});

test('a slot with broken data is kept and marked', () => {
  const json = sampleBackup();
  json.patches[4].data = 'zz';
  json.patches[5].data = '00112233';
  const backup = readBackup(json);
  assert.equal(backup.slots[4].error, 'No patch data');
  assert.match(backup.slots[5].error, /PTCF/);
  assert.deepEqual(backupStats(backup.slots), { total: 20, used: 2, empty: 16, unreadable: 2 });
});

test('profileForBackup knows both pedals by their MIDI name', () => {
  assert.equal(profileForBackup('B2 FOUR').id, 'b2four');
  assert.equal(profileForBackup('G2/G2X FOUR').id, 'g2four');
  assert.equal(profileForBackup('MS-50G+'), null);
});

test('effects get names from the MIDI data, unknown ones show their ID', () => {
  const { slots } = readBackup(sampleBackup());
  const named = slots[2].effects.map((e) => nameEffect(e, lookup));
  assert.ok(named.every((e) => e.known && e.name && e.category));
  const unknown = nameEffect({ position: 0, on: true, zoomId: 0x12345678 }, lookup);
  assert.equal(unknown.known, false);
  assert.equal(unknown.name, '0x12345678');
  // no MIDI data (G2): nothing is known
  assert.equal(effectLookup(effects, null).size, 0);
});

test('groupByBank makes banks of 10 with used counts', () => {
  const { slots } = readBackup(sampleBackup());
  const banks = groupByBank(slots, 10);
  assert.equal(banks.length, 2);
  assert.deepEqual(banks.map((b) => [b.first, b.last, b.slots.length, b.used]), [[1, 10, 10, 1], [11, 20, 10, 1]]);
});

test('filterSlots matches name, effect name, number, category and show', () => {
  const { slots } = readBackup(sampleBackup());
  const effectName = nameEffect(slots[2].effects[0], lookup).name;
  const category = nameEffect(slots[2].effects[0], lookup).category;
  const numbers = (f) => filterSlots(slots, f, lookup).map((s) => s.number);
  assert.deepEqual(numbers({ text: 'tidi' }), [3, 12]);
  assert.deepEqual(numbers({ text: 'TIDIDI  ' }), [3, 12]);
  assert.deepEqual(numbers({ text: effectName.toLowerCase() }), [3, 12]);
  assert.deepEqual(numbers({ text: '12' }), [12]);
  assert.deepEqual(numbers({ category }), [3, 12]);
  assert.deepEqual(numbers({ show: 'used' }), [3, 12]);
  assert.equal(numbers({ show: 'empty' }).length, 18);
  assert.deepEqual(numbers({ text: 'tididi nosuchword' }), []);
  assert.equal(numbers({}).length, 20);
});

test('slotRecipe opens a slot as a recipe with knob values', () => {
  const { slots } = readBackup(sampleBackup());
  const result = slotRecipe(slots[2], effects, midiMap, 'b2four');
  assert.equal(result.recipe.patchName.trimEnd(), 'Tididi');
  assert.equal(result.recipe.slots.length, slots[2].effects.length);
  assert.equal(slotRecipe(slots[2], effects, null, 'g2four'), null);
});

test('slotLink opens the slot in the generator as a share link', async () => {
  const { decodeRecipe } = await import('../js/share-link.js');
  const { PEDALS } = await import('../js/pedals.js');
  const { slots } = readBackup(sampleBackup());
  const { recipe } = slotRecipe(slots[2], effects, midiMap, 'b2four');
  const byId = new Map(effects.map((e) => [e.id, e]));
  const link = slotLink(recipe, byId, PEDALS.b2four, 'https://onnihanski.github.io/BassFXGen/librarian.html');
  assert.match(link, /^https:\/\/onnihanski\.github\.io\/BassFXGen\/index\.html#v2\/b2four\//);
  const back = decodeRecipe(new URL(link).hash, byId, PEDALS.b2four);
  assert.equal(back.recipe.slots.length, recipe.slots.length);
  assert.deepEqual(back.recipe.slots.map((s) => s.values), recipe.slots.map((s) => s.values));
});

test('backupFileName matches the Pedal tab', () => {
  assert.equal(backupFileName('B2 FOUR', '2026-12-09T18:00:00.000Z'), 'b2-four-backup-2026-12-09.json');
});

test('diffBackups names what changed in each slot', async () => {
  const { buildPatch } = await import('../js/zoom-patch.js');
  const { rawValue } = await import('../js/zoom-sysex.js');
  const byId = new Map(effects.map((e) => [e.id, e]));
  const beforeJson = sampleBackup();
  const afterJson = sampleBackup();
  const tididi = readBackup(beforeJson).slots[2];
  const { recipe } = slotRecipe(tididi, effects, midiMap, 'b2four');
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const build = (r, name) => hex(buildPatch(hexToBytes(saved.empty.data), r, byId, midiMap, name, rawValue));
  // slot 1: new patch; slot 3: emptied; slot 5: Tididi moved from 3 (3 emptied); slot 12: knob changed + renamed;
  // slot 13: renamed only; slot 14: different effects.
  const knobbed = structuredClone(recipe);
  const firstKnob = Object.keys(knobbed.slots[0].values).find((k) => typeof knobbed.slots[0].values[k] === 'number');
  const oldValue = knobbed.slots[0].values[firstKnob];
  knobbed.slots[0].values[firstKnob] = oldValue === 0 ? 1 : oldValue - 1;
  beforeJson.patches[12].data = build(recipe, 'Same Chain');
  beforeJson.patches[13].data = build(recipe, 'Chain A');
  afterJson.patches[0].data = build(recipe, 'Brand New');
  afterJson.patches[2].data = saved.empty.data;
  afterJson.patches[4].data = saved.tididi.data;
  afterJson.patches[11].data = build(knobbed, 'Tididi 2');
  afterJson.patches[12].data = build(recipe, 'Other Name');
  afterJson.patches[13].data = build({ ...recipe, slots: recipe.slots.slice(1) }, 'Chain A');
  const diff = diffBackups(readBackup(beforeJson), readBackup(afterJson), { lookup, effects, midiMap, pedalId: 'b2four' });
  const at = (n) => diff.find((d) => d.number === n);
  assert.equal(at(1).kind, 'new');
  assert.match(at(1).text, /Brand New/);
  assert.equal(at(2).kind, 'same');
  assert.equal(at(3).kind, 'emptied');
  assert.match(at(3).text, /Tididi/);
  assert.deepEqual([at(5).kind, at(5).from], ['moved', 3]);
  assert.equal(at(12).kind, 'knobs');
  assert.ok(at(12).text.includes(`${firstKnob} ${oldValue} →`), at(12).text);
  assert.match(at(12).text, /renamed from “Tididi”/);
  assert.equal(at(13).kind, 'renamed');
  assert.equal(at(14).kind, 'effects');
  assert.match(at(14).text, /^Effects were .+\. Now .+/);
  const counts = diffCounts(diff);
  assert.equal(counts.same, 14);
  // a copy: the source slot still has the patch
  const copyJson = sampleBackup();
  copyJson.patches[6].data = saved.tididi.data;
  const copied = diffBackups(readBackup(sampleBackup()), readBackup(copyJson), { lookup, effects, midiMap, pedalId: 'b2four' });
  assert.deepEqual([copied[6].kind, copied[6].from, copied[6].text], ['copied', 3, 'Copied here from slot 3']);
  assert.equal(Object.values(counts).reduce((s, n) => s + n, 0), 20);
});

test('diffBackups without MIDI data still sees knob changes', () => {
  const before = readBackup(sampleBackup());
  const afterJson = sampleBackup();
  const bytes = hexToBytes(afterJson.patches[2].data);
  const edtb = Array.from(bytes).findIndex((_, i) => String.fromCharCode(...bytes.slice(i, i + 4)) === 'EDTB');
  bytes[edtb + 8 + 5] ^= 0x10; // a knob bit in the first effect entry
  afterJson.patches[2].data = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const diff = diffBackups(before, readBackup(afterJson), { lookup: new Map(), effects: [], midiMap: null, pedalId: 'g2four' });
  assert.deepEqual([diff[2].kind, diff[2].text], ['knobs', 'Knob settings changed']);
});

test('orderByDate puts the older backup first', () => {
  const a = { createdAt: '2026-12-09T10:00:00Z' };
  const b = { createdAt: '2026-11-01T10:00:00Z' };
  assert.deepEqual(orderByDate(a, b), [b, a]);
  assert.deepEqual(orderByDate(b, a), [b, a]);
  assert.deepEqual(orderByDate({}, a), [{}, a]);
});
