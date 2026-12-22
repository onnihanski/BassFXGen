// "Listen" with measurements: replaces the preview's guessed numbers with what
// the calibration page (calibrate.html) measured on a real pedal. Pure: plans in,
// plans out, so it can be tested with node --test.
//
// Only numbers that a measurement says directly are replaced:
//   VOL / OUTPUT / LEVEL   how much the knob changes the level (relative to its default)
//   EQ and filter effects  the measured frequency response, as third-octave EQ bands
//   delay                  echo time and how loud each repeat is (feedback)
//   reverb                 decay time (RT60)
//   tremolo, chorus, ...   LFO rate, tremolo depth
//   compressors            ratio, attack and release
//   drives and amps        how hard they clip: the pre-gain that gives the measured distortion
//   pitch shifters         the shift in semitones
// Everything else stays a guess. Effects or knobs the file doesn't cover are untouched.

import { lookupMeasurement } from './calibration.js';
import { harmonicDistortion } from './calibration-dsp.js';
import { planFor, shaperCurve } from './preview-plan.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const THIRD_OCTAVE_Q = 4.32;

// Measured bandsDb of one knob at value: interpolated between the measured values
// of a range knob, exact for a list knob. null when not measured.
function bandsAt(knob, value) {
  const points = knob.points.filter((p) => Array.isArray(p.bandsDb));
  if (points.length === 0) return null;
  if (typeof value !== 'number') return points.find((p) => p.value === value)?.bandsDb ?? null;
  const numeric = points.filter((p) => typeof p.value === 'number');
  if (numeric.length === 0) return null;
  if (value <= numeric[0].value) return numeric[0].bandsDb;
  if (value >= numeric.at(-1).value) return numeric.at(-1).bandsDb;
  const i = numeric.findIndex((p) => p.value >= value);
  const a = numeric[i - 1];
  const b = numeric[i];
  const t = (value - a.value) / (b.value - a.value || 1);
  return a.bandsDb.map((v, n) => (v == null || b.bandsDb[n] == null ? null : v + t * (b.bandsDb[n] - v)));
}

// The response of the effect at these settings, guessed from one-knob-at-a-time
// measurements: the response at the defaults plus each knob's change from its
// default (and the level knobs' change in gain). null without a baseline.
export function estimatedResponse(entry, values) {
  const base = entry.baseline?.response?.bandsDb;
  if (!base) return null;
  const out = [...base];
  for (const [name, knob] of Object.entries(entry.knobs ?? {})) {
    const value = values[name];
    const def = entry.defaults?.[name];
    if (value === undefined || def === undefined || value === def) continue;
    if (knob.probe === 'response') {
      const now = bandsAt(knob, value);
      const then = bandsAt(knob, def);
      if (!now || !then) continue;
      out.forEach((v, i) => { if (v != null && now[i] != null && then[i] != null) out[i] = v + now[i] - then[i]; });
    } else if (knob.probe === 'level') {
      const now = lookupLevel(knob, value);
      const then = lookupLevel(knob, def);
      if (now == null || then == null) continue;
      out.forEach((v, i) => { if (v != null) out[i] = v + now - then; });
    }
  }
  return out;
}

function lookupLevel(knob, value) {
  return lookupMeasurement({ effects: { e: { knobs: { k: knob } } } }, 'e', 'k', value, 'gainDb');
}

// --- Drive: which pre-gain distorts as much as measured ------------------------

const thdCache = new Map();

// THD (%) of a loud 110 Hz note through the preview's clipper at preGain.
// ASSUMPTION: the preview's loud note (peak 0.5) stands for the calibration test level.
export function shaperThd(curveName, preGain) {
  const sr = 8000;
  const curve = shaperCurve(curveName, 1024);
  const n = sr / 2;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const input = clamp(preGain * 0.5 * Math.sin((2 * Math.PI * 110 * i) / sr), -1, 1);
    const pos = ((input + 1) / 2) * (curve.length - 1);
    const j = Math.min(curve.length - 2, Math.floor(pos));
    x[i] = curve[j] + (pos - j) * (curve[j + 1] - curve[j]);
  }
  return harmonicDistortion(x, sr * 0.1, n, 110, sr).thdPct;
}

// The pre-gain (0.05..300) whose distortion is closest to thdPct.
export function preGainForThd(curveName, thdPct) {
  const key = `${curveName}:${Math.round(thdPct * 2) / 2}`;
  if (thdCache.has(key)) return thdCache.get(key);
  let lo = Math.log(0.05);
  let hi = Math.log(300);
  for (let step = 0; step < 18; step++) {
    const mid = (lo + hi) / 2;
    if (shaperThd(curveName, Math.exp(mid)) < thdPct) lo = mid;
    else hi = mid;
  }
  const gain = Math.exp((lo + hi) / 2);
  thdCache.set(key, gain);
  return gain;
}

// --- The plan --------------------------------------------------------------------

const LEVEL_NAMES = ['VOL', 'OUTPUT', 'LEVEL'];
const GAIN_NAMES = ['GAIN', 'DRIVE', 'DIST', 'FUZZ', 'BOOST', 'INPUT'];

