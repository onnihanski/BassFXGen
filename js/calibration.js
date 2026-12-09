// What the calibration page measures, in what order, and the results file.
// Pure (no DOM, no Web Audio, no MIDI), so it can be tested with node --test.
//
// First the reference: an effect in pedal slot 1 switched off, so the signal only
// passes through the pedal and the audio interface. Then, for every effect: put it
// in slot 1 with the pedal's own default knob values, measure it at its defaults,
// then turn one knob at a time through a few values while the others stay at
// default. Results are stored relative to the reference.
// Which test a knob gets depends on its name and the effect's category.

import { gridOf, linkValues } from './param-grid.js';

export const CALIBRATION_FORMAT = 'bassfxgen.calibration';
export const CALIBRATION_VERSION = 1;

// --- Which probe for which knob -------------------------------------------------

const NAME_PROBES = [
  ['level', ['VOL', 'OUTPUT', 'LEVEL']],
  ['drive', ['GAIN', 'DRIVE', 'DIST', 'FUZZ', 'BOOST', 'INPUT']],
  ['dynamics', ['SENSE', 'COMP', 'THRSHLD', 'RATIO', 'KNEE', 'ATTACK', 'RELEASE', 'LOCOMP', 'HICOMP', 'LOTHR', 'HITHR', 'DETECT', 'SUSTAIN']],
  ['pitch', ['SHIFT', 'FINE', 'OCT', 'OCT1', 'OCT2', 'SUB', 'CENT', 'KEY', 'SCALE', 'HARMNIC']],
  ['modulation', ['RATE', 'SPEED', 'WAVE', 'P-P', 'DUTY', 'STEP', 'PATTERN']],
  ['decay', ['DECAY', 'TAIL', 'PRE DLY', 'SIZE', 'REFLECT', 'REPEAT', 'TIMEA', 'TIMEB', 'REP A', 'REP B', 'DLYMX', 'HI-DMP']],
];

// The test each category's own character needs. Knobs that the name list does
// not place (TONE, MIX, DEPTH, ...) get the category's probe.
export const CATEGORY_PROBE = {
  DYNAMICS: 'dynamics',
  FILTER: 'response',
  PEDAL: 'response',
  SFX: 'response',
  DRIVE: 'drive',
  PREAMP: 'response',
  'BASS AMP': 'response',
  AMP: 'response',
  MODULATION: 'modulation',
  'PITCH SHIFT': 'pitch',
  SYNTH: 'pitch',
  DELAY: 'decay',
  REVERB: 'decay',
};

// Tone-shaping knob names always get the frequency response, whatever the category.
const RESPONSE_NAMES = new Set(['TONE', 'BASS', 'MID', 'TREBLE', 'LO', 'HI', 'PRESENC', 'MID-FREQ', 'LO-MID',
  'HI-MID', 'BASS-F', 'MID-F', 'TRBL-F', 'LO-FREQ', 'HI-FREQ', 'LOTYPE', 'HICUT', 'LOCUT', 'Q', 'FREQ', 'FREQ1',
  'FREQ2', 'RESO', 'BRIGHT', 'ULTRA', 'DEEP', 'ENHANCE', 'HIBOOST', 'FILTER', 'COLOR', 'CHARA', 'VINTAGE', 'STYLE',
  'CHANNEL', 'TYPE']);

export function probeFor(effect, param) {
  const name = param.name;
  if (/^\d+(\.\d+)?k?Hz$/i.test(name) || RESPONSE_NAMES.has(name)) return 'response';
  // TIME and MIX mean echoes on a delay or reverb, something else elsewhere.
  if (['TIME', 'MIX', 'DRY', 'WET', 'BALANCE', 'BLEND'].includes(name)) {
    if (effect.category === 'DELAY' || effect.category === 'REVERB') return 'decay';
    if (name === 'TIME') return CATEGORY_PROBE[effect.category] ?? 'response';
    return effect.category === 'MODULATION' || effect.category === 'PITCH SHIFT' || effect.category === 'SYNTH'
      ? CATEGORY_PROBE[effect.category]
      : 'response';
  }
  for (const [probe, names] of NAME_PROBES) if (names.includes(name)) return probe;
  if (name === 'DEPTH' || name === 'MOD' || name === 'MIN' || name === 'MAX') {
    return effect.category === 'MODULATION' ? 'modulation' : CATEGORY_PROBE[effect.category] ?? 'response';
  }
  return CATEGORY_PROBE[effect.category] ?? 'response';
}

