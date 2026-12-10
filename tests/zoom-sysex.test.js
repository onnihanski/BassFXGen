import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  IDENTITY_REQUEST, parseIdentityReply, encode7, decode7, paramEdit, parseParamAck,
  editEnable, rawValue, recipeToMessages, pedalSlotFor, toHex,
  checkPatchName, patchNameMessages, patchLevelMessage, expectedReply,
} from '../js/zoom-sysex.js';
import { generateRandom } from '../js/generator.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
const midi = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/midi.json', import.meta.url))).effects;
const effectsById = new Map(effects.map((e) => [e.id, e]));

const B2 = 0x6e;

test('identity request is the universal one', () => {
  assert.equal(toHex(IDENTITY_REQUEST), 'F0 7E 7F 06 01 F7');
});

test('identity reply of a B2 FOUR is recognised', () => {
  // Same layout as the MS-50G+ example in zoom-explorer, with the B2 FOUR model 21 00.
  const reply = [0xf0, 0x7e, 0x00, 0x06, 0x02, 0x52, 0x6e, 0x00, 0x21, 0x00, 0x31, 0x2e, 0x31, 0x30, 0xf7];
  const id = parseIdentityReply(reply);
  assert.equal(id.pedal.name, 'B2 FOUR');
  assert.equal(id.version, '1.10');
});

test('unknown devices and other messages are not taken for a pedal', () => {
  const other = [0xf0, 0x7e, 0x00, 0x06, 0x02, 0x41, 0x6e, 0x00, 0x21, 0x00, 0x31, 0x2e, 0x30, 0x30, 0xf7];
  assert.equal(parseIdentityReply(other).pedal, null);
  assert.equal(parseIdentityReply([0xf0, 0x52, 0x00, 0x6e, 0x00, 0x00, 0xf7]), null);
});

test('encode7 and decode7 round trip, all bytes below 0x80', () => {
  for (const v of [0, 1, 127, 128, 16383, 0x0a000010, 0x0c000060]) {
    const bytes = encode7(v);
    assert.equal(bytes.length, 5);
    assert.ok(bytes.every((b) => b < 0x80));
    assert.equal(decode7(bytes), v);
  }
  assert.throws(() => encode7(-1));
  assert.throws(() => encode7(1.5));
});

test('parameter edit message has the documented layout', () => {
  // zoom-explorer README: F0 52 00 6E 64 20 00 <slot> <param> <LSB> <MSB> 00 00 00 F7
  assert.equal(toHex(paramEdit(B2, 2, 3, 200)), 'F0 52 00 6E 64 20 00 02 03 48 01 00 00 00 F7');
  assert.equal(toHex(editEnable(B2)), 'F0 52 00 6E 50 F7');
});

test('acknowledgement is parsed', () => {
  const ack = [0xf0, 0x52, 0x00, 0x6e, 0x64, 0x20, 0x01, 0x02, 0x03, 0x48, 0x01, 0x00, 0x00, 0x00, 0xf7];
  assert.deepEqual(parseParamAck(ack), { slot: 2, param: 3, value: 200 });
  assert.equal(parseParamAck(paramEdit(B2, 2, 3, 200)), null); // our own request is not an ack
});

test('every effect in effects.json has MIDI data with one entry per parameter', () => {
  for (const effect of effects) {
    const map = midi[effect.id];
    assert.ok(map, `${effect.id} has no MIDI data`);
    assert.match(map.zoomId, /^0x[0-9A-F]{8}$/);
    assert.deepEqual(map.params.map((p) => p.name), effect.params.map((p) => p.name), effect.id);
  }
});

test('Zoom effect IDs are unique', () => {
  const ids = Object.values(midi).map((m) => m.zoomId);
  assert.equal(new Set(ids).size, ids.length);
});

// Every value effects.json allows, for a parameter.
function allValues(param) {
  if (param.type === 'list') return param.values;
  const factor = 10 ** (param.decimals ?? 0);
  const steps = Math.round((param.max - param.min) * factor);
  return Array.from({ length: steps + 1 }, (_, i) => Math.round(param.min * factor + i) / factor);
}

