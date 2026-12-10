import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  sevenToEight, eightToSeven, parseCurrentPatchDump, parsePTCF, patchToRecipe, valueFromRaw, requestCurrentPatch,
} from '../js/zoom-patch.js';
import { rawValue, toHex } from '../js/zoom-sysex.js';
import { generateRandom } from '../js/generator.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const effects = load('../vendor/msplus-kit/data/b2four/effects.json').effects;
const midi = load('../vendor/msplus-kit/data/b2four/midi.json').effects;
const fixtures = load('./fixtures/b2four-patch-dumps.json');

// Expand the "..." run of zeros in a fixture to the full message length.
function dump(i) {
  const [head, tail] = fixtures.dumps[i].hex.split(' ... ').map((t) => t.split(' ').map((h) => parseInt(h, 16)));
  return [...head, ...new Array(fixtures.totalLength - head.length - tail.length).fill(0), ...tail];
}

test('7-bit packing round trip', () => {
  const data = Uint8Array.from({ length: 50 }, (_, i) => (i * 37) & 0xff);
  const seven = eightToSeven(data);
  assert.ok(seven.every((b) => b < 0x80));
  assert.deepEqual(Array.from(sevenToEight(seven)), Array.from(data));
});

test('real dumps: checksum matches and the patch is PTCF', () => {
  for (let i = 0; i < fixtures.dumps.length; i++) {
    const parsed = parseCurrentPatchDump(dump(i));
    assert.ok(parsed, `dump ${i}`);
    assert.equal(parsed.checksumOk, true, `dump ${i} checksum`);
    assert.equal(parsed.data.length, 832);
  }
});

test('real dump 1: ZOOM NOISE REDUCTION alone, at its defaults', () => {
  const patch = parsePTCF(parseCurrentPatchDump(dump(0)).data);
  assert.equal(patch.name, 'Tididi');
  const { recipe, notes } = patchToRecipe(patch, effects, midi, 'b2four');
  assert.deepEqual(recipe.slots.map((s) => s.effectId), ['zoom-noise-reduction']);
  // zoom-explorer's defaults: DETECT EFXIN, DEPTH 100, THRSHLD 30, DECAY 0
  assert.deepEqual(recipe.slots[0].values, { DETECT: 'EFXIN', DEPTH: 100, THRSHLD: 30, DECAY: 0 });
  assert.deepEqual(notes, []);
});

test('real dump 2: the three effects with the values that were sent', () => {
  const patch = parsePTCF(parseCurrentPatchDump(dump(1)).data);
  const { recipe, notes } = patchToRecipe(patch, effects, midi, 'b2four');
  assert.deepEqual(recipe.slots.map((s) => s.effectId), ['zoom-noise-reduction', 'dark-overdrive', 'dark-preamp']);
  assert.deepEqual(recipe.slots[0].values, { DETECT: 'GTRIN', DEPTH: 68, THRSHLD: 43, DECAY: 29 });
  assert.deepEqual(recipe.slots[1].values, { GAIN: 88, ATTACK: 'BOOST', BLEND: 51, VOL: 64 });
  // DARK PREAMP was just inserted, so it is at its defaults (50 …, VOL 65, BOOST OFF)
  assert.equal(recipe.slots[2].values.VOL, 65);
  assert.equal(recipe.slots[2].values.BOOST, 'OFF');
  assert.equal(recipe.seed, null);
  assert.equal(recipe.source, 'pedal');
  assert.deepEqual(notes, []);
});

test('a broken checksum is reported', () => {
  const bad = dump(1);
  bad[60] ^= 0x01;
  assert.equal(parseCurrentPatchDump(bad).checksumOk, false);
});

