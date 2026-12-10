// Data a pedal borrows from another pedal of its family. Pure, no DOM.
// The MS-60B+ runs the same effect models as the B2 FOUR under the same ids,
// so a tool can reuse B2 material (presets, templates) on it. Effects the pedal
// lacks must be dropped by the caller; fitValues fits the knobs of those it has.

import { snapToGrid, linkValues } from './grid.js';

// Knob values for this pedal's version of an effect: values it has are kept,
// knobs the other pedal set but this one lacks are dropped, and knobs only this
// pedal has (e.g. the MS-60B+ amps' CABINET) get the middle of their range or
// their first list value. GUESS: the middle is a neutral start, not a tested setting.
export function fitValues(effect, values) {
  const fitted = {};
  for (const param of effect.params) {
    const value = values?.[param.name];
    if (param.type === 'list') {
      fitted[param.name] = param.values.includes(value) ? value : param.values[0];
    } else {
      const number = typeof value === 'number' && Number.isFinite(value) ? value : (param.min + param.max) / 2;
      fitted[param.name] = snapToGrid(param, Math.min(param.max, Math.max(param.min, number)));
    }
  }
  return linkValues(effect, fitted);
}
