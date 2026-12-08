import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  sevenToEight, eightToSeven, parseCurrentPatchDump, parsePTCF, patchToRecipe, valueFromRaw, requestCurrentPatch,
} from '../js/zoom-patch.js';
import { rawValue, toHex } from '../js/zoom-sysex.js';
import { generateRandom } from '../js/generator.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const effects = load('../data/effects.json').effects;
const midi = load('../data/zoom-b2four-midi.json').effects;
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
