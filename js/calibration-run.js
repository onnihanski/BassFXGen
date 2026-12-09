// Runs a calibration plan on a rig (the real pedal in calibration-rig.js, or the
// simulated one in calibration-sim.js). No DOM: the page passes callbacks, and the
// tests run the whole thing on the simulated rig.

import { PROBES, peakOf } from './calibration-dsp.js';
import {
  knobValues, recordStep, recordReference, effectEntry, addWarning, isEffectDone, referenceProbes, decayTailSeconds,
} from './calibration.js';

const QUIET_MARGIN_DB = 12; // "quiet" = within this of the noise floor
const QUIET_WAIT_MS = 6000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Wait until a delay or reverb tail has died away, so it does not leak into the
// next measurement. A tail that does not stop (a delay feeding back on itself) is
// cut by switching the effect off for a moment. Returns false if that was needed.
async function waitForQuiet(rig, floorDb, on) {
  const start = Date.now();
  while (Date.now() - start < QUIET_WAIT_MS) {
    if ((await rig.inputLevelDb(0.2)) < floorDb + QUIET_MARGIN_DB) return true;
    if (!rig.simulated) await sleep(100);
  }
  await rig.setOn(false);
  if (!rig.simulated) await sleep(1500);
  await rig.setOn(on);
  return false;
}

// plan: buildPlan() output; effectsById: Map; results: emptyResults() (or a loaded
// file to continue); levelDb: test level (peak dBFS).
// hooks: onReference(), onEffect(effect, index, count), onStep({ effect, step, metrics, recording, stored }),
// onWarning(text), shouldStop() -> boolean, waitIfPaused() -> Promise.
// Resolves to 'done' or 'stopped'. Effects that the results already hold are skipped.
export async function runCalibration({ plan, effectsById, rig, results, levelDb, hooks = {} }) {
  const sr = rig.sampleRate;
  const shouldStop = hooks.shouldStop ?? (() => false);
  const waitIfPaused = hooks.waitIfPaused ?? (async () => {});
  const warn = (effectId, text) => {
    addWarning(results, effectId, text);
    hooks.onWarning?.(text);
  };

  results.setup.sampleRate = sr;
  results.setup.testLevelDb = levelDb;
  const todo = plan.filter((entry) => effectsById.has(entry.effectId) && !isEffectDone(results, entry));
  if (todo.length === 0) return 'done';

  const floorDb = await rig.inputLevelDb(0.5);
  results.setup.noiseFloorDb = Math.round(floorDb * 10) / 10;

  // One sound through a measurement: returns the metrics (and the recording).
  const measure = async (kind, options) => {
    const probe = PROBES[kind];
    const { signal, meta } = probe.make(sr, levelDb, options);
    const recording = await rig.play(signal);
    const metrics = probe.analyse(recording, meta, sr, signal);
    if (peakOf(recording) > 0.98) metrics.clipped = true;
    return { metrics, recording };
  };

  // The reference: the first effect, switched off.
  hooks.onReference?.();
  const first = effectsById.get(todo[0].effectId);
  await rig.selectEffect(first);
  await rig.setOn(false);
  const sync = await rig.measureLatency(levelDb);
  results.setup.latencyMs = Math.round(sync.latencyMs * 10) / 10;
  for (const kind of referenceProbes(todo)) {
    await waitIfPaused();
    if (shouldStop()) return 'stopped';
    const { metrics, recording } = await measure(kind);
    if (metrics.clipped) hooks.onWarning?.('The reference recording clipped. Lower the test level or the computer\'s output volume.');
    recordReference(results, kind, metrics);
    hooks.onStep?.({ effect: null, step: { kind: 'reference', probe: kind }, metrics, recording, stored: metrics });
  }

  for (const entry of todo) {
    const effect = effectsById.get(entry.effectId);
    hooks.onEffect?.(effect, plan.indexOf(entry), plan.length);
    await waitIfPaused();
    if (shouldStop()) return 'stopped';

    const { defaults, zoomId } = await rig.selectEffect(effect);
    effectEntry(results, effect, { defaults, zoomId });
    // Measure the latency again with the effect off: two devices' clocks drift apart.
    await rig.setOn(false);
    const latency = await rig.measureLatency(levelDb);
    results.setup.latencyMs = Math.round(latency.latencyMs * 10) / 10;
    if (latency.confidence < 6) {
      warn(effect.id, `Latency was hard to measure (confidence ${latency.confidence.toFixed(1)}); check the cables and the test level.`);
    }

    for (const step of entry.steps) {
      await waitIfPaused();
      if (shouldStop()) return 'stopped';
      const values = knobValues(effect, defaults, step);
      await rig.setKnobs(effect, values);
      await rig.setOn(true);
      if (!(await waitForQuiet(rig, floorDb, true))) {
        warn(effect.id, `The sound did not die away before ${describeStep(step)}; the effect was switched off for a moment.`);
      }
      const options = step.probe === 'decay' ? { tailSec: decayTailSeconds(effect, values) } : undefined;
      const { metrics, recording } = await measure(step.probe, options);
      if (metrics.clipped) {
        warn(effect.id, `The recording clipped at ${describeStep(step)}. Lower the test level or the computer's output volume.`);
      }
      const stored = recordStep(results, effect, step, metrics, { defaults, zoomId });
      hooks.onStep?.({ effect, step, metrics, recording, stored });
    }
    await rig.setOn(false);
  }
  return 'done';
}

export function describeStep(step) {
  if (step.kind === 'reference') return `reference, effect off (${PROBES[step.probe].label.toLowerCase()})`;
  if (step.kind === 'baseline') return `defaults (${PROBES[step.probe].label.toLowerCase()})`;
  return `${step.param} = ${step.value} (${PROBES[step.probe].label.toLowerCase()})`;
}
