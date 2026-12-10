// Pedal library: js/library.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startValues, addBlocker, libraryGroups, categoryCounts } from '../js/library.js';
import { addEffect } from '../js/chain-edit.js';
import { validateChain, isValidValue } from '../js/rules.js';
import { createRng } from '../js/random.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const byId = (list) => new Map(list.map((e) => [e.id, e]));

for (const [pedal, effects] of [[PEDALS.b2four, b2], [PEDALS.g2four, g2]]) {
  const ids = byId(effects);
  const allAddons = effects.filter((e) => e.addon).map((e) => e.id);

  test(`${pedal.name}: start values are valid for every effect`, () => {
    for (const effect of effects) {
      const values = startValues(effect);
      for (const p of effect.params) assert.ok(isValidValue(p, values[p.name]), `${effect.id} ${p.name}`);
    }
  });

  test(`${pedal.name}: building by hand never breaks the rules`, () => {
    const rng = createRng(7);
    for (let run = 0; run < 40; run++) {
      let slots = [];
      for (let step = 0; step < 12; step++) {
        const groups = libraryGroups(effects, slots, ids, pedal, { includePedal: true, installedAddons: allAddons });
        const all = groups.flatMap((g) => g.effects);
        for (const { effect, blocker } of all) {
          const valid = validateChain(addEffect(slots, effect, startValues(effect), pedal), ids, pedal).length === 0;
          assert.equal(blocker === null, valid, `${effect.id}: ${blocker}`);
        }
        const open = all.filter((e) => e.blocker === null);
        if (!open.length) break;
        const { effect } = rng.pick(open);
        slots = addEffect(slots, effect, startValues(effect), pedal);
      }
      assert.ok(slots.length <= pedal.maxEffects);
    }
  });

  test(`${pedal.name}: groups follow the chain order and every effect is listed once`, () => {
    const groups = libraryGroups(effects, [], ids, pedal, { includePedal: true });
    const ranks = groups.map((g) => pedal.categoryOrder.indexOf(g.category));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
    assert.equal(groups.flatMap((g) => g.effects).length, effects.length);
    assert.equal(categoryCounts(effects, pedal).reduce((n, c) => n + c.count, 0), effects.length);
  });
}

test('reasons: second amp, full chain, pedal effect and add-on', () => {
  const ids = byId(b2);
  const pedal = PEDALS.b2four;
  const amps = b2.filter((e) => e.category === 'BASS AMP');
  const slots = addEffect([], amps[0], startValues(amps[0]), pedal);
  assert.equal(addBlocker(amps[1], slots, ids, pedal), 'Only one BASS AMP effect per patch');

  const pedalFx = b2.find((e) => e.category === 'PEDAL');
  assert.match(addBlocker(pedalFx, [], ids, pedal), /expression pedal/);
  assert.equal(addBlocker(pedalFx, [], ids, pedal, { includePedal: true }), null);

  const reverb = b2.filter((e) => e.category === 'REVERB');
  let full = [];
  for (const e of reverb.slice(0, 5)) full = addEffect(full, e, startValues(e), pedal);
  assert.equal(addBlocker(b2.find((e) => e.category === 'DELAY'), full, ids, pedal), 'The chain is full');

  const addon = g2.find((e) => e.addon);
  if (addon) {
    assert.match(addBlocker(addon, [], byId(g2), PEDALS.g2four), /not installed/);
    assert.equal(addBlocker(addon, [], byId(g2), PEDALS.g2four, { installedAddons: [addon.id] }), null);
  }
});

test('filter by category and search', () => {
  const ids = byId(b2);
  const pedal = PEDALS.b2four;
  const delays = libraryGroups(b2, [], ids, pedal, { category: 'DELAY' });
  assert.deepEqual(delays.map((g) => g.category), ['DELAY']);
  const found = libraryGroups(b2, [], ids, pedal, { search: 'reverb' }).flatMap((g) => g.effects);
  assert.ok(found.length > 0);
  assert.ok(found.every(({ effect }) => `${effect.name} ${effect.category}`.toLowerCase().includes('reverb')));
});

test('hide blocked: keeps effects that can be added and those in the chain', () => {
  const ids = byId(b2);
  const pedal = PEDALS.b2four;
  const amps = b2.filter((e) => e.category === 'BASS AMP');
  const slots = addEffect([], amps[0], startValues(amps[0]), pedal);
  const all = libraryGroups(b2, slots, ids, pedal).flatMap((g) => g.effects);
  const shown = libraryGroups(b2, slots, ids, pedal, { hideBlocked: true }).flatMap((g) => g.effects);
  // The amp in the chain stays; the other amps and the PEDAL effects go.
  assert.ok(shown.some(({ effect }) => effect.id === amps[0].id));
  assert.ok(!shown.some(({ effect }) => effect.id === amps[1].id));
  assert.ok(!shown.some(({ effect }) => effect.category === 'PEDAL'));
  assert.equal(shown.length, all.filter(({ effect, blocker }) => !blocker || effect.id === amps[0].id).length);
  // A category with nothing left disappears.
  assert.ok(!libraryGroups(b2, slots, ids, pedal, { hideBlocked: true }).some((g) => g.category === 'PEDAL'));
});