// The probes run at an effect's default settings: the frequency response (which
// also gives the overall gain) plus the category's own test.
export function baselineProbes(effect) {
  const own = CATEGORY_PROBE[effect.category];
  return ['response', ...(own && own !== 'response' ? [own] : [])];
}

// The probes the reference needs: every probe the plan uses.
export function referenceProbes(plan) {
  const used = new Set(plan.flatMap((entry) => entry.steps.map((s) => s.probe)));
  return ['level', 'response', 'drive', 'decay', 'modulation', 'dynamics', 'pitch'].filter((p) => used.has(p));
}

// The full run (about 80 minutes at 3 values per knob) in four parts of about 20
// minutes each, in signal-chain order. Each part adds to the same results file.
// PEDAL effects are left out: they follow an expression pedal the run doesn't move.
export const RUN_PARTS = [
  { label: 'Part 1: dynamics, filters, pitch shifters', categories: ['DYNAMICS', 'FILTER', 'PITCH SHIFT'] },
  { label: 'Part 2: drives, preamps, SFX', categories: ['DRIVE', 'PREAMP', 'SFX'] },
  { label: 'Part 3: bass amps, synths, delays', categories: ['BASS AMP', 'SYNTH', 'DELAY'] },
  { label: 'Part 4: modulation, reverbs', categories: ['MODULATION', 'REVERB'] },
];

// --- Knob values -------------------------------------------------------------------

// count values spread over the knob's travel, on values the pedal really has
// (param-grid.js). A list knob gives every entry when it has at most maxList,
// otherwise count of them spread from first to last.
export function knobPoints(param, count, values = null, maxList = 6) {
  if (param.type === 'list') {
    const list = param.values;
    if (list.length <= maxList) return [...list];
    return spread(list.length, count).map((i) => list[i]);
  }
  const grid = gridOf(param, values);
  return [...new Set(spread(grid.length, count).map((i) => grid[i]))];
}

function spread(length, count) {
  if (length <= count) return Array.from({ length }, (_, i) => i);
  if (count <= 1) return [Math.floor((length - 1) / 2)];
  return Array.from({ length: count }, (_, i) => Math.round((i * (length - 1)) / (count - 1)));
}

// A knob that changes the effect's other knobs (delay MODE follows TIME) is
// measured through the knob the player turns: skip the follower.
function isFollower(effect, param) {
  return effect.params.some((p) => p.stepsByMode?.param === param.name);
}

// --- The plan ----------------------------------------------------------------------

// effects: the effects to measure (effects.json entries, in order).
// options.points: values per range knob (3 = min, middle, max).
// Returns [{ effectId, steps: [{ kind: 'baseline' | 'knob', param?, value?, probe }] }].
// Knob values that depend on the pedal's defaults are worked out at run time
// (knobValues), so the plan holds what to turn, not the final values.
export function buildPlan(effects, { points = 3, maxList = 6 } = {}) {
  return effects.map((effect) => {
    const steps = [];
    for (const probe of baselineProbes(effect)) steps.push({ kind: 'baseline', probe });
    for (const param of effect.params) {
      if (isFollower(effect, param)) continue;
      const probe = probeFor(effect, param);
      for (const value of knobPoints(param, points, null, maxList)) {
        steps.push({ kind: 'knob', param: param.name, value, probe });
      }
    }
    return { effectId: effect.id, steps };
  });
}

// The knob settings for one step: the defaults with one knob changed, and the
// knobs that follow it kept consistent (delay MODE follows TIME).
export function knobValues(effect, defaults, step) {
  if (step.kind !== 'knob') return { ...defaults };
  return linkValues(effect, { ...defaults, [step.param]: step.value }, step.param);
}

const SETTLE_SECONDS = 0.6; // MIDI messages, the pedal's knob smoothing and a gap

