// Tone profile -> recipe. Pure functions, no DOM, so they can be tested with node --test.
//
// A tone profile describes a sound in pedal-neutral words. "Match from audio"
// (js/audio-analysis.js) makes one from a clip, and "Describe your tone" makes
// one from text; both then build the recipe here, so the two features choose
// effects and knob values the same way.
//
// Profile fields (all optional; a missing field means "no opinion"):
//   bass, mid, treble   -1..1   EQ tilt: -1 = cut hard, 0 = flat, 1 = boost hard
//   drive               0..1    0 = clean, 1 = heavy (gain knobs still stop at the gain cap)
//   driveType           'overdrive' | 'distortion' | 'fuzz'
//   compression         0..1
//   modulation          { type: 'chorus'|'flanger'|'phaser'|'tremolo'|'vibe', rate 0..1, depth 0..1 }
//   delay               { timeMs, repeat 0..1, mix 0..1 }
//   reverb              { decay 0..1, mix 0..1 }
//   octave              'down' | 'up'
//   synth               true
//   envelopeFilter      true
// All mappings below are musical guesses, not from Zoom's documents.

import { createRng } from './random.js';
import { categoryFits, categoryRank, sortByOrder } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';
import { GAIN_CAP, cappedParam } from './generator.js';
import { snapToGrid, linkValues } from './param-grid.js';

// Below these the profile doesn't ask for the effect at all.
export const DRIVE_MIN = 0.2;
export const COMPRESSION_MIN = 0.3;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const clampTilt = (x) => Math.min(1, Math.max(-1, Number.isFinite(x) ? x : 0));

// Effect ids (or parts of them) that do each job. The first matching list wins;
// any effect of the category is the fallback.
const PICKS = {
  compressor: [/compressor|limiter/],
  overdrive: [/over-?drive|ts-drive|ts-boost|blueberry|ep-drive|rc-drive|gold-drive|sweet-drive|zen-o|red-crunch-drive$|dynamic-drive|bg-grid/],
  distortion: [/distortion|metal|dark-overdrive|razor|throttle|violet/],
  fuzz: [/fuzz/],
  chorus: [/chorus/],
  flanger: [/flanger/],
  phaser: [/phaser/],
  tremolo: [/tremolo/],
  vibe: [/vibe|vibrato/],
  delay: [/^(delay|analog-delay|tape-echo|soft-echo|slap-back-delay)$/],
  'reverb-short': [/room|spring|ambience|chamber|plate/],
  'reverb-long': [/hall|plate|church/],
  'octave-down': [/octaver|octave/],
  'octave-up': [/up-octave|pitch-?shift/],
  synth: [/synth/],
  envelope: [/envelope-filter|auto-wah|z-tron|auto-filter|resonance-filter/],
  amp: [/.*/],
};

// Effects that only work with an expression pedal, add-ons that aren't installed,
// and odd ones that would surprise someone asking for a plain job are left out.
const SKIP = /reverse|hold-|loop-roll|bomber|pedal-|slicer|ring-mod|particle|space-hole|gate-reverb|sequence|random-filter|harmony|mute-switch|bend-chorus|duo-phaser|kick-flanger|dual-delay|phaser-distortion|pitch-delay|filter-delay|phase-delay|slow-attack-delay|squeak/;

// The roles a profile asks for, most important first. When the chain is full,
// the later ones are dropped.
export function rolesFor(profile) {
  const roles = ['amp'];
  const drive = clamp01(profile.drive ?? 0);
  if (drive >= DRIVE_MIN) roles.push(profile.driveType && PICKS[profile.driveType] ? profile.driveType : drive > 0.7 ? 'distortion' : 'overdrive');
  if (clamp01(profile.compression ?? 0) >= COMPRESSION_MIN) roles.push('compressor');
  if (profile.synth) roles.push('synth');
  if (profile.octave === 'down' || profile.octave === 'up') roles.push(`octave-${profile.octave}`);
  if (profile.envelopeFilter) roles.push('envelope');
  if (profile.modulation && PICKS[profile.modulation.type]) roles.push(profile.modulation.type);
  if (profile.delay) roles.push('delay');
  if (profile.reverb) roles.push(clamp01(profile.reverb.decay ?? 0.4) > 0.55 ? 'reverb-long' : 'reverb-short');
  return roles;
}

