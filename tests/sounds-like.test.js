import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  presetsFor, groupPresets, presetToRecipe, presetNotes, checkPreset, MATCH_LABELS,
} from '../js/sounds-like.js';
import { describeTone, recipeFromDescription, withPresets } from '../js/describe.js';
import { encodeRecipe, decodeRecipe } from '../js/share-link.js';
import { recipeToText, GAIN_CAP, GAIN_PARAMS } from '../js/generator.js';
import { validateChain } from '../js/rules.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const data = read('../data/sounds-like.json');
const vocab = read('../data/tone-words.json');
const PEDAL_DATA = Object.values(PEDALS).map((pedal) => {
  const { effects } = read(`../${pedal.effectsPath}`);
  return {
    pedal,
    effects,
    byId: new Map(effects.map((e) => [e.id, e])),
    styles: read(`../${pedal.stylesPath}`),
    presets: presetsFor(data, pedal),
  };
});
const [B2, G2] = PEDAL_DATA;

test('both pedals have presets', () => {
  for (const { pedal, presets } of PEDAL_DATA) assert.ok(presets.length >= 20, pedal.id);
  assert.deepEqual(presetsFor(data, 'nope'), []);
  assert.deepEqual(presetsFor(null, PEDALS.b2four), []);
});

test('every preset is valid: known built-in effects, every knob set on its grid, chain rules and order', () => {
  for (const { pedal, byId, presets } of PEDAL_DATA) {
    for (const preset of presets) assert.deepEqual(checkPreset(preset, byId, pedal), [], preset.id);
  }
});

test('preset ids and aliases are unique on each pedal, groups are listed', () => {
  for (const { pedal, presets } of PEDAL_DATA) {
    const ids = presets.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, `${pedal.id} ids`);
    const aliases = presets.flatMap((p) => p.aliases);
    const twice = aliases.filter((a, i) => aliases.indexOf(a) !== i);
    assert.deepEqual(twice, [], `${pedal.id} aliases used by two presets`);
    for (const p of presets) {
      assert.ok(data.groups.includes(p.group), `${p.id}: group ${p.group}`);
      assert.ok(MATCH_LABELS[p.match], p.id);
    }
  }
});

test('names describe the sound; the original only appears in inspiredBy', () => {
  for (const { presets } of PEDAL_DATA) {
    for (const p of presets) {
      const name = p.name.toLowerCase();
      for (const alias of p.aliases) {
        if (alias.length > 3) assert.ok(!name.includes(alias), `${p.id}: name "${p.name}" uses "${alias}"`);
      }
    }
  }
});

test('checkPreset finds broken presets', () => {
  const { pedal, byId } = B2;
  const good = B2.presets.find((p) => p.id === 'triangle-fuzz');
  const broken = {
    ...good,
    patchName: 'Far too long a patch name',
    match: 'exact',
    aliases: ['Big Muff'],
    slots: [
      { effect: 'ampg-svt', values: { ...B2.presets.find((p) => p.id === 'rock-stack').slots[0].values } },
      { effect: 'new-york-muff-fuzz', values: { SUSTAIN: 101, TONE: 40, BALANCE: 70 } },
      { effect: 'no-such-effect', values: {} },
    ],
  };
  const errors = checkPreset(broken, byId, pedal).join('\n');
  for (const part of ['patchName', 'match must be', 'lowercase', 'has no VOL', 'unknown effect no-such-effect', 'invalid value 101', 'out of order']) {
    assert.ok(errors.includes(part), `expected "${part}" in:\n${errors}`);
  }
  const pedalEffect = { ...good, slots: [{ effect: 'pedal-volume', values: { VOL: 50, MIN: 0, MAX: 100, CURVE: 'A' } }] };
  assert.match(checkPreset(pedalEffect, byId, pedal).join(), /expression pedal/);
  const g2Addon = { ...good, slots: [{ effect: 'chorus', values: { DEPTH: 50, RATE: 10, TONE: 5, MIX: 50 } }] };
  assert.match(checkPreset(g2Addon, G2.byId, G2.pedal).join(), /add-on/);
});

