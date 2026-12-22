// "Listen" (#94): turns a recipe into a plan of simple audio building blocks
// that js/preview-audio.js builds with Web Audio. Pure: no Web Audio here, so
// the mapping can be tested with node --test.
//
// This is a rough sketch of each effect, not Zoom's sound. Zoom doesn't
// document how its effects work, so every number below (frequencies, times,
// how a knob maps to gain) is a GUESS chosen to sound about right.

import { gainComputer } from './preview-dsp.js';
import { voicedDrive, VOICED_CURVES, voicedCurveValue, CURVE_RANGE } from './preview-voicing.js';
import { circuitFor } from './preview-tonestack.js';
import { ampEqFor } from './preview-amp-eq.js';
import { cabinetFor } from './preview-cabinet.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// u in 0..1 -> lo..hi on a log scale (for frequencies, times and rates).
const logMap = (u, lo, hi) => lo * (hi / lo) ** clamp(u, 0, 1);

// The pedal's VOL knob as a gain (see knobs().level). Exported for tests.
export function volTaper(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v <= 80 ? v / 80 : 1 + (v - 80) / 40;
}

// "1.5 kHz" -> 1500, "800 Hz" -> 800, "OFF" -> null.
export function hzOf(text) {
  const m = /^\s*([\d.]+)\s*(k?)Hz\s*$/i.exec(String(text));
  if (!m) return null;
  return Number(m[1]) * (m[2] ? 1000 : 1);
}

// A list value that is a number ("-12", "3") -> that number, else null.
function numberOf(text) {
  const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(String(text));
  return m ? Number(m[1]) : null;
}

// Knob reader for one effect and its values.
export function knobs(effect, values) {
  const byName = new Map(effect.params.map((p) => [p.name.toUpperCase(), p]));
  const find = (names) => {
    for (const name of names) {
      const p = byName.get(name);
      if (p && values[p.name] !== undefined) return p;
    }
    return null;
  };
  // Numeric range of a param: range knobs directly, number lists by their numbers.
  const span = (p) => {
    if (p.type === 'range') return [p.min, p.max];
    const nums = p.values.map(numberOf).filter((n) => n !== null);
    return nums.length ? [Math.min(...nums), Math.max(...nums)] : [0, p.values.length - 1];
  };
  const num = (p) => {
    const v = values[p.name];
    if (p.type === 'range') return Number(v);
    const n = numberOf(v);
    if (n !== null) return n;
    // A word in a number list ("OFF") counts as the bottom of the range.
    if (p.values.some((x) => numberOf(x) !== null)) return span(p)[0];
    return Math.max(0, p.values.indexOf(v));
  };
  return {
    has: (...names) => find(names) !== null,
    // The raw value (a number or the list word), or fallback.
    raw(names, fallback = null) {
      const p = find([].concat(names));
      return p ? values[p.name] : fallback;
    },
    // The knob's lowest and highest number.
    span(names) {
      const p = find([].concat(names));
      return p ? span(p) : [0, 1];
    },
    // 0..1 from the bottom to the top of the knob.
    unit(names, fallback = 0.5) {
      const p = find([].concat(names));
      if (!p) return fallback;
      const [lo, hi] = span(p);
      return hi === lo ? 0 : clamp((num(p) - lo) / (hi - lo), 0, 1);
    },
    // -1..1 around the knob's middle (or around 0 when the knob goes below 0).
    tilt(names, fallback = 0) {
      const p = find([].concat(names));
      if (!p) return fallback;
      const [lo, hi] = span(p);
      const v = num(p);
      if (lo < 0 && hi > 0) return clamp(v / Math.max(-lo, hi), -1, 1);
      return hi === lo ? 0 : clamp(((v - lo) / (hi - lo)) * 2 - 1, -1, 1);
    },
    // -1..1 for knobs that go below 0, else 0..1 (resonance-style knobs).
    signed(names, fallback = 0) {
      const p = find([].concat(names));
      if (!p) return fallback;
      return span(p)[0] < 0 ? this.tilt(names) : this.unit(names);
    },
    // The number on the knob (Hz for frequency lists), or fallback.
    value(names, fallback = null) {
      const p = find([].concat(names));
      if (!p) return fallback;
      if (p.type === 'list') {
        const hz = hzOf(values[p.name]);
        if (hz !== null) return hz;
        const n = numberOf(values[p.name]);
        return n === null ? fallback : n;
      }
      return Number(values[p.name]);
    },
    // Output level as a gain. VOL: the stock taper decoded on the MS Plus platform
    // (thammer/stomphacks docs/zd2-abi.md, checked on an MS-70CDR+, assumed for
    // the Four series): v/80 up to 80 (unity), then 1 + (v - 80)/40 (100 = 1.5x).
    // Other level knobs: 80% of the knob's top is about unity (a GUESS).
    level(names = ['VOL', 'OUTPUT', 'LEVEL']) {
      const p = find([].concat(names));
      if (!p || p.type !== 'range') return 1;
      const v = Number(values[p.name]);
      if (p.name === 'VOL') return volTaper(v);
      return clamp(v / (p.max * 0.8), 0, 1.6);
    },
  };
}

// Wet and dry levels from the knobs an effect has (MIX, BALANCE, BLEND, DRY...).
// keepDry: delays and reverbs add their echoes on top of the full dry sound.
function mixOf(k, { keepDry = false, defaultWet = 1, defaultDry = 0 } = {}) {
  let wet = defaultWet;
  let dry = defaultDry;
  if (k.has('MIX', 'WET', 'DLYMX', 'EFX')) {
    wet = k.unit(['MIX', 'WET', 'DLYMX', 'EFX']);
    dry = keepDry ? 1 : 1 - wet / 2;
  } else if (k.has('BALANCE', 'BLEND', 'BAL')) {
    wet = k.unit(['BALANCE', 'BLEND', 'BAL']);
    dry = 1 - wet;
  }
  if (k.has('DRY', 'DRYMX')) dry = k.unit(['DRY', 'DRYMX']);
  return { wet, dry };
}

