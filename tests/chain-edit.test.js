// Editing the chain by hand (issue #38): js/chain-edit.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { swapEffect, addEffect, removeSlot, moveSlot, canMove, swapSlots, effectChoices } from '../js/chain-edit.js';
import { generateRandom, randomValues } from '../js/generator.js';
import { createRng } from '../js/random.js';
import { validateChain } from '../js/rules.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const byId = (list) => new Map(list.map((e) => [e.id, e]));

for (const [pedal, effects] of [[PEDALS.b2four, b2], [PEDALS.g2four, g2]]) {
  const ids = byId(effects);
  test(`${pedal.name}: every allowed swap and add gives a valid chain`, () => {
    const rng = createRng(1);
    for (let seed = 1; seed <= 30; seed++) {
      const recipe = generateRandom(effects, seed, { pedal });
      const slots = recipe.slots;
      for (let index = -1; index < slots.length; index++) {
        const at = index === -1 ? null : index;
        for (const { effects: list } of effectChoices(effects, slots, at, ids, pedal, { includePedal: true })) {
          for (const { effect, ok } of list) {
            const values = randomValues(effect, rng);
            const next = at === null ? addEffect(slots, effect, values, pedal) : swapEffect(slots, at, effect, values, pedal);
            const valid = validateChain(next, ids, pedal, { checkOrder: false }).length === 0;
            assert.equal(valid, ok, `seed ${seed} slot ${index} ${effect.id}`);
          }
        }
      }
    }
  });
}

test('a second amp is offered but not allowed; swapping the amp itself is', () => {
  const ids = byId(b2);
  const amp = b2.find((e) => e.category === 'BASS AMP');
  const other = b2.filter((e) => e.category === 'BASS AMP')[1];
  const slots = addEffect(generateRandom(b2, 4, { size: 2 }).slots.filter((s) => s.category !== 'BASS AMP'), amp, randomValues(amp, createRng(1)));
  const ampIndex = slots.findIndex((s) => s.effectId === amp.id);
  const find = (choices) => choices.flatMap((g) => g.effects).find((c) => c.effect.id === other.id);
  assert.equal(find(effectChoices(b2, slots, null, ids)).ok, false);
  assert.equal(find(effectChoices(b2, slots, ampIndex, ids)).ok, true);
});

test('new effects go to their place in the order', () => {
  const ids = byId(b2);
  const slots = generateRandom(b2, 9, { size: 3 }).slots.filter((s) => !['DYNAMICS', 'REVERB'].includes(s.category));
  const reverb = b2.find((e) => e.category === 'REVERB');
  const dyn = b2.find((e) => e.category === 'DYNAMICS');
  const withBoth = addEffect(addEffect(slots, reverb, randomValues(reverb, createRng(2))), dyn, randomValues(dyn, createRng(3)));
  assert.equal(withBoth[0].effectId, dyn.id);
  assert.equal(withBoth.at(-1).effectId, reverb.id);
  assert.deepEqual(validateChain(withBoth, ids), []);
});

test('remove and move', () => {
  const ids = byId(b2);
  const drives = b2.filter((e) => e.category === 'DRIVE').slice(0, 2);
  const slots = drives.map((e) => ({ effectId: e.id, name: e.name, category: e.category, values: randomValues(e, createRng(5)) }));
  assert.equal(canMove(slots, 0, 1), true);
  assert.deepEqual(moveSlot(slots, 0, 1).map((s) => s.effectId), [drives[1].id, drives[0].id]);
  assert.equal(canMove(slots, 0, -1), false);
  assert.equal(canMove(slots, 1, 1), false);
  // The pedal allows any order (manual p. 39), so different kinds can move past each other.
  const mixed = generateRandom(b2, 9, { size: 3 }).slots;
  assert.equal(canMove(mixed, 0, 1), true);
  assert.deepEqual(removeSlot(slots, 0).map((s) => s.effectId), [drives[1].id]);
});

test('PEDAL effects and add-ons only appear when allowed', () => {
  const ids = byId(g2);
  const slots = generateRandom(g2, 2, { pedal: PEDALS.g2four }).slots;
  const all = (opts) => effectChoices(g2, slots, null, ids, PEDALS.g2four, opts).flatMap((g) => g.effects.map((c) => c.effect));
  assert.equal(all({}).some((e) => e.category === 'PEDAL'), false);
  assert.equal(all({ includePedal: true }).some((e) => e.category === 'PEDAL'), true);
  const addon = g2.find((e) => e.addon);
  if (addon) {
    assert.equal(all({}).some((e) => e.id === addon.id), false);
    assert.equal(all({ installedAddons: [addon.id] }).some((e) => e.id === addon.id), true);
  }
});

test('dragging one pedal onto another swaps them; the chain stays valid in any order', () => {
  const ids = byId(b2);
  const slots = generateRandom(b2, 11, { size: 4 }).slots;
  const swapped = swapSlots(slots, 0, 3);
  assert.deepEqual(swapped.map((s) => s.effectId), [slots[3], slots[1], slots[2], slots[0]].map((s) => s.effectId));
  assert.deepEqual(validateChain(swapped, ids, PEDALS.b2four, { checkOrder: false }), []);
  assert.equal(swapSlots(slots, 2, 2), slots);
  assert.equal(swapSlots(slots, 0, 9), slots);
});

test('in a reordered chain, swapping an effect keeps its slot and adding moves nothing else', () => {
  const slots = swapSlots(generateRandom(b2, 11, { size: 4 }).slots, 0, 3);
  const reverb = b2.find((e) => e.category === 'REVERB' && !slots.some((s) => s.effectId === e.id));
  const replaced = swapEffect(slots, 0, reverb, randomValues(reverb, createRng(4)));
  assert.equal(replaced[0].effectId, reverb.id);
  assert.deepEqual(replaced.slice(1), slots.slice(1));
  const dyn = b2.find((e) => e.category === 'DYNAMICS');
  const added = addEffect(slots.filter((s) => s.category !== 'DYNAMICS'), dyn, randomValues(dyn, createRng(6)));
  assert.equal(added[0].effectId, dyn.id);
  assert.deepEqual(added.slice(1).map((s) => s.effectId), slots.filter((s) => s.category !== 'DYNAMICS').map((s) => s.effectId));
});
