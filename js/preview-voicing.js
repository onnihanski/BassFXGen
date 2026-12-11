// "Listen" drive voicings (#170): for drives whose original Zoom names, the
// clipping circuit of that original, from published circuit analyses
// (ElectroSmash for the Tube Screamer, RAT, Big Muff and Fuzz Face; Darkglass's
// manual for the B3K). These are facts about the ORIGINAL pedals; that Zoom's
// models behave like them is a GUESS. Knob-to-part mappings are GUESSES too.
// Pure (no Web Audio): js/preview-audio.js builds the nodes.
//
// A voiced drive plan adds to the usual drive plan:
//   voice     which original (part of the chain shape: a new voice rebuilds)
//   stages    clipping stages in series: { filters (fixed, before the gain), gain, curve, outScale }
//   unity     clean signal added after the clipping (Tube Screamer: the op-amp's unity term)
//   post      fixed filters after the clipping (and after the clean term)
// and uses the usual toneHz (a low-pass) and bands (knob EQ) after those.

// The voiced curves (shaperCurve) cover -CURVE_RANGE..CURVE_RANGE of the signal
// after the stage gain, so the stage gain is divided by it.
export const CURVE_RANGE = 10;
export const VOICED_CURVES = ['diode', 'diode-hard', 'germanium', 'cmos'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 0..1 -> lo..hi on a log scale.
const logMap = (u, lo, hi) => lo * (hi / lo) ** clamp(u, 0, 1);
const stage = (filters, gain, curve, outScale = 1) => ({ filters, gain: gain / CURVE_RANGE, curve, outScale });

// Each voice: which effects (by name), where its numbers come from, and plan(k)
// with k from knobs() in preview-plan.js. Gains are the circuit's small-signal
// gain; the built-in loops peak at 0.5, taken as about 0.5 V (a GUESS).
const VOICES = [
  {
    id: 'ts808',
    match: /^(BASS )?TS DRIVE$|^TS\+BOOST/,
    source: 'ElectroSmash, Tube Screamer analysis',
    plan(k) {
      const amount = k.unit(['GAIN'], 0.5);
      return {
        // Clipping stage gain 12..118, only above 720 Hz (high-pass in the feedback);
        // diodes in the feedback loop: soft, symmetric, about 0.6 V.
        stages: [stage([{ type: 'highpass', freq: 720, q: 0.5 }], logMap(amount, 12, 118), 'diode', 0.6)],
        unity: 1, // the op-amp's unity term: the clean signal goes through
        // The fixed 723 Hz low-pass, then the tone control: the TS's mid hump.
        post: [{ type: 'lowpass', freq: 723, q: 0.5 }],
        toneHz: 20000,
        bands: [{ type: 'highshelf', freq: 1000, gain: -6 + 18 * k.unit(['TONE'], 0.5), q: 0.6 }],
      };
    },
  },
  {
    id: 'rat',
    match: /SQUEAK/,
    source: 'ElectroSmash, ProCo RAT analysis',
    plan(k) {
      const amount = k.unit(['GAIN'], 0.5);
      const g = logMap(amount, 1, 2305);
      return {
        // LM308 gain 1..2305, but only above the 1.5 kHz feedback corner: lows get up
        // to 18 dB less (as far as the gain goes). Slew limiting about 5 kHz, then hard
        // symmetric diodes to ground.
        stages: [stage(
          [{ type: 'lowshelf', freq: 1539, gain: -Math.min(18, 20 * Math.log10(g)), q: 0.5 }, { type: 'highpass', freq: 60, q: 0.7 }, { type: 'lowpass', freq: 5300, q: 0.5 }],
          g,
          'diode-hard',
          0.6,
        )],
        unity: 0,
        post: [],
        // FILTER: a passive low-pass from 32 kHz (knob down) to 475 Hz (knob up), as on the RAT (GUESS: same direction on Zoom's).
        toneHz: logMap(1 - k.unit(['FILTER', 'FLTR'], 0.5), 475, 20000),
        bands: [],
      };
    },
  },
  {
    id: 'big-muff',
    match: /MUFF/,
    source: 'ElectroSmash, Big Muff Pi analysis',
    plan(k) {
      const sustain = k.unit(['SUSTAIN', 'SUSTN'], 0.5);
      const tone = k.unit(['TONE'], 0.5);
      return {
        // Input booster (about 16.7 dB at full SUSTAIN), then two clipping stages,
        // each band-limited (55 Hz-1.78 kHz, 94 Hz-1.17 kHz), symmetric diodes.
        stages: [
          stage([{ type: 'lowpass', freq: 1200, q: 0.5 }, { type: 'highpass', freq: 55, q: 0.5 }, { type: 'lowpass', freq: 1780, q: 0.5 }],
            logMap(sustain, 1, 6.8) * 14, 'diode', 0.6),
          stage([{ type: 'highpass', freq: 94, q: 0.5 }, { type: 'lowpass', freq: 1170, q: 0.5 }], 18, 'diode', 0.6),
        ],
        unity: 0,
        post: [],
        toneHz: 20000,
        // Tone stack: low-pass and high-pass crossfaded, scooped about 6.5 dB at 1 kHz in the middle.
        bands: [
          { type: 'peaking', freq: 1000, gain: -6.5 * (1 - Math.abs(tone * 2 - 1)), q: 0.6 },
          { type: 'lowshelf', freq: 400, gain: 10 - 20 * tone, q: 0.6 },
          { type: 'highshelf', freq: 1600, gain: -14 + 20 * tone, q: 0.6 },
        ],
      };
    },
  },
  {
    id: 'fuzz-face',
    match: /SMILE|FUZZ FACE/,
    source: 'ElectroSmash, Fuzz Face analysis',
    plan(k) {
      const amount = k.unit(['GAIN', 'FUZZ'], 0.5);
      return {
        // Two germanium transistors, about 19.5 dB; small signals clip lopsided
        // (negative half first), full fuzz squares both halves. Output high-pass ~31 Hz.
        stages: [stage([{ type: 'highpass', freq: 14, q: 0.5 }], logMap(amount, 2, 40), 'germanium', 0.7)],
        unity: 0,
        post: [{ type: 'highpass', freq: 31, q: 0.5 }],
        toneHz: k.has('TONE') ? logMap(k.unit('TONE'), 1200, 12000) : 9000,
        bands: [],
      };
    },
  },
  {
    id: 'b3k',
    match: /^DARK OVERDRIVE$/,
    source: 'Darkglass Microtubes B3K manuals (blend at unity; ATTACK as on the v1)',
    plan(k) {
      const amount = k.unit(['GAIN'], 0.5);
      const attack = String(k.raw('ATTACK', 'FLAT'));
      return {
        // CMOS overdrive: soft, slightly lopsided. Gain range is a GUESS.
        stages: [stage([{ type: 'highpass', freq: 80, q: 0.6 }], logMap(amount, 2, 60), 'cmos', 0.7)],
        unity: 0,
        post: [{ type: 'lowpass', freq: 9000, q: 0.6 }],
        toneHz: 20000,
        // ATTACK cuts or boosts the highs (no figures published: GUESS 6 dB at 2.5 kHz).
        bands: [{ type: 'highshelf', freq: 2500, gain: attack === 'BOOST' ? 6 : attack === 'CUT' ? -6 : 0, q: 0.6 }],
      };
    },
  },
];

// The voice for a drive effect by its name, or null (then the generic drive plan stays).
export function voiceFor(name) {
  return VOICES.find((v) => v.match.test(name)) ?? null;
}

// The voiced parts of a drive plan, or null.
export function voicedDrive(name, k) {
  const voice = voiceFor(name);
  return voice ? { voice: voice.id, ...voice.plan(k) } : null;
}

// Clipper curves for the voiced stages, over -CURVE_RANGE..CURVE_RANGE (see shaperCurve).
export function voicedCurveValue(type, u) {
  switch (type) {
    // Diodes in an op-amp's feedback, or a transistor stage: soft, symmetric.
    case 'diode': return Math.tanh(u);
    // Diodes to ground after the op-amp: a harder knee.
    case 'diode-hard': return u / (1 + Math.abs(u) ** 2.5) ** (1 / 2.5);
    // Germanium transistors: the negative half clips earlier and softer.
    case 'germanium': return u >= 0 ? Math.tanh(0.7 * u) : 0.8 * Math.tanh(1.5 * u);
    // CMOS inverter: soft, slightly lopsided.
    case 'cmos': return (Math.tanh(u + 0.15) - Math.tanh(0.15)) / (1 + Math.tanh(0.15));
    default: return Math.tanh(u);
  }
}