// LFO rate knob -> Hz.
const rateOf = (k, lo = 0.1, hi = 8) => logMap(k.unit(['RATE', 'SPEED', 'RATE A'], 0.3), lo, hi);
// TONE knob -> low-pass cutoff.
const toneHz = (k, names = ['TONE'], lo = 700, hi = 12000) => logMap(k.unit(names, 0.6), lo, hi);
// Gain knob -> how hard the signal hits the clipper.
const gainOf = (k, names) => k.unit(names, 0.3);

// --- What kind of block each effect becomes (by its PDF category and name) ---

const PASS = (reason) => ({ kind: 'pass', reason });
const NOT_SIMULATED = 'not simulated';

const GAIN_NAMES = ['GAIN', 'DRIVE', 'DIST', 'FUZZ', 'SUSTAIN', 'SUSTN', 'GAIN1', 'INPUT1', 'INPUT', 'BOOST'];

// Sample-by-sample blocks (js/preview-dsp.js in an AudioWorklet). If the
// browser has no AudioWorklet they pass the sound through instead.
export const WORKLET_KINDS = ['octave', 'vibe', 'gate', 'swell', 'synth'];
// The pitch follower listens below this frequency: low enough that a bass
// string's second harmonic doesn't fool it. A GUESS tuned on the built-in loops.
const trackHz = (guitar) => (guitar ? 500 : 100);

function dynamicsPlan(effect, k) {
  const n = effect.name;
  if (/MUTE/.test(n)) return PASS(NOT_SIMULATED);
  if (/NOISE|GATE/.test(n)) {
    // Higher THRSHLD closes on louder sounds; DECAY is how slowly it closes. GUESSES.
    return {
      kind: 'gate',
      thresholdDb: -80 + 50 * k.unit(['THRSHLD', 'THRSH'], 0.4),
      releaseMs: logMap(k.unit('DECAY', 0.4), 10, 600),
      // DEPTH: how far it turns quiet parts down.
      wet: k.unit('DEPTH', 1),
      dry: 1 - k.unit('DEPTH', 1),
      out: 1,
    };
  }
  if (/SLOW ATTACK/.test(n)) {
    return {
      kind: 'swell',
      // TIME 1..50: about 10 ms per step (GUESS); CURVE bends the fade-in.
      attackMs: 10 * k.value('TIME', 20),
      curve: 1 + 0.3 * k.value('CURVE', 3),
      wet: 1,
      dry: 0,
      out: k.level(),
    };
  }
  // How hard it squeezes: COMP, SENSE, DRIVE... or a threshold in dB.
  let threshold;
  const thr = k.raw(['THRSHLD', 'THRSH']);
  if (typeof thr === 'number' && thr <= 0) threshold = thr;
  else threshold = -4 - 30 * k.unit(['COMP', 'SENSE', 'DRIVE', 'INPUT', 'LOCOMP', 'HICOMP', 'THRSHLD', 'THRSH'], 0.5);
  const r = k.raw('RATIO');
  const ratio = typeof r === 'number' ? r : (/^(\d+):1$/.exec(String(r))?.[1] ?? 2 + 8 * k.unit(['COMP', 'SENSE'], 0.5));
  const attack = k.raw(['ATTACK', 'ATTCK']);
  const bands = [];
  if (k.has('TONE')) bands.push({ type: 'highshelf', freq: 3000, gain: 6 * k.tilt('TONE'), q: 0.7 });
  if (k.has('LO')) bands.push({ type: 'lowshelf', freq: 150, gain: 6 * k.tilt('LO'), q: 0.7 });
  if (k.has('HI')) bands.push({ type: 'highshelf', freq: 3000, gain: 6 * k.tilt('HI'), q: 0.7 });
  const plan = {
    kind: 'comp',
    style: 'peak',
    threshold: clamp(threshold, -60, 0),
    ratio: clamp(Number(ratio), 1, 20),
    knee: k.raw('KNEE') === 'HARD' ? 0 : 12,
    attack: attack === 'FAST' ? 0.003 : attack === 'SLOW' ? 0.03 : 0.001 + 0.05 * k.unit(['ATTACK', 'ATTCK'], 0.3),
    release: 0.05 + 0.4 * k.unit(['RELEASE', 'REL'], 0.4),
    bands,
    ...mixOf(k),
    // No make-up gain: VOL sets the level (the browser's own compressor, used
    // only without AudioWorklet, adds some of its own).
    out: k.level(),
  };
  const styled = { ...plan, ...compStyle(n, k, plan) };
  // Make-up for the sample-by-sample compressor (the browser's own adds its own):
  // half the squeeze a typical played note (-10 dBFS) gets, like a pedal whose
  // level is set by ear. A GUESS; the level match at the defaults (#168) does the rest.
  const lowest = Math.min(styled.threshold, styled.lowThreshold ?? 0, styled.highThreshold ?? 0);
  styled.makeupDb = clamp(-gainComputer(-10, lowest, styled.ratio, styled.knee) / 2, 0, 18);
  return styled;
}