test('every value effects.json allows survives raw and back (or rounds to the pedal step)', () => {
  for (const effect of effects) {
    effect.params.forEach((param, i) => {
      const spec = midi[effect.id].params[i];
      const values = param.type === 'list' ? param.values : [param.min, param.max, (param.min + param.max) / 2];
      for (const v of values) {
        const back = valueFromRaw(param, spec, rawValue(param, spec, v));
        assert.notEqual(back.value, undefined, `${effect.id} ${param.name} ${v}`);
        // Some list values are missing from the pedal's table (SOLID PREAMP 48 Hz, 55 Hz; see #27).
        const onPedal = !spec.values || spec.values.some((t) => t.replace(/\s+/g, '').toUpperCase() === String(v).replace(/\s+/g, '').toUpperCase());
        if (param.type === 'list' && onPedal) assert.equal(back.value, v, `${effect.id} ${param.name}`);
        else if (param.type === 'range') assert.ok(back.value >= param.min && back.value <= param.max, `${effect.id} ${param.name}`);
      }
    });
  }
});

test('random recipes: list values and min/max survive the round trip exactly', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const recipe = generateRandom(effects, seed, { includePedal: true });
    for (const slot of recipe.slots) {
      const effect = effects.find((e) => e.id === slot.effectId);
      effect.params.forEach((param, i) => {
        if (param.type !== 'list' || effect.id === 'solid-preamp') return; // see #27
        const spec = midi[effect.id].params[i];
        const back = valueFromRaw(param, spec, rawValue(param, spec, slot.values[param.name]));
        assert.equal(back.value, slot.values[param.name]);
      });
    }
  }
});

test('request message', () => {
  assert.equal(toHex(requestCurrentPatch(0x6e)), 'F0 52 00 6E 64 13 F7');
});

import { requestBankInfo, parseBankInfo, requestSlotPatch, parseSlotPatchDump, makeBackup, hexToBytes } from '../js/zoom-patch.js';

function slotDump(i) {
  const d = fixtures.slotDumps;
  const [head, tail] = d.dumps[i].hex.split(' ... ').map((t) => t.split(' ').map((h) => parseInt(h, 16)));
  return [...head, ...new Array(d.totalLength - head.length - tail.length).fill(0), ...tail];
}

test('bank info request and reply (zoom-explorer MS-50G+ example)', () => {
  assert.equal(toHex(requestBankInfo(0x6e)), 'F0 52 00 6E 44 F7');
  const reply = 'F0 52 00 6E 43 64 00 50 06 64 00 0A 00 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 F7'
    .split(' ').map((h) => parseInt(h, 16));
  assert.deepEqual(parseBankInfo(reply), { patchCount: 100, patchLength: 848, patchesPerBank: 10 });
});

test('slot patch request', () => {
  assert.equal(toHex(requestSlotPatch(0x6e, 25, 6)), 'F0 52 00 6E 46 00 00 19 00 06 00 F7');
  assert.equal(toHex(requestSlotPatch(0x6e, 200, 0)), 'F0 52 00 6E 46 00 00 48 01 00 00 F7');
});

test('real slot dump (auto-save): bank, program, checksum and the three effects', () => {
  const parsed = parseSlotPatchDump(slotDump(0));
  assert.equal(parsed.bank, 25);
  assert.equal(parsed.program, 6);
  assert.equal(parsed.checksumOk, true);
  const { recipe } = patchToRecipe(parsePTCF(parsed.data), effects, midi, 'b2four');
  assert.deepEqual(recipe.slots.map((s) => s.effectId), ['zoom-noise-reduction', 'dark-overdrive', 'dark-preamp']);
  // Saved after all edits, so DARK PREAMP has the sent values
  assert.deepEqual(recipe.slots[2].values, {
    BASS: 61, 'LO-MID': 40, 'HI-MID': 65, TREBLE: 59, BLEND: 68, GAIN: 86, VOL: 66, BOOST: 'LO+HI',
  });
});

test('backup keeps every patch byte for byte, with name and number', () => {
  const parsed = parseSlotPatchDump(slotDump(0));
  const backup = makeBackup({
    pedalName: 'B2 FOUR', firmware: '1.00', patchesPerBank: 10,
    patches: [{ bank: 25, program: 6, data: parsed.data }, { bank: 0, program: 0, data: new Uint8Array(4) }],
    now: new Date('2026-12-08T17:00:00Z'),
  });
  const text = JSON.stringify(backup);
  const back = JSON.parse(text);
  assert.equal(back.format, 'msplus.patch-backup');
  assert.equal(back.patches[0].number, 257);
  assert.equal(back.patches[0].name, 'Tididi');
  assert.deepEqual(back.patches[0].effectIds, ['0x01000090', '0x03000060', '0x04000030']);
  assert.deepEqual(Array.from(hexToBytes(back.patches[0].data)), Array.from(parsed.data));
  // Unreadable data is still kept
  assert.equal(back.patches[1].name, '');
  assert.equal(back.patches[1].data, '00000000');
});

