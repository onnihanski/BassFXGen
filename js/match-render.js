// "Refine match" (#135) in the page: plays a recipe through the Listen preview
// offline (faster than real time, nothing heard) with a built-in loop, and
// measures the result the same way as the clip. Uses Web Audio, so it runs in
// the browser only; the loop logic is in js/match-refine.js.

import { planChain, chainShape } from './preview-plan.js';
import { calibrateChain } from './preview-calibrated.js';
import { parseResults } from './calibration.js';
import { createEngine, loadWorklet } from './preview-audio.js';
import { loopsFor, renderLoop } from './preview-loops.js';
import { loadBassBanks } from './bass-samples.js';
import { prepare, analyseAudio, profileFromFeatures } from './audio-analysis.js';
import { achievedProfile } from './match-refine.js';

const SAMPLE_RATE = 32000;
const SECONDS = 6;
// Skip the start, while the chain's gains settle.
const SKIP_SECONDS = 0.3;

// The same calibration file Listen uses, when it is switched on (B2 only).
function calibrationResults(guitar) {
  if (guitar) return null;
  try {
    if (localStorage.getItem('bassfxgen.listenCalibration') !== 'on') return null;
    const results = parseResults(localStorage.getItem('bassfxgen.calibration') ?? '');
    return results.pedal === 'b2four' ? results : null;
  } catch {
    return null;
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Renders the slots (an empty list = the dry loop) and returns the channels.
async function render(slots, effectsById, guitar, loop) {
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const length = Math.round(SECONDS * SAMPLE_RATE);
  const ctx = new OfflineCtx(2, length, SAMPLE_RATE);
  const engine = createEngine(ctx, { worklet: await loadWorklet(ctx) });
  engine.setCabinet(null);
  // The engine builds its graph in steps (as Listen does); give it a moment.
  await pause(0);
  const opts = { guitar };
  const planned = calibrateChain(planChain(slots, effectsById, opts), slots, effectsById, calibrationResults(guitar), opts);
  engine.setChain(planned, chainShape(planned));
  await engine.ready();
  await pause(10);
  engine.setLevel(1);
  const buffer = ctx.createBuffer(1, Math.min(loop.length, length), SAMPLE_RATE);
  buffer.copyToChannel(loop.subarray(0, buffer.length), 0);
  engine.play(buffer);
  const out = await ctx.startRendering();
  const skip = Math.round(SKIP_SECONDS * SAMPLE_RATE);
  return [...Array(out.numberOfChannels)].map((_, c) => out.getChannelData(c).subarray(skip));
}

function profileOf(channels, instrument) {
  const features = analyseAudio(prepare(channels, SAMPLE_RATE), { instrument });
  return profileFromFeatures(features).profile;
}

// A measurer for one pedal: measure(recipe) -> promise of what the recipe adds
// to the dry loop, as a tone profile. The dry loop is measured once.
export function createMeasurer({ effectsById, guitar }) {
  const instrument = guitar ? 'guitar' : 'bass';
  let loop = null;
  let dry = null;
  return async function measure(recipe) {
    // The bass loop plays recorded notes (#172) once they have loaded.
    loop ??= renderLoop(loopsFor(instrument)[0].id, SAMPLE_RATE, undefined, await loadBassBanks());
    dry ??= profileOf(await render([], effectsById, guitar, loop), instrument);
    const slots = recipe.slots.filter((s) => !s.off);
    return achievedProfile(profileOf(await render(slots, effectsById, guitar, loop), instrument), dry);
  };
}