// How each compressor's original behaves, for the sample-by-sample compressor
// (js/preview-dsp.js, #174). Facts: dbx 160A cut sheet (RMS, level-dependent
// attack, 125 dB/s release), UREI 1176LN (20-800 us attack, 50 ms-1.1 s release).
// Everything else here, and every knob mapping, is a GUESS.
function compStyle(name, k, plan) {
  if (/^DYNAMIC COMP/.test(name)) {
    // MXR Dyna Comp: an averaging OTA compressor; SENSE sets how hard it squeezes.
    return { release: 0.25, knee: 6 };
  }
  if (/OPTICAL/.test(name)) {
    // Optical cell: gentle ratio, soft knee, release that slows with longer compression.
    return { style: 'opto', ratio: 4, knee: 10, attack: 0.01, release: 0.08 };
  }
  if (/^160 COMP/.test(name)) return { style: 'rms', knee: k.raw('KNEE') === 'HARD' ? 0 : 10, attack: 0.015, release: 0.08 };
  if (/1176/.test(name)) {
    // Zoom's RELEASE 10..70 read like the 1176's 1..7, where 7 is fastest.
    const release = logMap(1 - k.unit(['RELEASE'], 0.5), 0.05, 1.1);
    return { style: 'fet', knee: 2, attack: 0.0003, release };
  }
  if (/^DUAL COMP/.test(name)) {
    // Two bands split at FREQ; LOCOMP/HICOMP squeeze each band.
    const thr = (v) => -2 - 0.8 * clamp(Number(v), 0, 50);
    return { ratio: 4, knee: 6, attack: 0.01, release: 0.15, splitHz: k.value('FREQ', 600), lowThreshold: thr(k.raw('LOCOMP', 20)), highThreshold: thr(k.raw('HICOMP', 20)) };
  }
  if (/MULTIBAND/.test(name)) {
    // Split at 250 Hz; COMP sets the ratio, LOTHR/HITHR each band's threshold (higher = later).
    const thr = (v) => -50 + 0.5 * clamp(Number(v), 0, 100);
    return { ratio: 1.5 + 8.5 * k.unit('COMP', 0.5), knee: 6, attack: 0.01, release: 0.15, splitHz: 250, lowThreshold: thr(k.raw('LOTHR', 50)), highThreshold: thr(k.raw('HITHR', 50)) };
  }
  if (/GLAM/.test(name)) {
    // SHAPE lifts the lows and highs.
    const shape = clamp(Number(k.raw('SHAPE', 0)), 0, 10);
    return {
      attack: 0.003,
      release: 0.12,
      bands: [...plan.bands, { type: 'lowshelf', freq: 100, gain: 1.2 * shape, q: 0.7 }, { type: 'highshelf', freq: 4000, gain: 1.2 * shape, q: 0.7 }],
    };
  }
  return {};
}

// Knobs named like a frequency ("120Hz", "4.5kHz") are graphic EQ bands in dB.
function graphicBands(effect, values) {
  return effect.params
    .filter((p) => /^[\d.]+\s*k?Hz$/i.test(p.name))
    .map((p) => ({ type: 'peaking', freq: hzOf(p.name), gain: clamp(Number(values[p.name]), -15, 15), q: 1.4 }));
}

function filterPlan(effect, k, values, { guitar }) {
  const n = effect.name;
  const out = k.level();
  const graphic = graphicBands(effect, values);
  if (graphic.length) return { kind: 'eq', bands: graphic, wet: 1, dry: 0, out };
  if (/PARAMETRIC/.test(n)) {
    return { kind: 'eq', bands: [{ type: 'peaking', freq: k.value('FREQ', 500), gain: clamp(k.value('GAIN', 0), -15, 15), q: k.value('Q', 1) }], wet: 1, dry: 0, out };
  }
  if (/^LOW EQ/.test(n) || /^HIGH EQ/.test(n)) {
    const low = /^LOW/.test(n);
    const type = k.raw('TYPE');
    const band = type === 'SHELF'
      ? { type: low ? 'lowshelf' : 'highshelf', freq: k.value('FREQ', low ? 120 : 4000), gain: clamp(k.value('GAIN', 0), -15, 15), q: 0.7 }
      : { type: low ? 'highpass' : 'lowpass', freq: k.value('FREQ', low ? 60 : 8000), gain: 0, q: 0.7 };
    return { kind: 'eq', bands: [band], wet: 1, dry: 0, out };
  }
  if (/SPLITTER/.test(n)) {
    const f = k.value('FREQ', 300);
    return { kind: 'eq', bands: [
      { type: 'lowshelf', freq: f, gain: 12 * k.tilt('LO'), q: 0.7 },
      { type: 'highshelf', freq: f, gain: 12 * k.tilt('HI'), q: 0.7 },
    ], wet: 1, dry: 0, out };
  }
  if (/EXCITER/.test(n)) {
    return { kind: 'eq', bands: [
      { type: 'lowshelf', freq: 100, gain: 9 * k.unit('BASS', 0), q: 0.7 },
      { type: 'highshelf', freq: 3500, gain: 9 * k.unit('TREBLE', 0), q: 0.7 },
    ], wet: 1, dry: 0, out };
  }
  if (/SEQUENCE|LFO FILTER|RANDOM FILTER|STEP FILTER/.test(n)) return sweepPlan(n, k, { out, guitar });
  if (/ENVELOPE GENERATOR/.test(n)) {
    // Zoom: "controlled using the foot switch", which glides from FREQ1 to FREQ2. Nobody
    // presses it here, so the filter rests at FREQ1 ("when the foot switch is off").
    const type = filterType(k, 'lowpass');
    const band = { type, freq: logMap(k.unit('FREQ1'), 60, 8000), gain: 0, q: filterQ(k.unit('RESO', 0.3)) };
    return { kind: 'eq', bands: /4$/.test(String(k.raw('TYPE', ''))) ? [band, { ...band, q: 0.7 }] : [band], ...mixOf(k), out };
  }
  // Envelope filters and auto-wahs: the filter moves as you play harder
  // (js/preview-dsp.js SweepFilter, #188). SENSE below zero is read as "sweeps down",
  // as other Zoom filters say with MODE; Zoom's list doesn't explain it (GUESS).
  const senseValue = Number(k.raw('SENSE', 0));
  const signedSense = k.has('SENSE') && k.span('SENSE')[0] < 0;
  const sense = signedSense ? clamp(Math.abs(senseValue) / k.span('SENSE')[1], 0, 1) : k.unit(['SENSE', 'THRSHLD'], 0.6);
  const down = /DOWN/.test(String(k.raw('MODE', ''))) || (signedSense && senseValue < 0);
  const reso = k.unit(['RESO', 'PEAK'], 0.5);
  const mxr = /^ENVELOPE FILTER/.test(n);
  const cry = /CRY/.test(n);
  // Q-Tron "in LP mode" (Zoom); the MXR is two low-pass-like stages; wahs are band-passes.
  const type = /Z TRON|ENVELOPE FILTER|AUTO FILTER|RESONANCE/.test(n) ? 'lowpass' : 'bandpass';
  const base = (guitar ? 220 : 110) * (cry ? 2 ** (1.5 * k.unit('RANGE', 0.4)) : 1);
  const octaves = cry ? 2.5 : 4;
  // Attack: the MXR's knob opens the filter faster when turned up (Analog Man's manual for
  // its remake of the same circuit). AUTO FILTER has "a sharp envelope" (Zoom).
  const attackMs = mxr ? logMap(1 - k.unit('ATTACK', 0.5), 2, 80) : /AUTO FILTER/.test(n) ? 2 : 8;
  const q = filterQ(reso);
  return {
    kind: 'envfilter',
    source: 'env',
    type,
    poles: 2,
    base,
    octaves,
    down,
    // SENSE as a gain on the playing level: at the top even soft notes open it fully.
    // The MXR leaves the factory at THRSHLD 8 of 100, so its low end must already work.
    sense: sense > 0 || !signedSense ? logMap(sense, mxr ? 2.5 : 0.6, mxr ? 14 : 10) : 0,
    attackMs,
    releaseMs: /AUTO FILTER/.test(n) ? 90 : 160,
    q,
    // A talking modulator has two peaks, like the first two formants of a voice.
    formant: cry ? 2.6 : 0,
    ...mixOf(k),
    // A narrow band-pass lets little through: lift it back up.
    out: type === 'bandpass' ? out * (2 + 2.5 * reso) : out,
  };
}