import { buildPatch, isEmptyPatch, slotWriteMessage } from '../js/zoom-patch.js';

const saved = load('./fixtures/b2four-backup-patches.json');
const byId = new Map(effects.map((e) => [e.id, e]));

test('real backup: the empty slot is recognised, Tididi is not', () => {
  assert.equal(isEmptyPatch(parsePTCF(hexToBytes(saved.empty.data))), true);
  assert.equal(isEmptyPatch(parsePTCF(hexToBytes(saved.tididi.data))), false);
});

test('a patch built on the empty slot matches the pedal\'s own Tididi patch', () => {
  const real = hexToBytes(saved.tididi.data);
  const { recipe } = patchToRecipe(parsePTCF(real), effects, midi, 'b2four');
  const built = buildPatch(hexToBytes(saved.empty.data), recipe, byId, midi, 'Tididi', rawValue);
  const differ = [];
  real.forEach((b, i) => { if (built[i] !== b) differ.push(i); });
  // Only PRM2 bytes 246–248 differ: patch settings we don't set (level/tempo),
  // which stay as in the empty slot.
  assert.deepEqual(differ, [246, 247, 248]);
});

test('built patches read back as the same recipe, with amp hidden knobs set', () => {
  const template = hexToBytes(saved.empty.data);
  for (let seed = 1; seed <= 100; seed++) {
    const recipe = generateRandom(effects, seed, { includePedal: true });
    const built = buildPatch(template, recipe, byId, midi, `Seed ${seed}`, rawValue);
    const patch = parsePTCF(built);
    assert.equal(patch.name, `Seed ${seed}`);
    const back = patchToRecipe(patch, effects, midi, 'b2four').recipe;
    assert.deepEqual(back.slots.map((s) => s.effectId), recipe.slots.map((s) => s.effectId));
    for (const [i, slot] of recipe.slots.entries()) {
      const map = midi[slot.effectId];
      for (const { index, default: value } of map.hiddenDefaults ?? []) {
        assert.equal(patch.effects[i].raw[index], value);
      }
    }
  }
});

test('names: 14 characters, padded with spaces, then two zero bytes', () => {
  const built = buildPatch(hexToBytes(saved.empty.data), { slots: [] }, byId, midi, 'Funk', rawValue);
  assert.equal(parsePTCF(built).name, 'Funk');
  const at = Array.from(built).findIndex((b, i) => String.fromCharCode(...built.slice(i, i + 4)) === 'NAME') + 8;
  assert.deepEqual(Array.from(built.slice(at, at + 16)), [...'Funk'].map((c) => c.charCodeAt(0)).concat(Array(10).fill(0x20), [0, 0]));
});

test('slot write message has the same layout as the pedal\'s own slot dump', () => {
  const data = hexToBytes(saved.tididi.data);
  const msg = slotWriteMessage(0x6e, 25, 6, data);
  assert.ok(msg.slice(1, -1).every((b) => b < 0x80));
  const parsed = parseSlotPatchDump(msg);
  assert.equal(parsed.bank, 25);
  assert.equal(parsed.program, 6);
  assert.equal(parsed.checksumOk, true);
  assert.deepEqual(Array.from(parsed.data), Array.from(data));
});

test('an effect turned off is written off and reads back off (#38)', () => {
  const recipe = generateRandom(effects, 3);
  recipe.slots[0].off = true;
  const built = buildPatch(hexToBytes(saved.empty.data), recipe, byId, midi, 'Off test', rawValue);
  const patch = parsePTCF(built);
  assert.equal(patch.effects[0].on, false);
  assert.equal(patch.effects[1].on, true);
  const back = patchToRecipe(patch, effects, midi, 'b2four').recipe;
  assert.equal(back.slots[0].off, true);
  assert.equal('off' in back.slots[1], false);
});
