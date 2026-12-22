// "Listen" level match (#168) in the page: measures each effect once at the
// pedal's knob defaults, offline (faster than real time, nothing heard), with the
// first built-in loop, and keeps the trim that brings it to the dry loop's
// loudness. The rules are in js/preview-trim.js; this file only renders.

import { planChain, chainShape } from './preview-plan.js';
import { createEngine, loadWorklet } from './preview-audio.js';
import { loopsFor, renderLoop } from './preview-loops.js';
import { loadBassBanks } from './bass-samples.js';
import { defaultValues, rmsOf, trimFromRms, trimmable } from './preview-trim.js';

const SAMPLE_RATE = 24000;
const SECONDS = 4;
const SKIP_SECONDS = 0.3; // while the chain's gains settle
const DEFAULTS_URL = new URL('../data/pedal-defaults.json', import.meta.url);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let defaultsFile = null;
function loadDefaults() {
  defaultsFile ??= fetch(DEFAULTS_URL).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return defaultsFile;
}

// One effect's slot (null = dry) through the preview, as RMS of the output.
async function loudness(slot, effectsById, guitar, loop) {
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const length = Math.round(SECONDS * SAMPLE_RATE);
  const ctx = new OfflineCtx(2, length, SAMPLE_RATE);
  const engine = createEngine(ctx, { worklet: await loadWorklet(ctx) });
  engine.setCabinet(null);
  await pause(0);
  const planned = planChain(slot ? [slot] : [], effectsById, { guitar });
  engine.setChain(planned, chainShape(planned));
  await engine.ready();
  await pause(10);
  engine.setLevel(1);
  const buffer = ctx.createBuffer(1, Math.min(loop.length, length), SAMPLE_RATE);
  buffer.copyToChannel(loop.subarray(0, buffer.length), 0);
  engine.play(buffer);
  const out = await ctx.startRendering();
  const skip = Math.round(SKIP_SECONDS * SAMPLE_RATE);
  return rmsOf([...Array(out.numberOfChannels)].map((_, c) => out.getChannelData(c).subarray(skip)));
}

// getPedal() -> pedal profile, getEffectsById() -> Map.
// trims() -> Map effectId -> gain, for the current pedal, of what is measured so far.
// measure(slots) -> promise of true when it measured something new (then refresh).
export function createLevelMatcher({ getPedal, getEffectsById }) {
  const cache = new Map(); // pedal id -> Map effectId -> trim
  const dry = new Map(); // instrument -> RMS
  let busy = null;

  const trimsOf = (pedalId) => cache.get(pedalId) ?? cache.set(pedalId, new Map()).get(pedalId);

  async function run(slots) {
    const pedal = getPedal();
    const pedalDefaults = (await loadDefaults())[pedal.id];
    if (!pedalDefaults) return false;
    const effectsById = getEffectsById();
    const guitar = pedal.instrument === 'guitar';
    const instrument = guitar ? 'guitar' : 'bass';
    const trims = trimsOf(pedal.id);
    const todo = [...new Set(slots.map((s) => s.effectId))].filter((id) => !trims.has(id) && effectsById.has(id));
    if (!todo.length) return false;
    const loop = renderLoop(loopsFor(instrument)[0].id, SAMPLE_RATE, undefined, await loadBassBanks());
    if (!dry.has(instrument)) dry.set(instrument, await loudness(null, effectsById, guitar, loop));
    for (const id of todo) {
      const effect = effectsById.get(id);
      const values = defaultValues(effect, pedalDefaults);
      const slot = { effectId: id, name: effect.name, values: values ?? {} };
      const [p] = planChain([slot], effectsById, { guitar });
      try {
        trims.set(id, values && trimmable(p) ? trimFromRms(dry.get(instrument), await loudness(slot, effectsById, guitar, loop)) : 1);
      } catch {
        trims.set(id, 1); // not again on every refresh
      }
    }
    return true;
  }

  return {
    trims: () => trimsOf(getPedal().id),
    // One measurement at a time; a call while one runs waits for it, then checks again.
    async measure(slots) {
      while (busy) await busy;
      busy = run(slots).catch(() => false);
      try { return await busy; } finally { busy = null; }
    },
  };
}