// The categories an effect for this role may come from, on this pedal.
function categoriesFor(role, pedal) {
  const amp = pedal.categoryOrder.includes('BASS AMP') ? 'BASS AMP' : 'AMP';
  switch (role) {
    case 'amp': return [amp];
    case 'compressor': return ['DYNAMICS'];
    case 'overdrive': case 'distortion': case 'fuzz': return ['DRIVE'];
    case 'chorus': case 'flanger': case 'phaser': case 'tremolo': case 'vibe': return ['MODULATION'];
    case 'delay': return ['DELAY'];
    case 'reverb-short': case 'reverb-long': return ['REVERB'];
    // The G2 Four keeps its octaver and pitch shifters in MODULATION.
    case 'octave-down': case 'octave-up': return ['PITCH SHIFT', 'MODULATION'];
    case 'synth': return ['SYNTH'];
    case 'envelope': return ['FILTER'];
    default: return [];
  }
}

function candidates(role, effects, pedal, options, usedIds) {
  const cats = categoriesFor(role, pedal).filter((c) => categoryRank(c, pedal) !== -1);
  const installed = new Set(options.installedAddons ?? []);
  const pool = effects.filter((e) => cats.includes(e.category) && !usedIds.has(e.id) &&
    (!e.addon || installed.has(e.id)) && !SKIP.test(e.id));
  for (const pattern of PICKS[role] ?? []) {
    const hits = pool.filter((e) => pattern.test(e.id));
    if (hits.length) return hits;
  }
  // Octave and synth are only worth adding if the pedal really has one.
  return ['octave-down', 'octave-up', 'synth', 'envelope'].includes(role) ? [] : pool;
}

// Builds a recipe from a profile. Follows the pedal's rules: the chain size,
// one amp, the default order, and the gain cap on gain-type knobs.
// options: { pedal, installedAddons, gainCap } as in generator.js.
// The seed picks between effects that do the same job (e.g. which chorus), so
// the same profile can give a few versions. Returns { pedal, seed, slots, roles }.
export function recipeFromProfile(effects, profile, seed, options = {}) {
  const pedal = options.pedal ?? DEFAULT_PEDAL;
  const cap = options.gainCap === undefined ? GAIN_CAP : options.gainCap;
  const rng = createRng(seed);
  const chosen = [];
  const usedIds = new Set();
  const roles = [];
  for (const role of rolesFor(profile)) {
    const list = candidates(role, effects, pedal, options, usedIds)
      .filter((e) => categoryFits(e.category, chosen.map((c) => c.effect.category), pedal));
    if (!list.length) continue;
    const effect = rng.pick(list);
    usedIds.add(effect.id);
    chosen.push({ effect, role, category: effect.category });
    roles.push(role);
  }
  const slots = sortByOrder(chosen, pedal).map(({ effect, role }) => ({
    effectId: effect.id,
    name: effect.name,
    category: effect.category,
    values: profileValues(effect, role, profile, cap),
    locked: false,
  }));
  return { pedal: pedal.id, seed, slots, roles };
}

// --- Knob values ---

const BASS_KNOBS = /^(BASS|BASS1|LO|BOTTOM|SUB|DEEP|FAT|BODY)$/;
const MID_KNOBS = /^(MID|LO-MID|HI-MID|FOCUS)$/;
const TREBLE_KNOBS = /^(TREBLE|TRBL1|HI|PRESENC|TOP|BRIGHT|BRGHT|TONE|HIBOOST|EDGE|ENHANCE)$/;
const GAIN_KNOBS = /^(GAIN|GAIN1|GAIN2|DRIVE|FUZZ|SUSTAIN|SUSTN|BOOST|DIST|INPUT1|INPUT2)$/;