// How long to listen after the burst in the decay probe: long delays need more.
export function decayTailSeconds(effect, values) {
  if (effect.category === 'DELAY') {
    const times = effect.params.filter((p) => /^TIME/.test(p.name) && typeof values[p.name] === 'number').map((p) => values[p.name]);
    const longest = times.length ? Math.max(...times) : 1000;
    return Math.min(9, Math.max(1.5, (2.2 * longest) / 1000 + 0.6));
  }
  return effect.category === 'REVERB' ? 4 : 2;
}

// probeSeconds(kind, sampleRate, options): from calibration-dsp.js.
export function estimateSeconds(plan, probeSeconds, effectsById = null) {
  let total = 0;
  for (const { effectId, steps } of plan) {
    total += 2; // choosing the effect, reading its defaults, measuring the latency
    const effect = effectsById?.get(effectId);
    for (const step of steps) {
      const options = step.probe === 'decay' && effect
        ? { tailSec: decayTailSeconds(effect, step.kind === 'knob' ? { [step.param]: step.value } : {}) }
        : {};
      total += probeSeconds(step.probe, 8000, options) + SETTLE_SECONDS;
    }
  }
  return total;
}

// --- Results -------------------------------------------------------------------

export function emptyResults({ pedal, pedalName, firmware = null, simulated, sampleRate, testLevelDb, points, bandsHz, now = new Date() }) {
  return {
    format: CALIBRATION_FORMAT,
    version: CALIBRATION_VERSION,
    pedal,
    pedalName,
    firmware,
    simulated: Boolean(simulated),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    setup: { sampleRate, testLevelDb, points, latencyMs: null },
    bandsHz,
    // The pedal with the effect switched off, measured at the start of each run.
    reference: {},
    notes: [
      'Each effect sits alone in pedal slot 1; other knobs stay at the pedal\'s defaults while one knob turns.',
      'gainDb and bandsDb are relative to the reference (an effect switched off), so the rest of the signal path cancels out.',
      'Probes: level = 110 Hz sine; response = log sweep, third-octave bands; drive = 110 Hz at -12/-6/0 dB; ' +
        'decay = 20 ms noise burst; modulation = 220 Hz sine; dynamics = 110 Hz steps and a jump; pitch = 110 Hz sine.',
    ],
    effects: {},
  };
}

// Metrics of a measurement made relative to the same probe on the reference.
export function relativeMetrics(probe, metrics, off) {
  if (!off) return metrics;
  const out = { ...metrics };
  if ('levelDb' in metrics && off.levelDb != null) out.gainDb = round1(metrics.levelDb - off.levelDb);
  if (probe === 'response' && off.bandsDb) {
    out.bandsDb = metrics.bandsDb.map((v, i) => (v == null || off.bandsDb[i] == null ? null : round1(v - off.bandsDb[i])));
    // One number for "how much louder or quieter": the mean over 63 Hz to 2 kHz.
    const mid = out.bandsDb.slice(3, 20).filter((v) => v != null);
    out.gainDb = mid.length ? round1(mid.reduce((s, v) => s + v, 0) / mid.length) : null;
  }
  if ((probe === 'drive' || probe === 'dynamics') && off[probe === 'drive' ? 'points' : 'curve']) {
    const key = probe === 'drive' ? 'points' : 'curve';
    out[key] = metrics[key].map((p, i) => ({ ...p, gainDb: round1(p.levelDb - off[key][i].levelDb) }));
  }
  return out;
}

const round1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

export function effectEntry(results, effect, { defaults = null, zoomId = null } = {}) {
  const entry = (results.effects[effect.id] ??= {
    name: effect.name,
    category: effect.category,
    zoomId,
    defaults,
    baseline: {},
    knobs: {},
    warnings: [],
  });
  if (defaults && !entry.defaults) entry.defaults = defaults;
  if (zoomId && !entry.zoomId) entry.zoomId = zoomId;
  return entry;
}

export function recordReference(results, probe, metrics) {
  results.reference[probe] = metrics;
  results.updatedAt = new Date().toISOString();
}