// Resonance knob 0..1 to a filter Q (GUESS).
const filterQ = (reso) => 0.8 * 10 ** reso;
const filterType = (k, fallback) => {
  const t = String(k.raw('TYPE', ''));
  return /^HPF/.test(t) ? 'highpass' : /^BPF/.test(t) ? 'bandpass' : /^LPF/.test(t) ? 'lowpass' : fallback;
};

// SEQUENCE FILTER's eight patterns: Zoom numbers them but doesn't show them, so these
// are made up (GUESS). 0 = closed, 1 = open; STEP uses the first 2 to 8 values.
const STEP_PATTERNS = [
  [0, 1, 0, 1, 0, 1, 0, 1],
  [0, 0.33, 0.67, 1, 0, 0.33, 0.67, 1],
  [1, 0.67, 0.33, 0, 1, 0.67, 0.33, 0],
  [0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5],
  [0, 0.14, 0.29, 0.43, 0.57, 0.71, 0.86, 1],
  [1, 0, 0.6, 0, 0.8, 0, 0.4, 0],
  [0.2, 0.9, 0.4, 0, 0.7, 0.3, 1, 0.5],
  [1, 1, 0, 0.5, 1, 0, 0.5, 0],
];

// Filters that move by themselves: steps, a wave, or at random (#188).
function sweepPlan(n, k, { out, guitar }) {
  const steps = /SEQUENCE/.test(n)
    ? STEP_PATTERNS[clamp(k.value(['PATTERN', 'PTTRN'], 1), 1, 8) - 1].slice(0, clamp(k.value('STEP', 8), 2, 8))
    : null;
  const wave = steps ? 'steps' : /LFO/.test(n) ? String(k.raw('WAVE', 'SINE')).toLowerCase() : 'random';
  const depth = k.unit('DEPTH', 1);
  const octaves = 4 * depth;
  const reso = k.unit('RESO', 0.5);
  const type = filterType(k, /LFO|STEP/.test(n) ? 'lowpass' : 'bandpass');
  return {
    kind: 'envfilter',
    source: 'lfo',
    type,
    poles: 2,
    base: (guitar ? 220 : 130) * 2 ** ((4 - octaves) / 2),
    octaves,
    down: false,
    wave,
    steps,
    // Turns of the wave, or steps, per second.
    rate: /LFO/.test(n) ? logMap(k.unit('RATE', 0.4), 0.1, 10) : logMap(k.unit(['SPEED', 'RATE'], 0.4), 1, 16),
    // How smoothly one step slides into the next; STEP FILTER's SHAPE sets it.
    glideMs: 3 + 60 * (1 - k.unit('SHAPE', 1)),
    q: filterQ(reso),
    formant: 0,
    ...mixOf(k),
    out: type === 'bandpass' ? out * (2 + 2.5 * reso) : out,
  };
}

function driveCurveOf(name) {
  if (/OCTAVE FUZZ|UP OCTAVE/.test(name)) return 'octave';
  if (/FUZZ|MUFF|SMILE|BOMB/.test(name)) return 'fuzz';
  if (/METAL|DISTORTION|RAZOR|VIOLET|PLUS|WORLD|THROTTLE|SQUEAK|WAVE SHAPER|VOODOO/.test(name)) return 'hard';
  return 'soft';
}

function drivePlan(effect, k) {
  const n = effect.name;
  if (/ACOUSTIC SIMULATOR/.test(n)) return PASS(NOT_SIMULATED);
  const boostOnly = /BOOSTER$/.test(n) && !/UP OCTAVE/.test(n);
  let amount = gainOf(k, GAIN_NAMES);
  if (k.has('GAIN') && k.has('BOOST') && typeof k.raw('BOOST') === 'number') amount = clamp(amount + 0.4 * k.unit('BOOST'), 0, 1);
  const bands = [];
  if (k.has('BASS')) bands.push({ type: 'lowshelf', freq: 120, gain: 12 * k.tilt('BASS'), q: 0.7 });
  if (k.has('TREBLE')) bands.push({ type: 'highshelf', freq: 2500, gain: 12 * k.tilt('TREBLE'), q: 0.7 });
  if (k.has('MID')) bands.push({ type: 'peaking', freq: 700, gain: 10 * k.tilt('MID'), q: 0.9 });
  // Drives whose original is known get its circuit (js/preview-voicing.js, #170).
  const voiced = boostOnly ? null : voicedDrive(n, k);
  if (voiced) {
    const { stages } = voiced;
    return {
      kind: 'drive',
      ...voiced,
      curve: stages[0].curve,
      preGain: stages.reduce((g, s) => g * s.gain * CURVE_RANGE, 1),
      // The voice's tone, then any BASS/TREBLE/MID knobs the effect also has (TS+BOOST).
      bands: [...voiced.bands, ...bands],
      ...mixOf(k),
      out: k.level(),
    };
  }
  return {
    kind: 'drive',
    curve: boostOnly ? 'soft' : driveCurveOf(n),
    // How many times louder the signal hits the clipper (1 = barely clips).
    preGain: boostOnly ? 1 + 3 * amount : 1 + 60 * amount ** 1.4,
    toneHz: k.has('TONE', 'FILTER') ? toneHz(k, ['TONE', 'FILTER']) : 9000,
    bands,
    ...mixOf(k),
    out: k.level(),
  };
}