// plan: planFor(effect, values, opts). results: a calibration file (calibration.js).
// Returns { plan, used: [what was measured, in words] }; the plan is a new object.
export function calibratePlan(plan, effect, values, results, opts = {}) {
  const entry = results?.effects?.[effect.id];
  if (!entry || plan.kind === 'pass') return { plan, used: [] };
  const next = { ...plan };
  const used = [];
  // The first of names that the effect has and the file measured for this metric.
  const look = (names, metric) => {
    for (const name of names) {
      if (values[name] === undefined || !entry.knobs?.[name]) continue;
      const v = lookupMeasurement(results, effect.id, name, values[name], metric);
      if (v != null) return { name, v };
    }
    return null;
  };

  if (plan.kind === 'eq') {
    const response = estimatedResponse(entry, values);
    if (response) {
      next.bands = response
        .map((gain, i) => (gain == null ? null : { type: 'peaking', freq: results.bandsHz[i], gain: clamp(gain, -24, 24), q: THIRD_OCTAVE_Q }))
        .filter(Boolean);
      next.wet = 1;
      next.dry = 0;
      next.out = 1; // the measured response holds the level too
      used.push('frequency response');
    }
  } else if ('out' in plan) {
    const level = LEVEL_NAMES.find((name) => values[name] !== undefined && entry.knobs?.[name]);
    const def = level && entry.defaults?.[level];
    if (level && def !== undefined) {
      const now = lookupMeasurement(results, effect.id, level, values[level], 'gainDb');
      const then = lookupMeasurement(results, effect.id, level, def, 'gainDb');
      if (now != null && then != null) {
        // The guess at the knob's default, moved by what the pedal measured.
        const atDefault = planFor(effect, { ...values, [level]: def }, opts).out ?? 1;
        next.out = atDefault * 10 ** ((now - then) / 20);
        used.push(level);
      }
    }
  }

  if (plan.kind === 'delay') {
    const time = look(['TIME', 'TIMEA'], 'echoMs');
    if (time) { next.timeMs = clamp(time.v, 1, 4000); used.push('echo time'); }
    const repeat = look(['REPEAT', 'REP A', 'FB'], 'echoRatioDb');
    if (repeat) { next.feedback = clamp(10 ** (repeat.v / 20), 0, 0.95); used.push('repeats'); }
  }
  if (plan.kind === 'reverb') {
    const decay = look(['DECAY', 'SIZE', 'TAIL'], 'rt60');
    if (decay) { next.decay = clamp(decay.v, 0.1, 20); used.push('decay time'); }
  }
  if (['tremolo', 'pan'].includes(plan.kind)) {
    const rate = look(['RATE', 'SPEED'], 'ampRateHz');
    if (rate) { next.rate = rate.v; used.push('rate'); }
    const depth = look(['DEPTH'], 'ampDepthDb');
    if (depth) { next.depth = clamp(1 - 10 ** (-depth.v / 20), 0, 1); used.push('depth'); }
  }
  // A sequence's rate counts steps, not turns, so only an LFO filter's can be measured this way.
  if (['chorus', 'phaser'].includes(plan.kind) || (plan.source === 'lfo' && !['steps', 'random'].includes(plan.wave))) {
    const rate = look(['RATE', 'SPEED'], 'pitchRateHz') ?? look(['RATE', 'SPEED'], 'ampRateHz');
    if (rate) { next.rate = rate.v; used.push('rate'); }
  }
  if (plan.kind === 'vibe') {
    const rate = look(['SPEED', 'RATE'], 'pitchRateHz') ?? look(['SPEED', 'RATE'], 'ampRateHz');
    if (rate) { next.speedHz = rate.v; used.push('rate'); }
  }
  if (plan.kind === 'comp') {
    const ratio = look(['RATIO'], 'ratio');
    if (ratio) { next.ratio = clamp(ratio.v, 1, 20); used.push('ratio'); }
    const attack = look(['ATTACK', 'ATTCK'], 'attackMs');
    if (attack) { next.attack = clamp(attack.v / 1000, 0.001, 1); used.push('attack'); }
    const release = look(['RELEASE', 'REL'], 'releaseMs');
    if (release) { next.release = clamp(release.v / 1000, 0.01, 2); used.push('release'); }
  }
  if ((plan.kind === 'drive' || plan.kind === 'amp') && plan.curve) {
    const thd = look(GAIN_NAMES, 'thdPct');
    if (thd && thd.v > 0.5) {
      // A voiced drive (js/preview-voicing.js) gives up its clipping stages for one
      // stage set by the measurement; its fixed filters stay.
      if (Array.isArray(next.stages)) {
        delete next.stages;
        next.curve = 'soft';
      }
      next.preGain = preGainForThd(next.curve, thd.v);
      // Below 1 the clipper is almost linear, so the sound drops with the pre-gain: lift it back.
      if (next.preGain < 1) next.out = (next.out ?? 1) / next.preGain;
      used.push('distortion');
    }
  }
  if (plan.kind === 'pitch' && plan.voices?.length === 1) {
    const shift = look(['SHIFT', 'PITCH'], 'shiftSemitones');
    if (shift && shift.v !== 0) { next.voices = [{ ...plan.voices[0], semitones: shift.v }]; used.push('shift'); }
  }
  return { plan: used.length ? next : plan, used };
}

// planChain() output with measured numbers where the file has them; each entry
// gets calibrated: [words] (empty when nothing was replaced).
export function calibrateChain(planned, slots, effectsById, results, opts = {}) {
  if (!results) return planned;
  return planned.map((p, i) => {
    const effect = effectsById.get(p.effectId);
    if (!effect) return p;
    const { plan, used } = calibratePlan(p.plan, effect, slots[i]?.values ?? {}, results, opts);
    return { ...p, plan, calibrated: used };
  });
}
