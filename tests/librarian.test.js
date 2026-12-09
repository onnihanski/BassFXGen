import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBackup, hexToBytes } from '../js/zoom-patch.js';
import {
  readBackup, profileForBackup, effectLookup, nameEffect, groupByBank, filterSlots, backupStats, slotRecipe, slotLink, backupFileName,
} from '../js/librarian.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const saved = load('./fixtures/b2four-backup-patches.json');
const effects = load('../data/effects.json').effects;
const midiMap = load('../data/zoom-b2four-midi.json').effects;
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
  assert.throws(() => readBackup({ format: 'something' }), /not a BassFXGen pedal backup/);
  assert.throws(() => readBackup(null), /not a BassFXGen pedal backup/);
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
