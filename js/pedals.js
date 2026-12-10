// Pedal profiles: the library's facts (limits, order, instrument; from
// vendor/msplus-kit/src/pedals.js) plus what only this app needs: where its
// data files are, style templates, calibration and the MIDI map.

import { PEDALS as KIT } from '../vendor/msplus-kit/src/pedals.js';

const DATA = 'vendor/msplus-kit/data/';

// Fields only BassFXGen uses, per pedal.
const APP = {
  b2four: {
    stylesPath: 'data/styles.json',
    // calibrate.html measures this pedal (B2 Four only so far).
    calibration: true,
    // Web MIDI: the effect IDs and raw values (msplus-kit data/b2four/midi.json).
    midiPath: 'vendor/msplus-kit/data/b2four/midi.json',
  },
  g2four: {
    stylesPath: 'data/g2four-styles.json',
    calibration: false,
    midiPath: null, // no G2 effect IDs yet, so sending over MIDI is B2-only
  },
  ms60bplus: {
    // Borrows the B2's style templates and "Sounds like" presets (js/pedal-data.js).
    stylesPath: 'data/styles.json',
    calibration: false,
    midiPath: null,
  },
};

export const PEDALS = Object.fromEntries(Object.entries(KIT).map(([id, pedal]) => [id, {
  ...pedal,
  effectsPath: DATA + pedal.data.effects,
  ...APP[id],
}]));

export const DEFAULT_PEDAL = PEDALS.b2four;

export { pedalLabel } from '../vendor/msplus-kit/src/pedals.js';

export function getPedal(id) {
  const pedal = PEDALS[id];
  if (!pedal) throw new RangeError(`unknown pedal: ${id}`);
  return pedal;
}