function ampPlan(effect, k, { guitar }) {
  const midHz = k.value(['MID-FREQ', 'MID-F'], guitar ? 800 : 600);
  // Valve amps with the classic passive tone circuit: their BASS, MIDDLE and TREBLE
  // go through it (js/preview-tonestack.js); other amps get three EQ bands.
  const circuit = /AMP/.test(effect.category) && k.has('BASS') && k.has('TREBLE') ? circuitFor(effect.name) : null;
  const toneStack = circuit && {
    circuit,
    bass: k.unit('BASS'),
    middle: k.unit(['MID', 'MIDDLE'], 0.5),
    treble: k.unit('TREBLE'),
  };
  // Amps whose original's manual gives its EQ (js/preview-amp-eq.js) use that instead.
  const documented = toneStack ? null : ampEqFor(effect.name, k);
  const bands = toneStack ? [] : documented ? documented.bands : [
    { type: 'lowshelf', freq: k.value(['BASS-F', 'LO-FREQ'], guitar ? 120 : 90), gain: 12 * k.tilt(['BASS', 'LO', 'BOTTOM'], 0), q: 0.7 },
    { type: 'peaking', freq: midHz, gain: 12 * k.tilt(['MID', 'MIDDLE', 'MID CUT'], 0), q: 0.8 },
    { type: 'highshelf', freq: k.value(['TRBL-F', 'HI-FREQ'], guitar ? 2500 : 2200), gain: 12 * k.tilt(['TREBLE', 'HI', 'TOP'], 0), q: 0.7 },
  ];
  if (!documented) {
    if (k.has('LO-MID')) bands.push({ type: 'peaking', freq: 300, gain: 12 * k.tilt('LO-MID'), q: 0.9 });
    if (k.has('HI-MID')) bands.push({ type: 'peaking', freq: 1400, gain: 12 * k.tilt('HI-MID'), q: 0.9 });
    if (k.has('PRESENC', 'PRESENCE')) bands.push({ type: 'highshelf', freq: 5000, gain: 9 * k.tilt(['PRESENC', 'PRESENCE']), q: 0.7 });
    const on = (name) => ['ON', 'HI', 'BOTH', 'BRIGHT', 'BRILL'].includes(String(k.raw(name, 'OFF')));
    if (on('BRIGHT') || on('BRGHT') || on('HIBOOST')) bands.push({ type: 'highshelf', freq: 3500, gain: 5, q: 0.7 });
    if (on('DEEP') || ['LOW', 'BOTH'].includes(String(k.raw('ULTRA', '')))) bands.push({ type: 'lowshelf', freq: 70, gain: 5, q: 0.7 });
  }
  const amount = gainOf(k, ['GAIN', 'DRIVE', 'DIST', 'INPUT', 'GAIN1', 'INPUT1']);
  const amp = /AMP/.test(effect.category);
  const { wet, dry } = k.has('BLEND') ? { wet: k.unit('BLEND'), dry: 1 - k.unit('BLEND') } : { wet: 1, dry: 0 };
  return {
    kind: 'amp',
    bands,
    toneStack,
    eqSource: documented ? documented.source : null,
    curve: 'soft',
    preGain: 1 + (guitar ? 50 : 14) * amount ** 1.5,
    // The speaker cabinet (js/preview-cabinet.js); preamps are heard without one.
    cab: cabinetFor(effect, guitar),
    cabLowpass: amp ? (guitar ? 5000 : 4500) : 12000,
    cabHighpass: guitar ? 80 : 30,
    wet,
    dry,
    out: k.level(),
  };
}

