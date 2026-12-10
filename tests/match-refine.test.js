// "Refine match" (#135): the correction loop, with a fake renderer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  achievedProfile, profileDistance, correctedRequest, refineMatch, closeness, pinChoices, GAIN, MAX_ROUNDS,
} from '../js/match-refine.js';
import { recipeFromProfile } from '../js/tone-profile.js';
import { validateChain } from '../js/rules.js';

const { effects } = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8'));
const byId = new Map(effects.map((e) => [e.id, e]));

test('achievedProfile takes away the dry loop and keeps effects the dry loop lacks', () => {
  const dry = { bass: 0.2, treble: -0.1, drive: 0.05, compression: 0.1, reverb: { decay: 0.2, mix: 0.1 } };
  const rendered = { bass: 0.5, treble: 0.3, drive: 0.45, compression: 0.05, modulation: { type: 'chorus', rate: 0.3, depth: 0.5 }, reverb: { decay: 0.4, mix: 0.3 } };
  assert.deepEqual(achievedProfile(rendered, dry), {
    bass: 0.3, treble: 0.4, drive: 0.4, compression: 0,
    modulation: { type: 'chorus', rate: 0.3, depth: 0.5 },
  });
});

test('profileDistance is 0 for the same profile and grows with the miss', () => {
  const t = { bass: 0.4, treble: -0.2, drive: 0.5 };
  assert.equal(profileDistance(t, t), 0);
  assert.equal(profileDistance({}, {}), 0);
  const near = profileDistance(t, { bass: 0.3, treble: -0.2, drive: 0.45 });
  const far = profileDistance(t, { bass: -0.4, treble: 0.5, drive: 0 });
  assert.ok(near > 0 && far > near, `${near} ${far}`);
  // An effect the clip doesn't have counts against the recipe.
  assert.ok(profileDistance({}, { reverb: { mix: 0.5 } }) > 0);
  assert.equal(closeness(0), 100);
  assert.equal(closeness(1.5), 0);
});

test('correctedRequest asks for more where the recipe fell short, within range', () => {
  const target = { bass: 0.5, drive: 0.6, delay: { timeMs: 300, mix: 0.4 }, driveType: 'fuzz' };
  const request = structuredClone(target);
  const next = correctedRequest(target, request, { bass: 0.2, drive: 0.9, delay: { mix: 0.1 } });
  assert.equal(next.bass, Math.round((0.5 + GAIN * 0.3) * 100) / 100);
  assert.ok(next.drive < 0.6);
  assert.ok(next.delay.mix > 0.4 && next.delay.timeMs === 300);
  assert.equal(next.driveType, 'fuzz');
  assert.ok(!('treble' in next), 'a field the clip says nothing about is not added');
  assert.equal(correctedRequest({ bass: 1 }, { bass: 1 }, { bass: 0 }).bass, 1, 'kept in range');
  assert.deepEqual(request, target, 'the request is not changed in place');
});

// A fake pedal + analyser: gives back only part of what was asked, so the first
// recipe falls short the way the real preview might.
const shortfall = (recipe) => {
  const p = recipe.asked;
  return {
    bass: 0.6 * (p.bass ?? 0),
    treble: 0.5 * (p.treble ?? 0) - 0.1,
    drive: 0.7 * (p.drive ?? 0),
    compression: 0.8 * (p.compression ?? 0),
  };
};

test('the loop gets closer than the first try and keeps the best round', async () => {
  const target = { bass: 0.5, treble: 0.4, drive: 0.5, compression: 0.5 };
  const seen = [];
  const { best, rounds } = await refineMatch(target, {
    build: (request) => ({ asked: request }),
    measure: async (recipe) => shortfall(recipe),
    onRound: (r, i) => seen.push(i),
  });
  assert.ok(rounds.length >= 2 && rounds.length <= MAX_ROUNDS);
  assert.deepEqual(seen, rounds.map((_, i) => i));
  assert.ok(best.distance < rounds[0].distance * 0.7, `${rounds[0].distance} -> ${best.distance}`);
  assert.equal(best.distance, Math.min(...rounds.map((r) => r.distance)));
});

test('the loop stops at once when the first recipe already matches', async () => {
  const target = { bass: 0.3 };
  const { rounds } = await refineMatch(target, { build: (r) => r, measure: async () => ({ bass: 0.3 }) });
  assert.equal(rounds.length, 1);
});

test('with the real recipe builder, every round is a valid chain with the same pedals', async () => {
  const target = { bass: 0.4, treble: -0.3, drive: 0.5, driveType: 'overdrive', compression: 0.5 };
  const { rounds } = await refineMatch(target, {
    build: (request) => recipeFromProfile(effects, request, 42),
    measure: async () => ({ bass: 0.1, treble: -0.1, drive: 0.3, compression: 0.3 }),
  });
  assert.ok(rounds.length > 1);
  for (const r of rounds) {
    assert.deepEqual(validateChain(r.recipe.slots, byId), []);
    assert.deepEqual(r.recipe.slots.map((s) => s.effectId), rounds[0].recipe.slots.map((s) => s.effectId));
  }
  // Asking for more bass and drive moves knobs.
  assert.notDeepEqual(rounds[1].recipe.slots, rounds[0].recipe.slots);
});

test('pinChoices fixes the drive type so a corrected amount keeps the same pedal', () => {
  assert.equal(pinChoices({ drive: 0.5 }).driveType, 'overdrive');
  assert.equal(pinChoices({ drive: 0.8 }).driveType, 'distortion');
  assert.equal(pinChoices({ drive: 0.5, driveType: 'fuzz' }).driveType, 'fuzz');
  assert.ok(!('driveType' in pinChoices({ drive: 0.1 })));
});

test('a correction never drops an asked-for drive or compressor below where it disappears', () => {
  const next = correctedRequest({ drive: 0.3, compression: 0.4 }, { drive: 0.3, compression: 0.4 }, { drive: 0.9, compression: 1 });
  assert.equal(next.drive, 0.2);
  assert.equal(next.compression, 0.3);
});

test('a field the preview does not follow goes back to the clip value instead of running to the limit', async () => {
  const target = { bass: 0.4, compression: 0.5 };
  const { rounds } = await refineMatch(target, {
    build: (request) => ({ asked: request }),
    // Bass follows the request; compression always measures 0.
    measure: async (recipe) => ({ bass: 0.5 * recipe.asked.bass, compression: 0 }),
    rounds: 5,
  });
  const last = rounds.at(-1).request;
  assert.equal(last.compression, 0.5);
  assert.ok(last.bass > 0.6, `bass request ${last.bass}`);
});

test('a request stays within MAX_SHIFT of the clip value', () => {
  const next = correctedRequest({ bass: -0.3 }, { bass: -0.6 }, { bass: 0.2 });
  assert.equal(next.bass, -0.7);
});