test('every allowed value maps to a raw value inside the pedal range, in order', () => {
  for (const effect of effects) {
    effect.params.forEach((param, i) => {
      const spec = midi[effect.id].params[i];
      const raws = allValues(param).map((v) => rawValue(param, spec, v));
      for (const raw of raws) {
        assert.ok(Number.isInteger(raw) && raw >= 0, `${effect.id} ${param.name}: raw ${raw}`);
        if (spec.values) assert.ok(raw < spec.values.length, `${effect.id} ${param.name}: raw ${raw}`);
      }
      // Numeric ranges never go backwards (rounding may repeat a raw value).
      if (param.type === 'range') {
        for (let j = 1; j < raws.length; j++) {
          assert.ok(raws[j] >= raws[j - 1], `${effect.id} ${param.name} not in order at ${j}`);
        }
      }
    });
  }
});

test('raw values for known cases', () => {
  const p = (id, name) => {
    const effect = effectsById.get(id);
    const i = effect.params.findIndex((x) => x.name === name);
    return [effect.params[i], midi[id].params[i]];
  };
  assert.equal(rawValue(...p('dynamic-compressor', 'ATTACK'), 'FAST'), 1);
  assert.equal(rawValue(...p('dynamic-compressor', 'TONE'), 37), 37);
  // GEQ: the pedal steps 0.5 dB, so 1.2 rounds to 1.0 = raw 26 from -12.0
  assert.equal(rawValue(...p('bass-graphic-eq', '50Hz'), 1.2), 26);
  // Delay: 1–600 ms in 1 ms steps, then 10 ms steps
  assert.equal(rawValue(...p('delay', 'TIME'), 600), 599);
  assert.equal(rawValue(...p('delay', 'TIME'), 610), 600);
  assert.equal(rawValue(...p('delay', 'TIME'), 612), 600);
  assert.equal(rawValue(...p('dual-compressor', 'FREQ'), '1.0 kHz'), rawValue(...p('dual-compressor', 'FREQ'), '1.0kHz'));
});

test('slot order guess and its reverse', () => {
  assert.deepEqual([0, 1, 2].map((i) => pedalSlotFor(i, 3)), [0, 1, 2]);
  assert.deepEqual([0, 1, 2].map((i) => pedalSlotFor(i, 3, false)), [2, 1, 0]);
});

test('a recipe becomes edit enable + effect, knobs and on for each slot', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const recipe = generateRandom(effects, seed, { includePedal: true });
    const messages = recipeToMessages(recipe, effectsById, midi, B2);
    const knobs = recipe.slots.reduce((n, s) => n + effectsById.get(s.effectId).params.length, 0);
    assert.equal(messages.length, 1 + recipe.slots.length * 2 + knobs);
    assert.deepEqual(messages[0].bytes, editEnable(B2));
    for (const { bytes } of messages) {
      assert.equal(bytes[0], 0xf0);
      assert.equal(bytes.at(-1), 0xf7);
      assert.ok(bytes.slice(1, -1).every((b) => b >= 0 && b < 0x80), `seed ${seed}: data byte >= 0x80`);
    }
    // The first slot's first message sets the effect ID.
    const first = messages[1].bytes;
    assert.equal(first[8], 1);
    assert.equal(decode7(first.slice(9, 14)), Number(midi[recipe.slots[0].effectId].zoomId));
  }
});

test('patch names: allowed characters and length', () => {
  assert.equal(checkPatchName("Funk slap_2 !%&'+,-.=", 32), null);
  assert.equal(checkPatchName('Funk', 16), null);
  assert.match(checkPatchName('Ääni', 16), /only have/);
  assert.match(checkPatchName('x'.repeat(17), 16), /at most 16/);
});

test('patch name is one message per character, padded with spaces', () => {
  const msgs = patchNameMessages(B2, 'Ab', 4);
  assert.deepEqual(msgs.map(toHex), [
    'F0 52 00 6E 64 20 00 5F 00 41 00 00 00 00 F7',
    'F0 52 00 6E 64 20 00 5F 01 62 00 00 00 00 F7',
    'F0 52 00 6E 64 20 00 5F 02 20 00 00 00 00 F7',
    'F0 52 00 6E 64 20 00 5F 03 20 00 00 00 00 F7',
  ]);
});