// Where between min and max a range knob goes (0..1), or a list value.
// Returns null for "no opinion" (middle of the range, or the first list value).
function target(effect, role, name, profile) {
  const cat = effect.category;
  const drive = clamp01(profile.drive ?? 0);
  const comp = clamp01(profile.compression ?? 0);
  const mod = profile.modulation ?? {};
  const delay = profile.delay ?? {};
  const reverb = profile.reverb ?? {};
  const tilt = (x) => 0.5 + 0.35 * clampTilt(x);

  if (cat === 'DYNAMICS') {
    if (/^(SENSE|COMP|SUSTN|DRIVE|RATIO|INPUT|LOCOMP|HICOMP)$/.test(name)) return 0.3 + 0.6 * comp;
    if (/^(THRSHLD|THRSH|LOTHR|HITHR)$/.test(name)) return 0.7 - 0.5 * comp;
    if (name === 'ATTACK' || name === 'ATTCK') return { list: comp > 0.6 ? 'FAST' : 'SLOW', range: 0.5 };
    if (name === 'LO') return tilt(profile.bass);
    if (name === 'HI') return tilt(profile.treble);
  }
  if (role === 'delay') {
    if (/^(REPEAT|REP A|REP B)$/.test(name)) return 0.15 + 0.6 * clamp01(delay.repeat ?? 0.3);
    if (/^(MIX|DLYMX|BALANCE|BAL)$/.test(name)) return 0.1 + 0.5 * clamp01(delay.mix ?? 0.3);
  }
  if (cat === 'REVERB') {
    if (/^(DECAY|SIZE)$/.test(name)) return 0.15 + 0.7 * clamp01(reverb.decay ?? 0.4);
    if (/^(MIX|BAL)$/.test(name)) return 0.08 + 0.45 * clamp01(reverb.mix ?? 0.3);
    if (name === 'PRE DLY') return 0.1;
    if (name === 'TAIL') return { list: 'ON' };
  }
  if (cat === 'MODULATION' && !role.startsWith('octave')) {
    if (/^(DEPTH|DEPTH A)$/.test(name)) return 0.25 + 0.65 * clamp01(mod.depth ?? 0.5);
    if (/^(RATE|SPEED|RATE A)$/.test(name)) return 0.05 + 0.8 * clamp01(mod.rate ?? 0.3);
    if (name === 'MIX') return 0.25 + 0.4 * clamp01(mod.depth ?? 0.5);
    if (name === 'MODE' && role === 'vibe') return { list: 'CHORS' };
    if (name === 'TONE' || name === 'RESO') return 0.5;
  }
  if (role.startsWith('octave')) {
    if (/^(OCT|OCT1|UPOCT)$/.test(name)) return 0.7;
    if (name === 'OCT2') return 0.2;
    if (name === 'DRY' || name === 'DRYMX') return 0.7;
    if (name === 'SHIFT') return { number: role === 'octave-down' ? -12 : 12 };
    if (/^(BALANCE|BAL|WET|MIX)$/.test(name)) return 0.5;
  }
  if (cat === 'SYNTH' || role === 'envelope') {
    if (/^(BALANCE|DRY)$/.test(name)) return name === 'DRY' ? 0.3 : 0.6;
    if (/^(SENSE|THRSHLD)$/.test(name)) return 0.6;
    if (name === 'MODE') return { list: 'UP' };
  }
  const isAmp = cat === 'AMP' || cat === 'BASS AMP' || cat === 'PREAMP';
  // Some guitar amps have a built-in tremolo (DEPTH, SPEED): keep it as low as it goes.
  if (isAmp && (name === 'DEPTH' || name === 'SPEED')) return 0;
  if (isAmp && name === 'MODE') return tilt(profile.treble);
  if (GAIN_KNOBS.test(name)) {
    // Drive pedals follow the drive amount; amps stay cleaner, with a little gain for grit.
    const amount = cat === 'DRIVE' ? 0.25 + 0.75 * drive : 0.1 + 0.5 * drive;
    return { gain: amount };
  }
  if (name === 'BLEND') return cat === 'DRIVE' ? 0.4 + 0.5 * drive : 1;
  if (/^(BALANCE|BAL)$/.test(name) && cat === 'DRIVE') return 0.5 + 0.4 * drive;
  if (/^(VOL|OUTPUT)$/.test(name)) return 0.7;
  if (BASS_KNOBS.test(name)) return tilt(profile.bass);
  if (MID_KNOBS.test(name)) return tilt(profile.mid);
  if (TREBLE_KNOBS.test(name)) return tilt(profile.treble);
  if (name === 'MID CUT' || name === 'MDCUT' || name === 'CUT') return 0.5 - 0.35 * clampTilt(profile.mid);
  if (name === 'STYLE') return { list: 'FINGER' };
  return null;
}

