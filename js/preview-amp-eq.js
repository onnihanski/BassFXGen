// "Listen" amp tone controls (#178): for amps whose original Zoom names, the
// original's EQ frequencies and boost/cut ranges from its manufacturer's manual.
// Facts about the ORIGINALS (sources below); that Zoom's models use the same
// curves, and how Zoom's knob scale maps onto them (end to end, centre = flat),
// are GUESSES. Pure (no Web Audio).
//
// Each entry gives every band on every setting (a band at 0 dB when off), so a
// knob turn changes gains in place instead of rebuilding the sound.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const logMap = (u, lo, hi) => lo * (hi / lo) ** clamp(u, 0, 1);
// Knob -1..1 (k.tilt) -> dB, with different boost and cut ranges.
const swing = (t, boost, cut = boost) => (t >= 0 ? t * boost : t * cut);
const band = (type, freq, gain, q = 0.7) => ({ type, freq, gain, q });

const AMPS = [
  {
    match: /^1073 PREAMP$/,
    source: 'AMS Neve 1073 manual: low shelf ±16 dB (35/60/110/220 Hz), mid bell ±18 dB (360 Hz-7.2 kHz), high shelf ±16 dB. Bell width is a GUESS',
    bands(k) {
      return [
        band('lowshelf', k.value('BASS-F', 55), swing(k.tilt('BASS'), 16)),
        band('peaking', k.value('MID-F', 700), swing(k.tilt('MID'), 18), 1),
        band('highshelf', k.value('TRBL-F', 10000), swing(k.tilt('TREBLE'), 16)),
      ];
    },
  },
  {
    match: /^AMPG SVT$/,
    source: 'Ampeg SVT-CL manual: BASS ±12 dB at 40 Hz, MID +10/-20 dB, TREBLE +15/-20 dB at 4 kHz, ULTRA LO +2 dB at 40 Hz and -10 dB at 500 Hz, ULTRA HI +9 dB at 8 kHz',
    bands(k) {
      const ultra = String(k.raw('ULTRA', 'OFF'));
      const lo = ultra === 'LOW' || ultra === 'BOTH';
      const hi = ultra === 'HI' || ultra === 'BOTH';
      return [
        band('lowshelf', 40, swing(k.tilt('BASS'), 12)),
        band('peaking', k.value('MID-FREQ', 450), swing(k.tilt('MID'), 10, 20), 0.9),
        band('highshelf', 4000, swing(k.tilt('TREBLE'), 15, 20)),
        // ULTRA LO; CUT (not on the SVT-CL) is read as the same mid cut alone (GUESS).
        band('lowshelf', 40, lo ? 2 : 0),
        band('peaking', 500, lo || ultra === 'CUT' ? -10 : 0, 0.8),
        band('highshelf', 8000, hi ? 9 : 0),
      ];
    },
  },
  {
    match: /^FLIPTOP$/,
    source: 'Ampeg Heritage B-15N manual, 1966 channel: Baxandall BASS ±11 dB at 40 Hz, TREBLE +18/-30 dB at 5 kHz (no mid control: Zoom adds one, 500 Hz is a GUESS)',
    bands(k) {
      const ultra = String(k.raw('ULTRA', 'OFF'));
      return [
        band('lowshelf', 40, swing(k.tilt('BASS'), 11), 0.6),
        band('peaking', 500, swing(k.tilt('MID'), 10), 0.8),
        band('highshelf', 5000, swing(k.tilt('TREBLE'), 18, 30), 0.6),
        // ULTRA and BRIGHT: as on the SVT (GUESS).
        band('peaking', 500, ultra === 'LOW' || ultra === 'BOTH' ? -10 : 0, 0.8),
        band('highshelf', 8000, ultra === 'HI' || ultra === 'BOTH' ? 9 : 0),
        band('highshelf', 3500, k.raw('BRIGHT') === 'ON' ? 6 : 0),
      ];
    },
  },
  {
    match: /^AG 750$/,
    source: 'Aguilar DB 750 manual: BASS boost up to 12 dB at 40 Hz, MID at 400 Hz, TREBLE boost up to 12 dB at 4 kHz, DEEP +3 dB at 30 Hz, BRIGHT 5-7 kHz (boost-only; MID range and BRIGHT amount are GUESSES)',
    bands(k) {
      return [
        band('lowshelf', 40, 12 * k.unit('BASS')),
        band('peaking', 400, swing(k.tilt('MID'), 10), 0.8),
        band('highshelf', 4000, 12 * k.unit('TREBLE')),
        band('lowshelf', 30, k.raw('DEEP') === 'ON' ? 3 : 0),
        band('highshelf', 6000, k.raw('BRIGHT') === 'ON' ? 6 : 0),
      ];
    },
  },
  {
    match: /^SMR400$/,
    source: 'SWR SM-900 manual (the SM-400\'s bigger sibling; same controls assumed): BASS ±15 dB shelf at about 120 Hz, TREBLE ±15 dB shelf at about 2.5 kHz, mid bands ±15 dB. ENHANCE (Aural Enhancer) shape is a GUESS: lows and highs up, about 200 Hz down',
    bands(k) {
      const enhance = k.unit('ENHANCE', 0);
      return [
        band('lowshelf', 120, swing(k.tilt('BASS'), 15)),
        band('peaking', k.value('MID-FREQ', 400), swing(k.tilt('MID'), 15), 0.9),
        band('highshelf', 2500, swing(k.tilt('TREBLE'), 15)),
        band('peaking', 200, -6 * enhance, 0.8),
        band('lowshelf', 60, 4 * enhance),
        band('highshelf', 3500, 6 * enhance),
      ];
    },
  },
  {
    match: /^EBH360$/,
    source: 'EBS HD360 manual: BASS ±18 dB (12 dB/oct shelf) at 60 Hz, MIDDLE ±12-15 dB, TREBLE ±18 dB at 8 kHz, BRIGHT up to 15 dB at 10 kHz, CHARACTER filter +6 dB at 80 Hz, -2 dB at 900 Hz, +3 dB at 7.5 kHz (Zoom has no mid frequency knob: 500 Hz is a GUESS)',
    bands(k) {
      const chara = k.raw('CHARA') === 'ON';
      return [
        band('lowshelf', 60, swing(k.tilt('BASS'), 18), 0.7),
        band('peaking', 500, swing(k.tilt('MID'), 13), 0.9),
        band('highshelf', 8000, swing(k.tilt('TREBLE'), 18)),
        band('highshelf', 10000, 15 * k.unit('BRIGHT', 0)),
        band('lowshelf', 80, chara ? 6 : 0),
        band('peaking', 900, chara ? -2 : 0, 0.7),
        band('highshelf', 7500, chara ? 3 : 0),
      ];
    },
  },
  {
    match: /^TE400SMX$/,
    source: 'Trace Elliot GP12 manual: Mid Pre-Shape +8 dB at 50 Hz and 4 kHz, -8 dB at 400 Hz. BASS/MID/TREBLE frequencies and SHAPE 2 are GUESSES',
    bands(k) {
      const shape = String(k.raw('SHAPE', 'OFF'));
      const s = shape === '1' ? 1 : shape === '2' ? 0.5 : 0;
      return [
        band('lowshelf', 80, swing(k.tilt('BASS'), 15)),
        band('peaking', 660, swing(k.tilt('MID'), 15), 0.9),
        band('highshelf', 3500, swing(k.tilt('TREBLE'), 15)),
        band('lowshelf', 50, 8 * s),
        band('peaking', 400, -8 * s, 0.8),
        band('highshelf', 4000, 8 * s),
      ];
    },
  },
  {
    match: /^MINI MARK-B$/,
    source: 'Markbass manual: VLE cuts highs (more of them as it turns up); VPF boosts about 35 Hz and 10 kHz and cuts 380 Hz. Cut-off range and amounts are GUESSES',
    bands(k) {
      const vpf = k.unit('SHAPE', 0);
      return [
        band('lowpass', logMap(1 - k.unit('VINTAGE', 0), 2000, 20000), 0, 0), // Web Audio lowpass Q is in dB: 0 = no peak
        band('lowshelf', 35, 8 * vpf),
        band('peaking', 380, -10 * vpf, 0.9),
        band('highshelf', 10000, 8 * vpf),
      ];
    },
  },
];

// The amp's EQ bands from its original, or null (then the generic bands stay).
export function ampEqFor(name, k) {
  const amp = AMPS.find((a) => a.match.test(name));
  return amp ? { bands: amp.bands(k), source: amp.source } : null;
}

// Which amps have a documented EQ (for tests and notes).
export const DOCUMENTED_AMPS = AMPS.map((a) => a.match);