function modulationPlan(effect, k, { guitar }) {
  const n = effect.name;
  const depth = k.unit(['DEPTH', 'DEPTH A'], 0.5);
  if (/OCTAVER|PITCH|HARMONY|DOUBLER/.test(n)) return pitchPlan(effect, k, { guitar });
  if (/DETUNE/.test(n)) {
    const cents = k.value('CENT', 10);
    return {
      kind: 'pitch',
      voices: [{ semitones: cents / 100, level: 1 }],
      preDelayMs: k.value('PRE DLY', 10),
      toneHz: k.has('TONE') ? toneHz(k, ['TONE'], 700, 14000) : 14000,
      ...mixOf(k),
      out: 1,
    };
  }
  if (/TREMOLO|SLICER|AUTO PAN/.test(n)) {
    const w = String(k.raw('WAVE', ''));
    return {
      kind: /AUTO PAN/.test(n) ? 'pan' : 'tremolo',
      rate: rateOf(k, 0.5, 14),
      depth: /SLICER/.test(n) ? 1 : depth,
      wave: /SQ/.test(w) || /SLICER/.test(n) ? 'square' : /SAW/.test(w) ? 'sawtooth' : /SINE/.test(w) ? 'sine' : 'triangle',
      wet: 1,
      dry: 0,
      out: k.level(),
    };
  }
  if (/RING MOD/.test(n)) {
    return { kind: 'ring', freq: logMap(k.unit('FREQ', 0.4), 30, 2000), ...mixOf(k, { defaultWet: 1 }), out: k.level() };
  }
  const vibeMode = /VIBE/.test(n) ? String(k.raw('MODE', 'CHORS')) : '';
  // THE VIBE: the Uni-Vibe's four lamp-lit all-pass stages (js/preview-dsp.js Vibe, #184).
  if (/^THE VIBE$/.test(n)) {
    return {
      kind: 'vibe',
      speedHz: 7.6 * k.unit('SPEED', 0.3),
      depth: k.unit('DEPTH', 0.6),
      chorus: vibeMode !== 'VIBRT',
      wet: 1,
      dry: 0,
      out: k.level(),
    };
  }
  if (/PHASER/.test(n) || (/VIBE/.test(n) && vibeMode !== 'VIBRT')) {
    const color = String(k.raw('COLOR', '4 STG'));
    return {
      kind: 'phaser',
      stages: /VIBE/.test(n) ? 4 : /8/.test(color) ? 8 : 4,
      base: 300,
      octaves: 1 + 3 * depth,
      rate: rateOf(k),
      q: 0.5 + 4 * k.unit('RESO', 0.3),
      wet: 0.6,
      dry: /INV/.test(color) ? -0.6 : 0.6,
      out: k.level(),
    };
  }
  const flanger = /FLANGER/.test(n);
  const vibrato = /VIBRATO/.test(n) || vibeMode === 'VIBRT';
  const mix = vibrato ? { wet: 1, dry: 0 } : mixOf(k, { defaultWet: 0.5, defaultDry: 1 });
  return {
    kind: 'chorus',
    // Base delay and how far the LFO swings it, in ms.
    delayMs: k.has('PRE DLY') ? 1 + 0.2 * k.value('PRE DLY', 10) : flanger ? 3.5 : vibrato ? 5 : 12,
    depthMs: flanger ? 0.3 + 2.7 * depth : vibrato ? 0.3 + 3 * depth : 0.5 + 6 * depth,
    rate: rateOf(k, 0.1, flanger ? 5 : 8),
    feedback: flanger ? 0.85 * k.signed('RESO', 0.4) : 0,
    lowCut: k.value('LOCUT', 0) || 0,
    // Bucket-brigade units (Small Clone, CH-1, vintage flanger) can't pass the
    // top end through their delay chip: the wet sound stops near 7 kHz (GUESS, #184).
    toneHz: Math.min(k.has('TONE') ? toneHz(k, ['TONE'], 1500, 14000) : 14000, /CLONE|CHORUS ONE|VINTAGE FLANGER/.test(n) ? 7000 : 14000),
    // A flanger without a MIX knob mixes half and half.
    ...(flanger && !k.has('MIX') ? { wet: 0.7, dry: 0.7 } : mix),
    out: k.level(),
  };
}

// HARMONY PITCH SHIFTER's SCALE is an interval (Zoom's Effects List, table 1): "3" is
// a third up in the major scale, "-m" a third down in the minor scale. KEY is "the tonic (root) of the
// scale used" (Zoom), so the shifter picks the exact third, sixth, ... for each played
// note (js/preview-dsp.js scaleShift, #188). The fixed size below is for playing without
// AudioWorklet and until the first note is recognised.
const INTERVALS = { m: 3, 3: 4, 4: 5, 5: 7, 6: 9 };
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const scaleSteps = (scale) => {
  const [, down, name] = /^(-?)(\w)$/.exec(String(scale)) ?? [];
  return (down ? -1 : 1) * ((name === 'm' ? 3 : Number(name ?? 1)) - 1);
};
const scaleSemis = (scale) => {
  const [, down, name] = /^(-?)(\w)$/.exec(String(scale)) ?? [];
  return (down ? -1 : 1) * (INTERVALS[name] ?? 0);
};

function pitchPlan(effect, k, { guitar }) {
  const n = effect.name;
  if (/PEDAL/.test(n)) return PASS('needs the expression pedal');
  // Octavers follow the note, like an analog octave pedal (one note at a time).
  if (k.has('OCT1') || k.has('OCT2') || k.has('OCT')) {
    return {
      kind: 'octave',
      sub1: k.unit(['OCT1', 'OCT'], 0),
      sub2: k.unit('OCT2', 0),
      // js/preview-dsp.js OctaveDivider (#182): the analog one switches the input's polarity.
      style: /ANALOG/.test(n) ? 'analog' : 'clean',
      minHz: /ANALOG/.test(n) && !guitar ? 42 : 0,
      mod: k.unit('MOD', 0),
      loDb: k.has('LO') ? 2.4 * (k.value('LO', 5) - 5) : 0,
      hiDb: k.has('HI') ? 2.4 * (k.value('HI', 5) - 5) : 0,
      toneHz: k.has('TONE') ? logMap(k.unit('TONE'), 150, 1500) : /ANALOG/.test(n) ? 700 : 500,
      trackHz: trackHz(guitar),
      wet: 1,
      // With LO/HI the shelves shape the played note too, so the dry mix happens inside.
      dry: k.has('LO', 'HI') ? 0 : k.unit('DRY', 1),
      innerDry: k.has('LO', 'HI') ? k.unit('DRY', 1) : 0,
      out: k.level(),
    };
  }
  const voices = [];
  let mix;
  let harmony = null;
  if (k.has('SCALE')) {
    const scale = k.raw('SCALE', '3');
    voices.push({ semitones: scaleSemis(scale), level: 1 });
    harmony = { root: Math.max(0, KEYS.indexOf(String(k.raw('KEY', 'C')))), minor: /m/.test(String(scale)), steps: scaleSteps(scale) };
    mix = mixOf(k, { defaultWet: 0.5, defaultDry: 1 });
  } else if (k.has('SHIFT', 'PITCH')) {
    voices.push({ semitones: k.value(['SHIFT', 'PITCH'], 0) + k.value('FINE', 0) / 100, level: 1 });
    mix = mixOf(k, { defaultWet: 0.5, defaultDry: 1 });
  } else if (/DOUBLER/.test(n)) {
    voices.push({ semitones: 0.08, level: 0.8 }, { semitones: -0.08, level: 0.8 });
    mix = mixOf(k, { defaultWet: 0.5, defaultDry: 1 });
  } else if (/OCTAVER/.test(n)) {
    voices.push({ semitones: -12, level: 0.8 });
    mix = mixOf(k, { defaultWet: 0.8, defaultDry: 1 });
  } else {
    return PASS(NOT_SIMULATED);
  }
  return {
    kind: 'pitch',
    voices,
    preDelayMs: 0,
    // Which shifter plays it (#186). 'mono': cycle by cycle, for the effects that follow
    // one note at a time (Zoom: the mono one is "designed specifically for playing
    // single notes"). 'poly': the Signalsmith Stretch library, which handles chords.
    // 'delay': a doubler's few cents are fine as a plain moving delay.
    shifter: /DOUBLER/.test(n) ? 'delay' : /MONO|HARMONY/.test(n) ? 'mono' : 'poly',
    harmony,
    toneHz: k.has('TONE') ? toneHz(k, ['TONE'], 700, 14000) : 14000,
    ...mix,
    out: k.level(),
  };
}

