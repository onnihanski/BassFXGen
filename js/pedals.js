// Pedal profiles: the limits and default chain order of each supported pedal.
// Pure data, no DOM. rules.js and generator.js take one of these.

export const PEDALS = {
  b2four: {
    id: 'b2four',
    name: 'B2 Four',
    // What the pedal is for: Listen plays a bass or guitar loop, Match from audio
    // measures for that instrument.
    instrument: 'bass',
    // Pedals of one family share effect models and MIDI protocol (MS Plus = B2/G2 Four too).
    family: 'msplus',
    // Has PEDAL-category effects (expression pedal), so the app offers the expression pedal option.
    pedalEffects: true,
    // calibrate.html measures this pedal (B2 Four only so far).
    calibration: true,
    effectsPath: 'data/effects.json',
    stylesPath: 'data/styles.json',
    // Web MIDI: the name in the pedal's identity reply, and the effect IDs and raw values.
    midiName: 'B2 FOUR',
    midiPath: 'data/zoom-b2four-midi.json',
    // Operation Manual: up to 5 effects per patch.
    maxEffects: 5,
    // Effects outside the PEDAL category. On the B2 the pedal effect is one of the 5.
    maxOtherEffects: 5,
    // Operation Manual p. 35: one effect per patch from the amp and pedal categories.
    maxPerCategory: { 'BASS AMP': 1, PEDAL: 1 },
    // Default signal order (CLAUDE.md). Pitch and synth effects come early because
    // they track notes best on a clean signal; wah-type PEDAL and SFX come before DRIVE.
    categoryOrder: [
      'DYNAMICS', 'PITCH SHIFT', 'SYNTH', 'FILTER', 'PEDAL', 'SFX',
      'DRIVE', 'PREAMP', 'BASS AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
  },
  g2four: {
    id: 'g2four',
    name: 'G2 Four',
    instrument: 'guitar',
    family: 'msplus',
    pedalEffects: true,
    calibration: false,
    effectsPath: 'data/g2four-effects.json',
    stylesPath: 'data/g2four-styles.json',
    midiName: 'G2/G2X FOUR',
    midiPath: null, // no G2 effect IDs yet, so sending over MIDI is B2-only
    // G2 FOUR Operation Manual p. 22 and 35: 6 effects plus 1 pedal effect.
    maxEffects: 7,
    maxOtherEffects: 6,
    // Manual p. 34: one effect each from the amp and pedal categories
    // (also rhythm and looper, which are not effects here).
    maxPerCategory: { AMP: 1, PEDAL: 1 },
    // GUESS: the manual only says effects come before the amp and cabinet.
    // Same idea as the B2 order, with the G2's categories.
    categoryOrder: [
      'DYNAMICS', 'FILTER', 'PEDAL', 'SFX', 'DRIVE', 'AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
  },
  ms60bplus: {
    id: 'ms60bplus',
    name: 'MS-60B+',
    instrument: 'bass',
    family: 'msplus',
    // No expression pedal input, so no PEDAL effects.
    pedalEffects: false,
    calibration: false,
    effectsPath: 'data/ms60bplus-effects.json',
    // Same effect models and ids as the B2 FOUR (data/ms60bplus-effects.json), so it uses
    // the B2's style templates and "Sounds like" presets, minus effects it doesn't have
    // (js/pedal-data.js).
    stylesPath: 'data/styles.json',
    borrowsFrom: 'b2four',
    // Not known yet: the identity reply and effect IDs. Sending over MIDI is B2-only.
    midiName: null,
    midiPath: null,
    // Operation Manual (2024): "Up to 6 effects can be combined freely"; only one effect
    // from the BASS AMP category (and one LINE SELECTOR and BPM module, which are not
    // effects here).
    maxEffects: 6,
    maxOtherEffects: 6,
    maxPerCategory: { 'BASS AMP': 1 },
    // GUESS: the manual sets no order (MOVE EFFECT moves effects freely); the B2 order
    // without PEDAL, as the effects are the same.
    categoryOrder: [
      'DYNAMICS', 'PITCH SHIFT', 'SYNTH', 'FILTER', 'SFX',
      'DRIVE', 'PREAMP', 'BASS AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
  },
};

export const DEFAULT_PEDAL = PEDALS.b2four;

// The name in pedal menus, e.g. "B2 Four (bass)".
export function pedalLabel(pedal) {
  return `${pedal.name} (${pedal.instrument})`;
}

export function getPedal(id) {
  const pedal = PEDALS[id];
  if (!pedal) throw new RangeError(`unknown pedal: ${id}`);
  return pedal;
}
