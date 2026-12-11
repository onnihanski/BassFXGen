// Listen drive voicings (#170): js/preview-voicing.js and how preview-plan.js uses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { voiceFor, voicedCurveValue, VOICED_CURVES } from '../js/preview-voicing.js';
import { planFor, planChain, chainShape, shaperCurve } from '../js/preview-plan.js';
import { calibratePlan } from '../js/preview-calibrated.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const byId = (list, id) => list.find((e) => e.id === id);

test('drives get the voice of the original Zoom names', () => {
  const voice = (name) => voiceFor(name)?.id ?? null;
  assert.equal(voice('BASS TS DRIVE'), 'ts808');
  assert.equal(voice('TS DRIVE'), 'ts808');
  assert.equal(voice('TS+BOOST DRIVE'), 'ts808');
  assert.equal(voice('SQUEAK DISTORTION'), 'rat');
  assert.equal(voice('NEW YORK MUFF FUZZ'), 'big-muff');
  assert.equal(voice('BASS FUZZ SMILE'), 'fuzz-face');
  assert.equal(voice('DARK OVERDRIVE'), 'b3k');
  for (const name of ['RC DRIVE', 'EP DRIVE', 'BASS OCTAVE FUZZ', 'BASS METAL DRIVE', 'DARK PREAMP', 'SPOT BOOSTER']) {
    assert.equal(voice(name), null, name);
  }
});

test('voiced clippers: bounded and rising; diodes symmetric, germanium lopsided', () => {
  for (const type of VOICED_CURVES) {
    let last = -Infinity;
    for (let u = -10; u <= 10; u += 0.25) {
      const y = voicedCurveValue(type, u);
      assert.ok(Math.abs(y) <= 1.01 && y >= last - 1e-12, `${type} at ${u}`);
      last = y;
    }
    assert.equal(shaperCurve(type, 101).length, 101);
  }
  assert.ok(Math.abs(voicedCurveValue('diode', 3) + voicedCurveValue('diode', -3)) < 1e-12);
  assert.ok(Math.abs(voicedCurveValue('germanium', -1)) > Math.abs(voicedCurveValue('germanium', 1)), 'negative half clips first');
});

test('Tube Screamer: clean term, 720 Hz before the diodes, 723 Hz after', () => {
  const ts = byId(b2, 'bass-ts-drive');
  const plan = planFor(ts, { GAIN: 50, TONE: 50, BALANCE: 100, VOL: 80 });
  assert.equal(plan.voice, 'ts808');
  assert.equal(plan.unity, 1);
  assert.equal(plan.stages[0].filters[0].freq, 720);
  assert.equal(plan.post[0].freq, 723);
  const gain = (g) => planFor(ts, { GAIN: g, TONE: 50, BALANCE: 100, VOL: 80 }).preGain;
  assert.ok(Math.abs(gain(0) - 12) < 1e-9 && Math.abs(gain(100) - 118) < 1e-9);
});

test('RAT: FILTER up darkens, as on the original', () => {
  const rat = byId(b2, 'squeak-distortion');
  const tone = (f) => planFor(rat, { GAIN: 50, FILTER: f, VOL: 80, DRY: 0 }).toneHz;
  assert.ok(tone(100) < tone(0));
  assert.ok(Math.abs(tone(100) - 475) < 1e-6);
});

test('Big Muff: two stages, mids scooped most with TONE in the middle', () => {
  const muff = byId(b2, 'new-york-muff-fuzz');
  const scoop = (t) => planFor(muff, { SUSTAIN: 50, TONE: t, BALANCE: 100, VOL: 80 }).bands[0].gain;
  assert.equal(planFor(muff, { SUSTAIN: 50, TONE: 50, BALANCE: 100, VOL: 80 }).stages.length, 2);
  assert.ok(scoop(50) < scoop(0) && scoop(50) < scoop(100));
  assert.ok(Math.abs(scoop(50) + 6.5) < 1e-9);
});

test('a G2 drive with the same original gets the same voice; TS+BOOST keeps its BASS/TREBLE', () => {
  assert.equal(planFor(byId(g2, 'squeak-distortion'), { GAIN: 50, FLTR: 50, VOL: 80, DRYMX: 0 }, { guitar: true }).voice, 'rat');
  const tsb = byId(b2, 'ts-boost-drive');
  const plan = planFor(tsb, { GAIN: 50, TONE: 50, VOL: 80, COMP: 1, BOOST: 50, BASS: 70, TREBLE: 30, ORDER: 'BOOST-OD' });
  assert.equal(plan.voice, 'ts808');
  assert.ok(plan.bands.some((b) => b.type === 'lowshelf' && b.freq === 120));
});

test('changing a voiced drive for another rebuilds the chain', () => {
  const effects = new Map(b2.map((e) => [e.id, e]));
  const a = planChain([{ effectId: 'bass-ts-drive', values: { GAIN: 50, TONE: 50, BALANCE: 100, VOL: 80 } }], effects);
  const b = planChain([{ effectId: 'bass-ts-drive', values: { GAIN: 90, TONE: 20, BALANCE: 60, VOL: 70 } }], effects);
  assert.equal(chainShape(a), chainShape(b), 'knob turns update in place');
});

test('a calibrated distortion amount replaces the voice\'s clipping stages', () => {
  const ts = byId(b2, 'bass-ts-drive');
  const values = { GAIN: 50, TONE: 50, BALANCE: 100, VOL: 80 };
  const results = {
    pedal: 'b2four',
    effects: { 'bass-ts-drive': { knobs: { GAIN: { points: [{ value: 50, thdPct: 12 }] } } } },
  };
  const { plan, used } = calibratePlan(planFor(ts, values), ts, values, results);
  assert.ok(used.includes('distortion'), used.join(','));
  assert.equal(plan.stages, undefined);
  assert.equal(plan.curve, 'soft');
  assert.ok(plan.post?.length, 'fixed filters stay');
});
