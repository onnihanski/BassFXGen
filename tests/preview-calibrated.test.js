// Listen with calibration results: measured numbers replace the guesses, and
// nothing changes where the file has no answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { calibratePlan, calibrateChain, estimatedResponse, preGainForThd, shaperThd } from '../js/preview-calibrated.js';
import { planFor, planChain } from '../js/preview-plan.js';
import { buildPlan, emptyResults } from '../js/calibration.js';
import { BANDS_HZ } from '../js/calibration-dsp.js';
import { createSimulatedRig, simulatedDefaults } from '../js/calibration-sim.js';
import { runCalibration } from '../js/calibration-run.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
const effectsById = new Map(effects.map((e) => [e.id, e]));
const byId = (id) => effectsById.get(id);

// One simulated run for all the tests below.
const ids = ['delay', 'hall-reverb', 'tremolo', 'bass-graphic-eq', 'dynamic-compressor', 'dark-overdrive', 'pitchshift'];
let resultsPromise;
function results() {
  resultsPromise ??= (async () => {
    const chosen = ids.map(byId).filter(Boolean);
    const r = emptyResults({ pedal: 'b2four', pedalName: 'Simulated pedal', simulated: true, sampleRate: 48000, testLevelDb: -18, points: 3, bandsHz: BANDS_HZ });
    await runCalibration({ plan: buildPlan(chosen, { points: 3 }), effectsById, rig: createSimulatedRig(), results: r, levelDb: -18 });
    return r;
  })();
  return resultsPromise;
}

test('the effects the tests use exist', () => {
  for (const id of ids) assert.ok(byId(id), id);
});

test('delay: measured echo time and repeats replace the guesses', async () => {
  const r = await results();
  const effect = byId('delay');
  const values = { ...simulatedDefaults(effect), TIME: 4000, MODE: 'LONG', REPEAT: 100 };
  const { plan, used } = calibratePlan(planFor(effect, values), effect, values, r);
  assert.ok(Math.abs(plan.timeMs - 4000) <= 6, `time ${plan.timeMs}`);
  assert.ok(used.includes('echo time') && used.includes('repeats'));
  // The toy delay's REPEAT 100 feeds back 0.9 of each echo.
  assert.ok(Math.abs(plan.feedback - 0.9) < 0.05, `feedback ${plan.feedback}`);
});

test('reverb decay and tremolo rate come from the file', async () => {
  const r = await results();
  const hall = byId('hall-reverb');
  const values = { ...simulatedDefaults(hall), DECAY: hall.params.find((p) => p.name === 'DECAY').max };
  const { plan } = calibratePlan(planFor(hall, values), hall, values, r);
  assert.ok(plan.decay > 3.5 && plan.decay < 5, `decay ${plan.decay}`);

  const trem = byId('tremolo');
  const tv = { ...simulatedDefaults(trem), RATE: 100 };
  const t = calibratePlan(planFor(trem, tv), trem, tv, r);
  assert.ok(Math.abs(t.plan.rate - 6.3) < 0.3, `rate ${t.plan.rate}`);
  assert.ok(t.used.includes('depth'));
});

test('an EQ effect becomes the measured response', async () => {
  const r = await results();
  const effect = byId('bass-graphic-eq');
  if (!effect) return;
  const values = simulatedDefaults(effect);
  const { plan, used } = calibratePlan(planFor(effect, values), effect, values, r);
  assert.deepEqual(used, ['frequency response']);
  assert.ok(plan.bands.length > 20 && plan.bands.every((b) => b.type === 'peaking'));
  assert.equal(plan.out, 1);
  const response = estimatedResponse(r.effects['bass-graphic-eq'], values);
  assert.deepEqual(response, r.effects['bass-graphic-eq'].baseline.response.bandsDb, 'at the defaults: the measured baseline');
});

test('VOL moves the level by what the pedal measured', async () => {
  const r = await results();
  const effect = byId('dynamic-compressor');
  const defaults = r.effects['dynamic-compressor'].defaults;
  const atDefault = calibratePlan(planFor(effect, defaults), effect, defaults, r).plan.out;
  const loud = { ...defaults, VOL: 100 };
  const { plan, used } = calibratePlan(planFor(effect, loud), effect, loud, r);
  assert.ok(used.includes('VOL'));
  const measured = r.effects['dynamic-compressor'].knobs.VOL.points;
  const step = measured.find((p) => p.value === 100).gainDb - measured.find((p) => p.value === defaults.VOL).gainDb;
  assert.ok(Math.abs(20 * Math.log10(plan.out / atDefault) - step) < 0.01);
});

test('drive: the pre-gain is chosen to give the measured distortion', () => {
  for (const thd of [5, 20, 40]) {
    const gain = preGainForThd('soft', thd);
    assert.ok(Math.abs(shaperThd('soft', gain) - thd) < 1.5, `${thd}% -> ${shaperThd('soft', gain)}%`);
  }
  assert.ok(preGainForThd('soft', 40) > preGainForThd('soft', 5));
});

test('without results, or for effects the file lacks, the plan is unchanged', async () => {
  const r = await results();
  const slots = [{ effectId: 'tremolo', values: simulatedDefaults(byId('tremolo')) }, { effectId: 'ampg-svt', values: simulatedDefaults(byId('ampg-svt')) }];
  const planned = planChain(slots, effectsById);
  assert.equal(calibrateChain(planned, slots, effectsById, null), planned);
  const calibrated = calibrateChain(planned, slots, effectsById, r);
  assert.ok(calibrated[0].calibrated.length > 0);
  assert.deepEqual(calibrated[1].calibrated, []);
  assert.equal(calibrated[1].plan, planned[1].plan);
});
