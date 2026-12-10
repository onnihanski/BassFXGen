// The calibration plan, the results file and a whole run on the simulated pedal.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  probeFor, knobPoints, buildPlan, knobValues, estimateSeconds, emptyResults, recordStep, recordReference, isEffectDone,
  parseResults, lookupMeasurement, relativeMetrics, CALIBRATION_FORMAT, RUN_PARTS,
} from '../js/calibration.js';
import { BANDS_HZ, probeSeconds } from '../js/calibration-dsp.js';
import { createSimulatedRig, SIM } from '../js/calibration-sim.js';
import { runCalibration } from '../js/calibration-run.js';
import { isOnGrid } from '../js/param-grid.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
const effectsById = new Map(effects.map((e) => [e.id, e]));
const byId = (id) => effectsById.get(id);
const fresh = () => emptyResults({
  pedal: 'b2four', pedalName: 'B2 FOUR', simulated: true, sampleRate: 48000, testLevelDb: -18, points: 3, bandsHz: BANDS_HZ,
});

test('probeFor picks a test by knob name and category', () => {
  const param = (effect, name) => effect.params.find((p) => p.name === name);
  assert.equal(probeFor(byId('dynamic-compressor'), param(byId('dynamic-compressor'), 'VOL')), 'level');
  assert.equal(probeFor(byId('dynamic-compressor'), param(byId('dynamic-compressor'), 'SENSE')), 'dynamics');
  assert.equal(probeFor(byId('dynamic-compressor'), param(byId('dynamic-compressor'), 'TONE')), 'response');
  assert.equal(probeFor(byId('delay'), param(byId('delay'), 'TIME')), 'decay');
  assert.equal(probeFor(byId('delay'), param(byId('delay'), 'MIX')), 'decay');
  assert.equal(probeFor(byId('ampg-svt'), param(byId('ampg-svt'), 'GAIN')), 'drive');
  assert.equal(probeFor(byId('tremolo'), param(byId('tremolo'), 'RATE')), 'modulation');
  assert.equal(probeFor(byId('pitchshift'), param(byId('pitchshift'), 'SHIFT')), 'pitch');
});

test('knobPoints are values the pedal really has', () => {
  for (const effect of effects) {
    for (const param of effect.params) {
      const points = knobPoints(param, 5);
      assert.ok(points.length >= 1, `${effect.id} ${param.name}`);
      for (const v of points) {
        if (param.type === 'list') assert.ok(param.values.includes(v), `${effect.id} ${param.name} ${v}`);
        else assert.ok(isOnGrid(param, v), `${effect.id} ${param.name} ${v} is on the knob's grid`);
      }
    }
  }
  const vol = byId('dynamic-compressor').params.find((p) => p.name === 'VOL');
  assert.deepEqual(knobPoints(vol, 3), [0, 50, 100]);
});

test('buildPlan measures defaults and each knob; delay MODE follows TIME', () => {
  const [entry] = buildPlan([byId('delay')], { points: 3 });
  assert.deepEqual(entry.steps.filter((s) => s.kind === 'baseline').map((s) => s.probe), ['response', 'decay']);
  assert.ok(!entry.steps.some((s) => s.param === 'MODE'), 'MODE is not turned on its own');
  const time = entry.steps.filter((s) => s.param === 'TIME').map((s) => s.value);
  assert.deepEqual([time[0], time.at(-1)], [1, 4000]);
  const values = knobValues(byId('delay'), { TIME: 300, MODE: 'SHORT', REPEAT: 50, MIX: 50 }, { kind: 'knob', param: 'TIME', value: 4000 });
  assert.equal(values.MODE, 'LONG');
});

test('a full B2 run at 3 points is estimated at about an hour and a half or less', () => {
  const plan = buildPlan(effects.filter((e) => e.category !== 'PEDAL'), { points: 3 });
  const minutes = estimateSeconds(plan, probeSeconds, effectsById) / 60;
  assert.ok(minutes > 20 && minutes < 95, `${minutes} minutes`);
});

test('the four run parts cover every effect type but PEDAL once, about 20 minutes each', () => {
  const covered = RUN_PARTS.flatMap((p) => p.categories);
  const categories = [...new Set(effects.map((e) => e.category))].filter((c) => c !== 'PEDAL');
  assert.deepEqual([...covered].sort(), categories.sort());
  for (const part of RUN_PARTS) {
    const plan = buildPlan(effects.filter((e) => part.categories.includes(e.category)), { points: 3 });
    const minutes = estimateSeconds(plan, probeSeconds, effectsById) / 60;
    assert.ok(minutes > 15 && minutes < 26, `${part.label}: ${minutes} minutes`);
  }
});

