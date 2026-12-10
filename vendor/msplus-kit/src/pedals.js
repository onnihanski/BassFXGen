// Pedal profiles: the limits and default chain order of each supported Zoom
// pedal, and where its data files are. Pure data, no DOM.
//
// Sources are named next to each number. GUESS marks what no Zoom document says.

export const PEDALS = {
  b2four: {
    id: 'b2four',
    name: 'B2 Four',
    // What the pedal is for: a bass or a guitar pedal.
    instrument: 'bass',
    // Pedals of one family share effect models and MIDI protocol (MS Plus = B2/G2 Four too).
    family: 'msplus',
    // Has PEDAL-category effects (they need the ZOOM FP02M expression pedal, manual p. 56).
    pedalEffects: true,
    // The name in the pedal's MIDI identity reply; null when not known.
    midiName: 'B2 FOUR',
    // Operation Manual: up to 5 effects per patch.
    maxEffects: 5,
    // Effects outside the PEDAL category. On the B2 the pedal effect is one of the 5.
    maxOtherEffects: 5,
    // Operation Manual p. 35: one effect per patch from the amp and pedal categories.
    maxPerCategory: { 'BASS AMP': 1, PEDAL: 1 },
    // Default signal order for generated chains. On the pedal itself effects can be
    // reordered freely (manual p. 39). Pitch and synth come early because they track
    // notes best on a clean signal; wah-type PEDAL and SFX come before DRIVE.
    categoryOrder: [
      'DYNAMICS', 'PITCH SHIFT', 'SYNTH', 'FILTER', 'PEDAL', 'SFX',
      'DRIVE', 'PREAMP', 'BASS AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
    // Data files, relative to the package's data/ folder.
    data: { effects: 'b2four/effects.json', rhythms: 'b2four/rhythms.json' },
  },
  g2four: {
    id: 'g2four',
    name: 'G2 Four',
    instrument: 'guitar',
    family: 'msplus',
    pedalEffects: true,
    midiName: 'G2/G2X FOUR',
    // G2 FOUR Operation Manual p. 22 and 35: 6 effects plus 1 pedal effect.
    maxEffects: 7,
    maxOtherEffects: 6,
    // Manual p. 34: one effect each from the amp and pedal categories
    // (also rhythm and looper, which are not effects here).
    maxPerCategory: { AMP: 1, PEDAL: 1 },
    // GUESS: the manual only says effects come before the amp and cabinet.
    categoryOrder: [
      'DYNAMICS', 'FILTER', 'PEDAL', 'SFX', 'DRIVE', 'AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
    data: { effects: 'g2four/effects.json', rhythms: 'g2four/rhythms.json' },
  },
  ms60bplus: {
    id: 'ms60bplus',
    name: 'MS-60B+',
    instrument: 'bass',
    family: 'msplus',
    // No expression pedal input, so no PEDAL effects.
    pedalEffects: false,
    // Same effect models and ids as the B2 FOUR, so tools can borrow B2 material
    // (presets, templates) minus the effects it lacks (borrow.js fitValues).
    borrowsFrom: 'b2four',
    midiName: null,
    // Operation Manual (2024): "Up to 6 effects can be combined freely"; only one
    // effect from the BASS AMP category.
    maxEffects: 6,
    maxOtherEffects: 6,
    maxPerCategory: { 'BASS AMP': 1 },
    // GUESS: the manual sets no order; the B2 order without PEDAL.
    categoryOrder: [
      'DYNAMICS', 'PITCH SHIFT', 'SYNTH', 'FILTER', 'SFX',
      'DRIVE', 'PREAMP', 'BASS AMP', 'MODULATION', 'DELAY', 'REVERB',
    ],
    data: { effects: 'ms60bplus/effects.json' },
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