// A list value for a 0..1 position: ON/OFF style lists switch on above the middle.
function listAt(param, t) {
  const values = param.values;
  if (values.includes('OFF') && values.includes('ON') && values.length === 2) return t > 0.6 ? 'ON' : 'OFF';
  return values[Math.min(values.length - 1, Math.max(0, Math.round(t * (values.length - 1))))];
}

// No opinion: switches stay off, other lists take a middle value.
function defaultListValue(param) {
  if (param.values.includes('OFF')) return 'OFF';
  return param.values[Math.floor((param.values.length - 1) / 2)];
}

export function profileValues(effect, role, profile, cap = GAIN_CAP) {
  const delayMs = profile.delay?.timeMs;
  const values = {};
  for (const fullParam of effect.params) {
    // Compressor knobs like SUSTN set how hard it squeezes, not distortion: no cap there.
    const gainLike = GAIN_KNOBS.test(fullParam.name) && effect.category !== 'DYNAMICS';
    const param = gainLike ? cappedParam({ ...fullParam, name: gainName(fullParam.name) }, cap) : cappedParam(fullParam, cap);
    const goal = target(effect, role, fullParam.name, profile);
    let value;
    if (param.type === 'list') {
      if (goal && typeof goal === 'object' && 'list' in goal && param.values.includes(goal.list)) value = goal.list;
      else if (typeof goal === 'number') value = listAt(param, goal);
      else if (goal && typeof goal === 'object' && 'gain' in goal) value = listAt(param, goal.gain);
      else value = defaultListValue(param);
      if (goal && typeof goal === 'object' && 'number' in goal) {
        const want = String(goal.number);
        value = param.values.find((v) => v === want || v === `+${want}`) ?? value;
      }
    } else {
      let number;
      if (/^(TIME|TIMEA|TIMEB)$/.test(fullParam.name) && role === 'delay' && Number.isFinite(delayMs)) {
        number = delayMs;
      } else if (goal && typeof goal === 'object' && 'number' in goal) {
        number = goal.number;
      } else {
        const t = typeof goal === 'number' ? goal
          : goal && typeof goal === 'object' && 'gain' in goal ? goal.gain
          : goal && typeof goal === 'object' && 'range' in goal ? goal.range : 0.5;
        number = param.min + clamp01(t) * (param.max - param.min);
      }
      number = Math.min(param.max, Math.max(param.min, number));
      value = snapToGrid(param, number, values);
    }
    values[fullParam.name] = value;
  }
  return linkValues(effect, values);
}

// Gain-type names the generator's cap knows, so G2 knobs like SUSTN and GAIN1 are capped too.
function gainName(name) {
  if (name === 'SUSTN') return 'SUSTAIN';
  if (/^(GAIN1|GAIN2|INPUT1|INPUT2)$/.test(name)) return 'GAIN';
  return name;
}