// Synths: a saw or square wave that follows the played note through a
// filter that opens as you dig in.
function synthPlan(effect, k, { guitar }) {
  return {
    kind: 'synth',
    wave: String(k.raw(['WAVE'], '')).startsWith('SQ') || /TALK/.test(effect.name) ? 'square' : 'saw',
    octave: 0,
    baseHz: logMap(k.unit(['FREQ', 'TONE'], 0.3), 80, 1200),
    rangeHz: 200 + 3000 * k.unit(['SENSE', 'RANGE'], 0.5),
    reso: 0.2 + 0.75 * k.unit('RESO', 0.4),
    trackHz: trackHz(guitar),
    ...mixOf(k, { defaultWet: 1 }),
    out: k.level(),
  };
}

function delayPlan(effect, k) {
  const n = effect.name;
  const timeMs = clamp(k.value(['TIME', 'TIMEA'], 350), 1, 4000);
  const repeat = k.has('REP A') ? k.unit('REP A') : k.unit(['REPEAT', 'FB', 'FEEDBACK'], 0.3);
  const damp = k.has('HI-DMP', 'Hi-DMP') ? logMap(1 - k.unit(['HI-DMP', 'Hi-DMP']), 1500, 14000) : null;
  return {
    kind: 'delay',
    timeMs,
    feedback: clamp(0.92 * repeat, 0, 0.92),
    // Analog and tape echoes get darker with every repeat.
    dampHz: damp ?? (/ANALOG|TAPE|SOFT|SLAP/.test(n) ? 2800 : k.has('TONE') ? toneHz(k, ['TONE'], 1500, 14000) : 12000),
    modRate: /TAPE|MODULATION/.test(n) ? (k.has('RATE') ? rateOf(k, 0.2, 5) : 0.6) : 0,
    modMs: /TAPE/.test(n) ? 0.6 : /MODULATION/.test(n) ? 2 * k.unit('DEPTH', 0.5) + 0.5 : 0,
    ...mixOf(k, { keepDry: true, defaultWet: 0.35, defaultDry: 1 }),
    out: k.level(),
  };
}

function reverbPlan(effect, k) {
  const n = effect.name;
  const size = k.unit(['DECAY', 'SIZE'], 0.4);
  // Rooms are shorter than halls and plates; the knob still has the last word.
  const [lo, hi] = /ROOM|EARLY|GATE|AMBIENCE/.test(n) ? [0.25, 3] : /HOLD|SPACE|PARTICLE|CHURCH/.test(n) ? [1, 12] : [0.6, 8];
  const preRaw = k.value('PRE DLY', 10);
  return {
    kind: 'reverb',
    decay: logMap(size, lo, hi),
    preDelayMs: clamp(preRaw, 0, 1000),
    toneHz: k.has('TONE') ? toneHz(k, ['TONE'], 1500, 14000) : /BRGHT|BRIGHT|PLATE/.test(n) ? 12000 : /SPRING/.test(n) ? 5000 : 8000,
    gated: /GATE/.test(n),
    style: /PLATE/.test(n) ? 'plate' : /SPRING/.test(n) ? 'spring' : /ROOM|EARLY|AMBIENCE/.test(n) ? 'room' : /HALL|CHURCH/.test(n) ? 'hall' : 'other',
    ...mixOf(k, { keepDry: true, defaultWet: 0.3, defaultDry: 1 }),
    out: 1,
  };
}

function sfxPlan(effect, k, opts) {
  const n = effect.name;
  if (/PHASER\+DISTORTION/.test(n)) return { ...drivePlan({ ...effect, name: 'DISTORTION' }, k), out: k.level() };
  if (/AUTO PAN/.test(n)) return modulationPlan(effect, k, opts);
  return PASS(NOT_SIMULATED);
}

function pedalPlan(effect, k) {
  // Heard as if the pedal stood in the middle.
  if (/WAH|RESONANCE/.test(effect.name)) {
    return {
      kind: 'eq',
      bands: [{ type: 'peaking', freq: 800, gain: 12, q: 2 + 6 * k.unit('RESO', 0.5) }],
      ...mixOf(k),
      out: k.level(),
    };
  }
  return PASS('needs the expression pedal');
}

// One effect with its knob values -> a plan for the audio engine.
// opts.guitar: the G2 Four (guitar loops, brighter amps).
export function planFor(effect, values, opts = {}) {
  const k = knobs(effect, values ?? {});
  switch (effect.category) {
    case 'DYNAMICS': return dynamicsPlan(effect, k);
    case 'FILTER': return filterPlan(effect, k, values, opts);
    case 'DRIVE': return drivePlan(effect, k);
    case 'PREAMP':
    case 'BASS AMP':
    case 'AMP': return ampPlan(effect, k, opts);
    case 'MODULATION': return modulationPlan(effect, k, opts);
    case 'PITCH SHIFT': return pitchPlan(effect, k, opts);
    case 'DELAY': return delayPlan(effect, k);
    case 'REVERB': return reverbPlan(effect, k);
    case 'SFX': return sfxPlan(effect, k, opts);
    case 'PEDAL': return pedalPlan(effect, k);
    case 'SYNTH': return synthPlan(effect, k, opts);
    default: return PASS(NOT_SIMULATED); // anything new
  }
}

