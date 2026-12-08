import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recipeFromProfile, rolesFor } from '../js/tone-profile.js';
import { validateChain, isValidValue } from '../js/rules.js';
import { GAIN_CAP } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';

const load = (pedal) => JSON.parse(readFileSync(new URL(`../${pedal.effectsPath}`, import.meta.url), 'utf8')).effects;
const PEDAL_DATA = [PEDALS.b2four, PEDALS.g2four].map((pedal) => {
  const effects = load(pedal);
  return { pedal, effects, byId: new Map(effects.map((e) => [e.id, e])) };
});

const EVERYTHING = {
  bass: 0.5, mid: -0.3, treble: -0.6, drive: 0.9, driveType: 'fuzz', compression: 0.8,
  modulation: { type: 'chorus', rate: 0.3, depth: 0.6 }, delay: { timeMs: 380, repeat: 0.4, mix: 0.3 },
  reverb: { decay: 0.7, mix: 0.3 }, octave: 'down', synth: true, envelopeFilter: true,
};
const PROFILES = [
  {},
  { drive: 0.5 },
  { drive: 1, driveType: 'distortion', treble: 1, bass: -1 },
  { compression: 0.9, modulation: { type: 'tremolo', rate: 0.8, depth: 0.9 } },
  { modulation: { type: 'phaser', rate: 0.1, depth: 0.2 }, reverb: { decay: 0.2, mix: 0.6 } },
  { delay: { timeMs: 900, repeat: 0.7, mix: 0.5 }, modulation: { type: 'vibe' } },
  { octave: 'up', modulation: { type: 'flanger' } },
  EVERYTHING,
];

test('recipes from profiles follow the pedal rules and value grids', () => {
  for (const { pedal, effects, byId } of PEDAL_DATA) {
    for (const profile of PROFILES) {
      for (const seed of [1, 2, 3, 99]) {
        const recipe = recipeFromProfile(effects, profile, seed, { pedal });
        const where = `${pedal.id} ${JSON.stringify(profile)} seed ${seed}`;
        assert.deepEqual(validateChain(recipe.slots, byId, pedal), [], where);
        for (const slot of recipe.slots) {
          for (const param of byId.get(slot.effectId).params) {
            assert.ok(isValidValue(param, slot.values[param.name], slot.values), `${where} ${slot.effectId} ${param.name}=${slot.values[param.name]}`);
          }
        }
      }
    }
  }
});

test('every recipe has an amp, and an empty profile gives just the amp', () => {
  for (const { pedal, effects } of PEDAL_DATA) {
    const amp = pedal.id === 'b2four' ? 'BASS AMP' : 'AMP';
    const recipe = recipeFromProfile(effects, {}, 1, { pedal });
    assert.deepEqual(recipe.slots.map((s) => s.category), [amp]);
    assert.ok(recipeFromProfile(effects, EVERYTHING, 1, { pedal }).slots.some((s) => s.category === amp));
  }
});

test('the profile picks effects that do the job', () => {
  const { pedal, effects } = PEDAL_DATA[0];
  const ids = (profile) => recipeFromProfile(effects, profile, 5, { pedal }).slots.map((s) => s.effectId);
  assert.ok(ids({ drive: 0.8, driveType: 'fuzz' }).some((id) => id.includes('fuzz')));
  assert.ok(ids({ compression: 0.8 }).some((id) => /compressor|limiter/.test(id)));
  assert.ok(ids({ modulation: { type: 'chorus' } }).some((id) => id.includes('chorus')));
  assert.ok(ids({ modulation: { type: 'tremolo' } }).includes('tremolo'));
  assert.ok(ids({ delay: { timeMs: 300 } }).some((id) => id.includes('delay') || id.includes('echo')));
  assert.ok(ids({ reverb: { decay: 0.9 } }).some((id) => id.includes('hall') || id.includes('plate')));
  assert.ok(ids({ octave: 'down' }).some((id) => id.includes('octave')));
  // Weak drive or compression is left out.
  assert.deepEqual(ids({ drive: 0.1, compression: 0.1 }).length, 1);
});

test('the chain keeps the most important roles when it is full', () => {
  const { pedal, effects } = PEDAL_DATA[0];
  const recipe = recipeFromProfile(effects, EVERYTHING, 1, { pedal });
  assert.equal(recipe.slots.length, pedal.maxOtherEffects);
  assert.deepEqual(recipe.roles.slice(0, 3), ['amp', 'fuzz', 'compressor']);
  assert.deepEqual(rolesFor(EVERYTHING).slice(0, 3), ['amp', 'fuzz', 'compressor']);
});

