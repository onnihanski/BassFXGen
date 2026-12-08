import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';
import { encodeRecipe, decodeRecipe, linkPedalId } from '../js/share-link.js';

function load(path) {
  const { effects } = JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
  return new Map(effects.map((e) => [e.id, e]));
}
const b2 = { pedal: PEDALS.b2four, byId: load('data/effects.json') };
const g2 = { pedal: PEDALS.g2four, byId: load('data/g2four-effects.json') };

// What the recipe card needs to show the same patch again.
function essence(recipe) {
  return {
    pedal: recipe.pedal,
    seed: recipe.seed,
    patchName: recipe.patchName,
    level: recipe.level,
    slots: recipe.slots.map((s) => ({ effectId: s.effectId, values: s.values, off: Boolean(s.off) })),
  };
}

function roundTrip({ pedal, byId }, recipe) {
  const link = encodeRecipe(recipe, byId, pedal);
  const { recipe: back, error } = decodeRecipe(`#${link}`, byId, pedal);
  assert.equal(error, undefined, link);
  return { link, back };
}

test('rolled recipes of both pedals come back the same, seed included', () => {
  for (const p of [b2, g2]) {
    for (let seed = 1; seed <= 200; seed++) {
      const recipe = generateRandom([...p.byId.values()], seed, { pedal: p.pedal, includePedal: true });
      const { back } = roundTrip(p, recipe);
      assert.deepEqual(essence(back), essence(recipe));
      assert.equal(back.edited, undefined);
    }
  }
});

test('order, off switches, patch name and level survive; an edited recipe has no seed', () => {
  const recipe = generateRandom([...b2.byId.values()], 42, { pedal: b2.pedal });
  recipe.slots.reverse(); // reordered by hand: any order is allowed
  recipe.slots[0].off = true;
  recipe.edited = true;
  recipe.seed = null;
  recipe.patchName = 'Fünk / 50% #1';
  recipe.level = 0;
  const { link, back } = roundTrip(b2, recipe);
  assert.deepEqual(essence(back), essence(recipe));
  assert.equal(back.edited, true);
  assert.ok(!link.includes('s='), link);
  assert.ok(/\/~/.test(link), 'off effect is marked');
  assert.ok(back.slots.every((s) => s.locked === false));
});

test('links stay short and use only safe characters', () => {
  let longest = 0;
  for (const p of [b2, g2]) {
    for (let seed = 1; seed <= 300; seed++) {
      const recipe = generateRandom([...p.byId.values()], seed, { pedal: p.pedal, includePedal: true });
      const link = encodeRecipe(recipe, p.byId, p.pedal);
      assert.match(link, /^[A-Za-z0-9\-._~/:,=%]+$/);
      longest = Math.max(longest, link.length);
    }
  }
  assert.ok(longest < 400, `longest link ${longest}`);
});

test('linkPedalId tells a recipe link from any other hash', () => {
  assert.equal(linkPedalId('#v1/g2four/compressor:1,2'), 'g2four');
  assert.equal(linkPedalId('v1/b2four'), 'b2four');
  assert.equal(linkPedalId(''), null);
  assert.equal(linkPedalId('#'), null);
  assert.equal(linkPedalId('#top'), null);
});

test('bad links give a clear reason instead of a recipe', () => {
  const comp = b2.byId.get('dynamic-compressor');
  const good = comp.params.map((p) => (p.type === 'list' ? 0 : p.min)).join(',');
  const cases = [
    ['v9/b2four/dynamic-compressor:' + good, /another version/],
    ['v1/g2four/dynamic-compressor:' + good, /another pedal/],
    ['v1/b2four', /1–5 slots/],
    ['v1/b2four/no-such-pedal:1,2', /unknown effect no-such-pedal/],
    ['v1/b2four/dynamic-compressor:1', /knobs, the link gives 1/],
    ['v1/b2four/dynamic-compressor:' + good.replace(/^[^,]+/, 'x'), /is not a number/],
    ['v1/b2four/dynamic-compressor:' + good.replace(/^[^,]+/, '9999'), /invalid value 9999/],
    ['v1/b2four/l=500/dynamic-compressor:' + good, /level 500/],
    ['v1/b2four/l=-1/dynamic-compressor:' + good, /not a whole number/],
    ['v1/b2four/n=%E0%A4%A/dynamic-compressor:' + good, /patch name/],
    ['v1/b2four/garbage', /garbled/],
    [`v1/b2four/${Array(6).fill('dynamic-compressor:' + good).join('/')}`, /1–5 slots/],
  ];
  for (const [link, reason] of cases) {
    const result = decodeRecipe(`#${link}`, b2.byId, b2.pedal);
    assert.equal(result.recipe, undefined, link);
    assert.match(result.error, reason, link);
  }
});

test('chain limits are checked: two amps are refused', () => {
  const amps = [...b2.byId.values()].filter((e) => e.category === 'BASS AMP').slice(0, 2);
  const slots = amps.map((e) => `${e.id}:${e.params.map((p) => (p.type === 'list' ? 0 : p.min)).join(',')}`);
  const { error } = decodeRecipe(`v1/b2four/${slots.join('/')}`, b2.byId, b2.pedal);
  assert.match(error, /too many BASS AMP/);
});
