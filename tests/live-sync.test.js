import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { recipeToMessages, paramEdit, PARAM_EFFECT_ID } from '../js/zoom-sysex.js';
import { liveDiff, applySent, applyIncoming, paramKey } from '../js/live-sync.js';
import { generateRandom } from '../js/generator.js';
import { removeSlot } from '../js/chain-edit.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
const midi = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/midi.json', import.meta.url))).effects;
const effectsById = new Map(effects.map((e) => [e.id, e]));
const B2 = 0x6e;
const toMessages = (recipe, extras = {}) =>
  recipeToMessages(recipe, effectsById, midi, B2, { ...extras, clearSlotsUpTo: 5 });
const allOk = (messages) => messages.map(() => true);
const copy = (recipe) => structuredClone(recipe);

// A recipe with at least 3 effects whose first effect has a range knob.
function sample() {
  for (let seed = 1; ; seed++) {
    const recipe = generateRandom(effects, seed);
    const first = effectsById.get(recipe.slots[0].effectId);
    if (recipe.slots.length >= 3 && first.params.some((p) => p.type === 'range')) return recipe;
  }
}

function syncedWith(recipe) {
  const messages = toMessages(recipe);
  return applySent(null, messages, allOk(messages));
}

test('when nothing is known, everything is sent', () => {
  const messages = toMessages(sample());
  assert.deepEqual(liveDiff(messages, null), messages);
});

test('when the pedal already matches, nothing is sent', () => {
  const recipe = sample();
  assert.deepEqual(liveDiff(toMessages(recipe), syncedWith(recipe)), []);
});

test('turning one knob sends only that knob', () => {
  const recipe = sample();
  const known = syncedWith(recipe);
  const effect = effectsById.get(recipe.slots[0].effectId);
  const param = effect.params.find((p) => p.type === 'range');
  const edited = copy(recipe);
  const old = edited.slots[0].values[param.name];
  edited.slots[0].values[param.name] = old === param.min ? param.max : param.min;
  const diff = liveDiff(toMessages(edited), known);
  assert.equal(diff.length, 1);
  assert.equal(paramKey(diff[0].bytes), `0:${2 + effect.params.indexOf(param)}`);
});

test('the footswitch sends only the on/off parameter', () => {
  const recipe = sample();
  const known = syncedWith(recipe);
  const edited = copy(recipe);
  edited.slots[1].off = true;
  const diff = liveDiff(toMessages(edited), known);
  assert.deepEqual(diff.map((m) => paramKey(m.bytes)), ['1:0']);
});

test('a new effect in a slot sends that whole slot and nothing else', () => {
  const recipe = sample();
  const known = syncedWith(recipe);
  const edited = copy(recipe);
  const other = effects.find((e) => e.category === effectsById.get(recipe.slots[2].effectId).category
    && e.id !== recipe.slots[2].effectId) ?? effects.find((e) => !recipe.slots.some((s) => s.effectId === e.id));
  edited.slots[2] = { effectId: other.id, name: other.name, category: other.category,
    values: Object.fromEntries(other.params.map((p) => [p.name, p.type === 'range' ? p.min : p.values[0]])) };
  const diff = liveDiff(toMessages(edited), known);
  assert.ok(diff.every((m) => paramKey(m.bytes).startsWith('2:')));
  assert.equal(diff.length, 2 + other.params.length); // effect, knobs, on/off
  assert.equal(paramKey(diff[0].bytes), `2:${PARAM_EFFECT_ID}`);
});

test('removing an effect re-sends the slots after it and empties the last one', () => {
  const recipe = sample();
  const known = syncedWith(recipe);
  const edited = copy(recipe);
  edited.slots = removeSlot(recipe.slots, 0);
  const diff = liveDiff(toMessages(edited), known);
  const slots = new Set(diff.map((m) => Number(paramKey(m.bytes).split(':')[0])));
  assert.ok(!slots.has(recipe.slots.length)); // was empty already
  assert.ok(slots.has(recipe.slots.length - 1)); // emptied now
  const cleared = diff.find((m) => paramKey(m.bytes) === `${recipe.slots.length - 1}:${PARAM_EFFECT_ID}`);
  assert.equal(cleared.optional, true);
});

test('a patch name is sent once, then only changed characters', () => {
  const recipe = sample();
  let known = syncedWith(recipe);
  const first = liveDiff(toMessages(recipe, { name: 'Funk', nameLength: 14 }), known);
  assert.equal(first.length, 14);
  known = applySent(known, first, allOk(first));
  const second = liveDiff(toMessages(recipe, { name: 'Fung', nameLength: 14 }), known);
  assert.equal(second.length, 1);
});

test('a message the pedal did not confirm is sent again next time', () => {
  const recipe = sample();
  const messages = toMessages(recipe);
  const ok = allOk(messages);
  const idIndex = messages.findIndex((m) => paramKey(m.bytes) === `1:${PARAM_EFFECT_ID}`);
  ok[idIndex] = false;
  const known = applySent(null, messages, ok);
  const diff = liveDiff(messages, known);
  assert.ok(diff.length > 1);
  assert.ok(diff.every((m) => paramKey(m.bytes).startsWith('1:')));
});

test('a knob turned on the pedal updates what is known', () => {
  const recipe = sample();
  const known = syncedWith(recipe);
  const ack = paramEdit(B2, 0, 2, 0);
  ack[9] = known.get('0:2').startsWith('9 ') ? 10 : 9; // a value the pedal didn't have
  ack[6] = 0x01; // the pedal's echo form
  const next = applyIncoming(known, ack);
  assert.notEqual(next.get('0:2'), known.get('0:2'));
  // Sending the recipe again now restores that knob.
  assert.deepEqual(liveDiff(toMessages(recipe), next).map((m) => paramKey(m.bytes)), ['0:2']);
});

test('a patch change on the pedal makes everything unknown', () => {
  const known = syncedWith(sample());
  assert.equal(applyIncoming(known, [0xc0, 0x05]), null);
  assert.equal(applyIncoming(known, [0xf0, 0x52, 0x00, 0x6e, 0x45, 0x00, 0xf7]), known);
});