// Put one step's metrics into the results (relative to the reference).
// Returns the stored metrics.
export function recordStep(results, effect, step, metrics, info = {}) {
  const entry = effectEntry(results, effect, info);
  const relative = relativeMetrics(step.probe, metrics, results.reference?.[step.probe]);
  if (step.kind === 'baseline') {
    entry.baseline[step.probe] = relative;
  } else {
    const knob = (entry.knobs[step.param] ??= { probe: step.probe, points: [] });
    knob.points = knob.points.filter((p) => p.value !== step.value);
    knob.points.push({ value: step.value, ...relative });
    // Range knobs low to high; list knobs keep the order they were measured in.
    if (knob.points.every((p) => typeof p.value === 'number')) knob.points.sort((a, b) => a.value - b.value);
  }
  results.updatedAt = new Date().toISOString();
  return relative;
}

export function addWarning(results, effectId, text) {
  const entry = results.effects[effectId];
  if (entry && !entry.warnings.includes(text)) entry.warnings.push(text);
}

// An effect counts as done when every step of its plan has a result.
export function isEffectDone(results, planEntry) {
  const entry = results.effects[planEntry.effectId];
  if (!entry) return false;
  return planEntry.steps.every((step) => {
    if (step.kind === 'baseline') return Boolean(entry.baseline[step.probe]);
    return Boolean(entry.knobs[step.param]?.points.some((p) => p.value === step.value));
  });
}

// Read a results file (text or object). Returns the results or throws an Error
// with a reason the page can show.
export function parseResults(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error('The file is not JSON.');
    }
  }
  if (!data || data.format !== CALIBRATION_FORMAT) throw new Error('This is not a calibration file from this app.');
  if (data.version > CALIBRATION_VERSION) throw new Error('The file is from a newer version of the app.');
  if (typeof data.effects !== 'object' || data.effects === null) throw new Error('The file has no effects.');
  return data;
}

// --- Using the results ----------------------------------------------------------

// A measured number for a knob setting, for the Listen preview and other users of
// the file: metric is a key of the stored metrics (gainDb, rt60, echoMs,
// ampRateHz, thdPct, shiftSemitones, ...). Range knobs are interpolated
// linearly between the measured values; list knobs need a measured entry.
// Returns null when the file has no answer.
export function lookupMeasurement(results, effectId, paramName, value, metric) {
  const knob = results?.effects?.[effectId]?.knobs?.[paramName];
  if (!knob) return null;
  const points = knob.points.filter((p) => typeof p[metric] === 'number');
  if (points.length === 0) return null;
  if (typeof value !== 'number') return points.find((p) => p.value === value)?.[metric] ?? null;
  const numeric = points.filter((p) => typeof p.value === 'number');
  if (numeric.length === 0) return null;
  if (value <= numeric[0].value) return numeric[0][metric];
  if (value >= numeric.at(-1).value) return numeric.at(-1)[metric];
  for (let i = 1; i < numeric.length; i++) {
    const a = numeric[i - 1];
    const b = numeric[i];
    if (value <= b.value) {
      const t = (value - a.value) / (b.value - a.value || 1);
      return a[metric] + t * (b[metric] - a[metric]);
    }
  }
  return null;
}

// Main number of a step's metrics, for the page's live chart.
export function headline(probe, metrics) {
  switch (probe) {
    case 'level': return { label: 'Gain (dB)', value: metrics.gainDb ?? metrics.levelDb };
    case 'response': return { label: 'Gain 63 Hz–2 kHz (dB)', value: metrics.gainDb ?? null };
    case 'drive': return { label: 'Distortion (THD %)', value: metrics.thdPct };
    case 'decay': return metrics.echoMs != null
      ? { label: 'First echo (ms)', value: metrics.echoMs }
      : { label: 'Decay time RT60 (s)', value: metrics.rt60 };
    case 'modulation': return metrics.pitchRateHz != null
      ? { label: 'Pitch wobble rate (Hz)', value: metrics.pitchRateHz }
      : { label: 'Level wobble (dB)', value: metrics.ampDepthDb };
    case 'dynamics': return { label: 'Ratio', value: metrics.ratio };
    case 'pitch': return { label: 'Shift (semitones)', value: metrics.shiftSemitones };
    default: return { label: probe, value: null };
  }
}