test('groupPresets keeps the group order and leaves out empty groups', () => {
  const grouped = groupPresets(B2.presets, data.groups);
  assert.deepEqual(grouped.map((g) => g.group), data.groups.filter((g) => B2.presets.some((p) => p.group === g)));
  assert.equal(grouped.flatMap((g) => g.presets).length, B2.presets.length);
  const odd = groupPresets([{ id: 'x', group: 'Other' }, ...B2.presets.slice(0, 1)], data.groups);
  assert.equal(odd.at(-1).group, 'Other');
});

test('a preset opens as a recipe with exactly its settings, name and notes', () => {
  for (const { pedal, byId, presets } of PEDAL_DATA) {
    for (const preset of presets) {
      const recipe = presetToRecipe(preset, byId, pedal);
      assert.equal(recipe.pedal, pedal.id);
      assert.equal(recipe.seed, null);
      assert.equal(recipe.preset, preset.id);
      assert.equal(recipe.patchName, preset.patchName);
      assert.equal(recipe.notes, presetNotes(preset));
      assert.ok(recipe.notes.startsWith(`Inspired by ${preset.inspiredBy}.`));
      assert.deepEqual(recipe.slots.map((s) => s.effectId), preset.slots.map((s) => s.effect));
      recipe.slots.forEach((slot, i) => assert.deepEqual(slot.values, preset.slots[i].values, `${preset.id} slot ${i + 1}`));
      assert.deepEqual(validateChain(recipe.slots, byId, pedal), [], preset.id);
      // Editing the recipe must not change the preset data.
      recipe.slots[0].values.VOL = -1;
      assert.notEqual(preset.slots[0].values.VOL, -1);
    }
  }
});

test('a preset survives a share link', () => {
  for (const { pedal, byId, presets } of PEDAL_DATA) {
    for (const preset of presets) {
      const recipe = presetToRecipe(preset, byId, pedal);
      const { recipe: back, error } = decodeRecipe(encodeRecipe(recipe, byId, pedal), byId, pedal);
      assert.equal(error, undefined, preset.id);
      assert.equal(back.patchName, recipe.patchName);
      assert.equal(back.notes, recipe.notes);
      assert.deepEqual(back.slots.map((s) => s.values), recipe.slots.map((s) => s.values), preset.id);
    }
  }
});

test('Copy as text says the recipe is a sounds-like preset', () => {
  const recipe = presetToRecipe(B2.presets[0], B2.byId, B2.pedal);
  assert.match(recipeToText(recipe, B2.byId, B2.pedal).split('\n')[0], /Sounds like .*\(sounds-like preset\)/);
});

// --- Describe mode ---

test('withPresets adds the presets to the vocabulary, once per pedal', () => {
  assert.equal(withPresets(vocab, []), vocab);
  assert.equal(withPresets(vocab, undefined), vocab);
  const merged = withPresets(vocab, B2.presets);
  assert.equal(withPresets(vocab, B2.presets), merged);
  assert.notEqual(withPresets(vocab, G2.presets), merged);
  assert.equal(merged.words.length, vocab.words.length + B2.presets.length);
  assert.equal(vocab.words.some((w) => w.preset), false, 'the shared vocabulary is not changed');
});

test('every alias finds its own preset in Describe mode', () => {
  for (const { pedal, styles, presets } of PEDAL_DATA) {
    const words = withPresets(vocab, presets);
    for (const preset of presets) {
      for (const alias of preset.aliases) {
        const parsed = describeTone(alias, words, styles);
        assert.deepEqual(parsed.presets.map((p) => p.id), [preset.id], `${pedal.id} "${alias}"`);
        assert.deepEqual(parsed.unknown, [], `${pedal.id} "${alias}"`);
      }
    }
  }
});

test('a named preset puts its effects in the recipe with its settings, gain capped', () => {
  const words = withPresets(vocab, B2.presets);
  const muff = B2.presets.find((p) => p.id === 'triangle-fuzz');
  for (const seed of [1, 2, 3, 99, 12345]) {
    const { recipe, description } = recipeFromDescription(B2.effects, B2.styles, words, seed, 'big muff', { pedal: B2.pedal });
    const slot = recipe.slots.find((s) => s.effectId === 'new-york-muff-fuzz');
    assert.ok(slot, `seed ${seed}`);
    assert.deepEqual(slot.values, { ...muff.slots[0].values, SUSTAIN: GAIN_CAP });
    assert.equal(recipe.slots.filter((s) => s.category === 'DRIVE').length, 1, 'it replaces the template drive');
    assert.match(description.understood[0].meaning, /Big triangle fuzz/);
    assert.deepEqual(validateChain(recipe.slots, B2.byId, B2.pedal), []);
  }
});