test('gain knobs stay under the gain cap, even at full drive', () => {
  for (const { pedal, effects, byId } of PEDAL_DATA) {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const recipe = recipeFromProfile(effects, { drive: 1, driveType: 'distortion' }, seed, { pedal });
      for (const slot of recipe.slots) {
        for (const param of byId.get(slot.effectId).params) {
          if (!/^(GAIN|GAIN1|GAIN2|DRIVE|FUZZ|SUSTAIN|SUSTN|BOOST|DIST)$/.test(param.name)) continue;
          const v = slot.values[param.name];
          if (param.type === 'range' && param.min <= GAIN_CAP) assert.ok(v <= GAIN_CAP, `${slot.effectId} ${param.name}=${v}`);
          if (param.type === 'list' && param.values.some((x) => Number(x) <= GAIN_CAP)) assert.ok(!(Number(v) > GAIN_CAP), `${slot.effectId} ${param.name}=${v}`);
        }
      }
    }
  }
});

test('EQ tilt turns tone knobs the right way', () => {
  const { pedal, effects, byId } = PEDAL_DATA[0];
  const amp = (profile) => recipeFromProfile(effects, profile, 3, { pedal }).slots[0];
  const dark = amp({ treble: -1, bass: 1 });
  const bright = amp({ treble: 1, bass: -1 });
  assert.equal(dark.effectId, bright.effectId); // same seed, same amp
  const treble = byId.get(dark.effectId).params.find((p) => p.name === 'TREBLE');
  assert.ok(dark.values.TREBLE < bright.values.TREBLE);
  assert.ok(dark.values.BASS > bright.values.BASS);
  assert.ok(treble);
});

test('delay time and reverb amount follow the profile', () => {
  const { pedal, effects } = PEDAL_DATA[0];
  const delay = recipeFromProfile(effects, { delay: { timeMs: 420, repeat: 0.5, mix: 0.4 } }, 1, { pedal }).slots.find((s) => s.category === 'DELAY');
  assert.equal(delay.values.TIME, 420);
  const longDelay = recipeFromProfile(effects, { delay: { timeMs: 1234 } }, 1, { pedal }).slots.find((s) => s.category === 'DELAY');
  assert.equal(longDelay.values.MODE, 'LONG');
  const wet = recipeFromProfile(effects, { reverb: { decay: 0.3, mix: 1 } }, 1, { pedal }).slots.find((s) => s.category === 'REVERB');
  const dry = recipeFromProfile(effects, { reverb: { decay: 0.3, mix: 0 } }, 1, { pedal }).slots.find((s) => s.category === 'REVERB');
  assert.ok(wet.values.MIX > dry.values.MIX);
});

test('same profile and seed give the same recipe; seeds vary the effects', () => {
  const { pedal, effects } = PEDAL_DATA[1];
  assert.deepEqual(recipeFromProfile(effects, EVERYTHING, 7, { pedal }), recipeFromProfile(effects, EVERYTHING, 7, { pedal }));
  const versions = new Set([1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(recipeFromProfile(effects, EVERYTHING, seed, { pedal }).slots.map((s) => s.effectId))));
  assert.ok(versions.size > 2);
});

test('G2 add-ons are used only when installed', () => {
  const { pedal, effects } = PEDAL_DATA[1];
  const addons = new Set(effects.filter((e) => e.addon).map((e) => e.id));
  for (let seed = 1; seed < 30; seed++) {
    const recipe = recipeFromProfile(effects, EVERYTHING, seed, { pedal });
    assert.ok(recipe.slots.every((s) => !addons.has(s.effectId)), `seed ${seed}`);
  }
  const all = [...addons];
  const used = new Set();
  for (let seed = 1; seed < 60; seed++) {
    for (const s of recipeFromProfile(effects, EVERYTHING, seed, { pedal, installedAddons: all }).slots) used.add(s.effectId);
  }
  assert.ok([...used].some((id) => addons.has(id)));
});

test('a recipe from a measured clip is valid end to end', async () => {
  const { analyseAudio, profileFromFeatures } = await import('../js/audio-analysis.js');
  const S = await import('./helpers/audio-synth.js');
  const signal = S.echo(S.drive(S.normalise(S.bassLine({ gap: 1.2, length: 0.2 })), 15), 350, 0.4, 0.5);
  const { profile } = profileFromFeatures(analyseAudio(S.input(signal)));
  for (const { pedal, effects, byId } of PEDAL_DATA) {
    const recipe = recipeFromProfile(effects, profile, 1, { pedal });
    assert.deepEqual(validateChain(recipe.slots, byId, pedal), []);
    assert.ok(recipe.roles.includes('delay') && recipe.roles.includes('distortion'), recipe.roles.join());
  }
});