// The whole chain: [{ effectId, name, off, plan }], in chain order.
export function planChain(slots, effectsById, opts = {}) {
  return slots.map((slot) => {
    const effect = effectsById.get(slot.effectId);
    const plan = effect ? planFor(effect, slot.values, opts) : PASS('unknown effect');
    return { effectId: slot.effectId, name: slot.name ?? effect?.name ?? slot.effectId, off: Boolean(slot.off), plan };
  });
}

// Same blocks in the same order -> knob turns can update the sound in place
// instead of rebuilding it (no gap, echoes keep ringing).
export function chainShape(planned) {
  return planned.map((p) => `${p.effectId}:${p.plan.kind}:${p.plan.curve ?? ''}:${p.plan.voice ?? ''}:${typeof p.plan.stages === 'number' ? p.plan.stages : ''}:${p.plan.bands?.map((b) => b.type).join(',') ?? ''}:${p.plan.voices?.length ?? ''}:${p.plan.type ?? ''}:${p.plan.wave ?? ''}:${p.plan.toneStack?.circuit ?? ''}:${p.plan.cab ?? ''}`).join('|');
}

// Effects the preview only passes through, for the note under the Listen bar.
// noWorklet: the browser can't run the sample-by-sample blocks, so those pass too.
export function notSimulated(planned, { noWorklet = false } = {}) {
  return planned
    .filter((p) => !p.off && (p.plan.kind === 'pass' || (noWorklet && WORKLET_KINDS.includes(p.plan.kind))))
    .map((p) => ({ name: p.name, reason: p.plan.reason ?? 'not simulated in this browser' }));
}

// --- Shapes and impulses (plain numbers, used by preview-audio.js) ---

// Clipper curve for a WaveShaperNode: n points over input -1..1.
export function shaperCurve(type, n = 2048) {
  const curve = new Float32Array(n);
  // Voiced clippers (js/preview-voicing.js) cover -CURVE_RANGE..CURVE_RANGE.
  if (VOICED_CURVES.includes(type)) {
    for (let i = 0; i < n; i++) curve[i] = voicedCurveValue(type, ((i / (n - 1)) * 2 - 1) * CURVE_RANGE);
    return curve;
  }
  const t = (x, a) => Math.tanh(a * x) / Math.tanh(a);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    let y;
    switch (type) {
      case 'hard': y = t(x, 6); break;
      // Lopsided: the top clips harder than the bottom (even harmonics, fuzzier).
      case 'fuzz': y = x > 0 ? t(x, 10) : 0.8 * t(x, 3); break;
      // Folds the bottom half up: an octave up, like the classic analog octave fuzz.
      case 'octave': y = 0.6 * t(Math.abs(x), 3) + 0.4 * t(x, 4) - 0.3; break;
      case 'abs': y = Math.abs(x); break;
      // A smooth hump for crossfading the pitch shifter's two taps (the two always add up to 1).
      case 'window': y = Math.sin(((x + 1) / 2) * Math.PI) ** 2; break;
      default: y = t(x, 2); // soft
    }
    curve[i] = y;
  }
  return curve;
}

// Stereo reverb impulse: decaying noise that gets darker over time. Uses a
// small seeded generator so the same settings give the same impulse.
// style (#184): 'plate' builds up at once and stays bright longer (a metal sheet
// has no walls to reflect off); 'room' and 'hall' start with a few early
// reflections before the dense tail; 'spring' is darker and repeats a faint
// drip as the wave runs up and down the spring (a plain echo, not the patented
// dispersive-delay method). Reflection times and spring delay are GUESSES.
export function reverbImpulse(sampleRate, { decay, toneHz = 8000, gated = false, seed = 7, style = 'hall' }) {
  const seconds = gated ? Math.min(0.35, decay) : Math.min(decay * 1.2, 10);
  const length = Math.max(1, Math.round(seconds * sampleRate));
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1;
  };
  const channels = [new Float32Array(length), new Float32Array(length)];
  const plate = style === 'plate';
  // How far the tail darkens: plates keep their top end longest.
  const darken = plate ? 0.35 : 0.66;
  // The dense tail fades in over this time (rooms and halls), after the early reflections.
  const buildUp = plate || gated ? 0 : style === 'room' ? 0.012 : style === 'hall' ? 0.03 : 0.005;
  channels.forEach((ch, c) => {
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const time = i / sampleRate;
      // Cutoff falls from toneHz over the tail.
      const cutoff = toneHz * (1 - darken * Math.min(1, time / decay));
      const a = Math.exp((-2 * Math.PI * cutoff) / sampleRate);
      lp = (1 - a) * rand() + a * lp;
      const env = gated ? 1 - 0.3 * (time / seconds) : Math.exp((-6.9 * time) / decay); // -60 dB at `decay`
      const fade = buildUp ? Math.min(1, time / buildUp) : 1;
      ch[i] = lp * env * fade;
    }
    if (style === 'room' || style === 'hall') {
      // A few early reflections, different on each side.
      const span = style === 'room' ? 0.025 : 0.07;
      for (let n = 1; n <= 6; n++) {
        const t = span * (n / 6) ** 1.3 * (1 + 0.08 * (c ? 1 : -1) * (n % 2 ? 1 : -1));
        const i = Math.round(t * sampleRate);
        if (i < length) ch[i] += (n % 2 ? 0.5 : -0.45) * 0.85 ** n;
      }
    }
    if (style === 'spring') {
      // The drip: each pass along the spring returns a quieter, darker copy.
      const d = Math.round(0.033 * sampleRate);
      for (let i = d; i < length; i++) ch[i] += 0.35 * ch[i - d];
    }
  });
  return channels;
}