test('patch level message', () => {
  assert.equal(toHex(patchLevelMessage(B2, 80)), 'F0 52 00 6E 64 20 00 64 00 50 00 00 00 00 F7');
});

test('name and level are sent only when given, right after edit enable', () => {
  const recipe = generateRandom(effects, 7);
  const plain = recipeToMessages(recipe, effectsById, midi, B2);
  const full = recipeToMessages(recipe, effectsById, midi, B2, { name: 'Test', nameLength: 16, level: 90 });
  assert.equal(full.length, plain.length + 16 + 1);
  assert.equal(full[1].bytes[7], 0x5f);
  assert.equal(full[17].bytes[7], 0x64);
  assert.equal(full[17].bytes[9], 90);
});

// Messages from a real B2 FOUR (firmware 1.00), MIDI log 2026-12-08.
const fromHex = (text) => text.split(' ').map((h) => parseInt(h, 16));

test('real pedal: firmware 1.00 identity reply', () => {
  const id = parseIdentityReply(fromHex('F0 7E 00 06 02 52 6E 00 21 00 31 2E 30 30 F7'));
  assert.equal(id.pedal.name, 'B2 FOUR');
  assert.equal(id.version, '1.00');
});

test('real pedal: an effect change is answered with the patch dump, not an echo', () => {
  const sent = fromHex('F0 52 00 6E 64 20 00 00 01 10 01 00 08 00 F7'); // ZNR into slot 0
  const { match, required } = expectedReply(sent);
  assert.equal(required, true);
  const dumpStart = fromHex('F0 52 00 6E 64 12 00 40 06 00 50 54 43 46 24 01');
  assert.ok(match([...dumpStart, 0x00, 0xf7]));
  assert.ok(!match(fromHex('F0 52 00 6E 64 20 01 00 01 10 01 00 08 00 F7')));
});

test('real pedal: a knob edit is echoed, and no echo is allowed', () => {
  const sent = fromHex('F0 52 00 6E 64 20 00 01 02 58 00 00 00 00 F7'); // GAIN = 88
  const { match, required } = expectedReply(sent);
  assert.equal(required, false); // e.g. ATTACK = BOOST (the default) got no echo
  assert.ok(match(fromHex('F0 52 00 6E 64 20 01 01 02 58 00 00 00 00 F7')));
  assert.ok(!match(fromHex('F0 52 00 6E 64 20 01 01 03 58 00 00 00 00 F7')));
  // The pedal also sends edits made on the pedal itself; they are not echoes.
  assert.ok(!match(fromHex('F0 52 00 6E 64 20 00 01 02 58 00 00 00 00 F7')));
});

test('real pedal: name characters and patch level are optional echoes, edit enable is required', () => {
  assert.equal(expectedReply(patchNameMessages(B2, 'T', 1)[0]).required, false);
  assert.equal(expectedReply(patchLevelMessage(B2, 100)).required, false);
  const enable = expectedReply(editEnable(B2));
  assert.equal(enable.required, true);
  assert.ok(enable.match(fromHex('F0 52 00 6E 00 00 F7')));
});

test('slots after a short recipe are emptied (effect ID 0), as optional messages', () => {
  const recipe = { seed: 1, slots: generateRandom(effects, 3).slots.slice(0, 2) };
  const msgs = recipeToMessages(recipe, effectsById, midi, B2, { clearSlotsUpTo: 5 });
  const clears = msgs.filter((m) => m.optional);
  assert.deepEqual(clears.map((m) => toHex(m.bytes)), [2, 3, 4].map((slot) =>
    `F0 52 00 6E 64 20 00 0${slot} 01 00 00 00 00 00 F7`));
  assert.equal(recipeToMessages(recipe, effectsById, midi, B2).filter((m) => m.optional).length, 0);
});

test('an effect turned off is sent with the on/off parameter at 0 (#38)', () => {
  const recipe = generateRandom(effects, 3);
  recipe.slots[1].off = true;
  const labels = recipeToMessages(recipe, effectsById, midi, B2).map((m) => m.label);
  assert.ok(labels.includes('Slot 1 (pedal slot 0): effect on'));
  assert.ok(labels.includes('Slot 2 (pedal slot 1): effect off'));
});