test('a preset wins over the plain word, and a generic effect it covers is not added twice', () => {
  const plain = describeTone('big muff', vocab, B2.styles);
  assert.deepEqual(plain.wants.map((w) => w.kind), ['fuzz']);
  const words = withPresets(vocab, B2.presets);
  assert.deepEqual(describeTone('big muff', words, B2.styles).wants, []);
  const { recipe, description } = recipeFromDescription(B2.effects, B2.styles, words, 7, 'big muff fuzz', { pedal: B2.pedal });
  assert.equal(recipe.slots.filter((s) => s.category === 'DRIVE').length, 1);
  assert.ok(recipe.slots.some((s) => s.effectId === 'new-york-muff-fuzz'));
  assert.ok(description.notes.some((n) => n.includes('comes from the "Big triangle fuzz" preset')));
});

test('two presets and a multi-effect preset all land in the chain', () => {
  const words = withPresets(vocab, B2.presets);
  const { recipe } = recipeFromDescription(B2.effects, B2.styles, words, 5, 'tube screamer into an svt', { pedal: B2.pedal });
  const ids = recipe.slots.map((s) => s.effectId);
  assert.ok(ids.includes('bass-ts-drive') && ids.includes('ampg-svt'), ids.join());
  assert.equal(recipe.slots.find((s) => s.effectId === 'ampg-svt').values.MID, 3);

  const g2Words = withPresets(vocab, G2.presets);
  const twin = recipeFromDescription(G2.effects, G2.styles, g2Words, 5, 'twin reverb', { pedal: G2.pedal }).recipe;
  assert.ok(twin.slots.some((s) => s.effectId === 'fd-twin-r'));
  assert.ok(twin.slots.some((s) => s.effectId === 'fd-spring-reverb'));
  assert.equal(twin.slots.filter((s) => s.category === 'REVERB').length, 1);
});

test('"no" before a preset skips it, and an avoided category leaves its effect out', () => {
  const words = withPresets(vocab, B2.presets);
  const skipped = recipeFromDescription(B2.effects, B2.styles, words, 3, 'no big muff', { pedal: B2.pedal });
  assert.ok(!skipped.recipe.slots.some((s) => s.effectId === 'new-york-muff-fuzz'));
  assert.ok(skipped.description.notes.some((n) => n.includes('skipped')));

  const noDelay = recipeFromDescription(B2.effects, B2.styles, words, 3, 'echoplex, no delay', { pedal: B2.pedal });
  const ids = noDelay.recipe.slots.map((s) => s.effectId);
  assert.ok(ids.includes('ep-drive'));
  assert.ok(!ids.includes('tape-echo'));
  assert.ok(noDelay.description.notes.some((n) => n.includes('TAPE ECHO of the "Tape echo machine" preset was left out')));
});

test('Describe recipes with presets keep the rules and the gain cap', () => {
  for (const { pedal, effects, byId, styles, presets } of PEDAL_DATA) {
    const words = withPresets(vocab, presets);
    presets.forEach((preset, i) => {
      const text = `${preset.aliases[0]} with ${presets[(i + 7) % presets.length].aliases[0]}, warm`;
      const { recipe } = recipeFromDescription(effects, styles, words, i * 31 + 1, text, { pedal });
      assert.deepEqual(validateChain(recipe.slots, byId, pedal), [], `${pedal.id} "${text}"`);
      for (const slot of recipe.slots) {
        for (const param of byId.get(slot.effectId).params) {
          if (GAIN_PARAMS.includes(param.name) && param.type === 'range' && param.max > GAIN_CAP && param.min <= GAIN_CAP) {
            assert.ok(slot.values[param.name] <= GAIN_CAP, `${pedal.id} "${text}": ${slot.name} ${param.name}`);
          }
        }
      }
    });
  }
});