test('recordStep stores gain relative to the reference', () => {
  const results = fresh();
  const effect = byId('dynamic-compressor');
  recordReference(results, 'level', { levelDb: -20 });
  recordStep(results, effect, { kind: 'knob', param: 'VOL', value: 100, probe: 'level' }, { levelDb: -14 });
  recordStep(results, effect, { kind: 'knob', param: 'VOL', value: 0, probe: 'level' }, { levelDb: -80 });
  const points = results.effects['dynamic-compressor'].knobs.VOL.points;
  assert.deepEqual(points.map((p) => [p.value, p.gainDb]), [[0, -60], [100, 6]]);
  assert.equal(lookupMeasurement(results, 'dynamic-compressor', 'VOL', 50, 'gainDb'), -27);
  assert.equal(lookupMeasurement(results, 'dynamic-compressor', 'VOL', 200, 'gainDb'), 6, 'clamped to the last point');
  assert.equal(lookupMeasurement(results, 'dynamic-compressor', 'TONE', 50, 'gainDb'), null);
  const r = relativeMetrics('response', { bandsDb: [1, null, 3] }, { bandsDb: [0, 0, 4] });
  assert.deepEqual(r.bandsDb, [1, null, -1]);
});

test('parseResults accepts its own files and explains others', () => {
  const results = fresh();
  assert.equal(parseResults(JSON.stringify(results)).format, CALIBRATION_FORMAT);
  assert.throws(() => parseResults('{'), /not JSON/);
  assert.throws(() => parseResults('{"format":"bassfxgen.zoom-backup"}'), /not a calibration file/);
  assert.throws(() => parseResults({ ...results, version: 99 }), /newer version/);
});

test('a simulated run measures what the toy pedal does', async () => {
  const chosen = ['dynamic-compressor', 'delay', 'hall-reverb', 'tremolo'].map(byId);
  const plan = buildPlan(chosen, { points: 3 });
  const results = fresh();
  const steps = [];
  const outcome = await runCalibration({
    plan, effectsById, rig: createSimulatedRig(), results, levelDb: -18,
    hooks: { onStep: (s) => { if (s.effect) steps.push(s); } },
  });
  assert.equal(outcome, 'done');
  assert.equal(steps.length, plan.reduce((n, p) => n + p.steps.length, 0));
  assert.ok(Math.abs(results.setup.latencyMs - 1517 / 48) < 0.1, `latency ${results.setup.latencyMs}`);
  assert.ok(results.reference.response && results.reference.decay, 'reference measured once');
  for (const entry of plan) assert.ok(isEffectDone(results, entry), entry.effectId);

  // VOL: the toy's curve is 40·log10(n / 0.8) dB.
  const vol = results.effects['dynamic-compressor'].knobs.VOL.points;
  const top = vol.find((p) => p.value === 100);
  // The compressor works at defaults too, so compare two VOL settings with each other.
  const mid = vol.find((p) => p.value === 50);
  assert.ok(Math.abs((top.gainDb - mid.gainDb) - (SIM.volumeDb(1) - SIM.volumeDb(0.5))) < 0.5, 'VOL step');

  const time = results.effects.delay.knobs.TIME.points;
  for (const p of time.filter((q) => q.value >= 100)) assert.ok(Math.abs(p.echoMs - p.value) <= 6, `echo at ${p.value} ms: ${p.echoMs}`);

  const decay = results.effects['hall-reverb'].knobs.DECAY.points;
  const param = byId('hall-reverb').params.find((p) => p.name === 'DECAY');
  for (const p of decay.filter((q) => q.value > param.min)) {
    const expected = SIM.rt60((p.value - param.min) / (param.max - param.min));
    assert.ok(Math.abs(p.rt60 - expected) / expected < 0.25, `RT60 at DECAY ${p.value}: ${p.rt60} vs ${expected}`);
  }

  const rate = results.effects.tremolo.knobs.RATE.points.find((p) => p.value === 100);
  assert.ok(Math.abs(rate.ampRateHz - SIM.modRateHz(1)) < 0.2, `tremolo rate ${rate.ampRateHz}`);
  assert.ok(JSON.parse(JSON.stringify(results)).effects.delay, 'results survive JSON');
});

test('a stopped run can be continued from its results', async () => {
  const chosen = ['dynamic-compressor', 'tremolo'].map(byId);
  const plan = buildPlan(chosen, { points: 2 });
  const results = fresh();
  let steps = 0;
  const first = await runCalibration({
    plan, effectsById, rig: createSimulatedRig(), results, levelDb: -18,
    hooks: { onStep: (s) => { if (s.effect) steps += 1; }, shouldStop: () => steps >= plan[0].steps.length },
  });
  assert.equal(first, 'stopped');
  assert.ok(isEffectDone(results, plan[0]));
  assert.ok(!isEffectDone(results, plan[1]));
  const seen = [];
  const second = await runCalibration({
    plan, effectsById, rig: createSimulatedRig(), results: parseResults(JSON.stringify(results)), levelDb: -18,
    hooks: { onEffect: (e) => seen.push(e.id) },
  });
  assert.equal(second, 'done');
  assert.deepEqual(seen, ['tremolo'], 'the finished effect is skipped');
  assert.equal(steps, plan[0].steps.length);
});
