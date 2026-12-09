// Data a pedal borrows from another pedal of its family (pure, no DOM).
// The MS-60B+ runs the same effect models as the B2 FOUR under the same ids
// (data/ms60bplus-effects.json), so it uses the B2's style templates and
// "Sounds like" presets, minus what it doesn't have.

import { snapToGrid, linkValues } from './param-grid.js';

// Style templates (styles.json format) with only the choices whose effect the
// pedal has. A slot left without choices is dropped. A no-op when every effect is there.
// effectsById: Map of the pedal's effects.
export function stylesForEffects(styles, effectsById) {
  if (!styles) return styles;
  const fitSlots = (slots) => slots
    .map((slot) => ({ ...slot, choices: slot.choices.filter((c) => effectsById.has(c.effect)) }))
    .filter((slot) => slot.choices.length);
  const fitModifier = (m) => (m.add ? { ...m, add: fitSlots(m.add) } : m);
  return {
    ...styles,
    genres: styles.genres.map((g) => ({ ...g, slots: fitSlots(g.slots) })),
    playingStyles: styles.playingStyles.map(fitModifier),
    tones: styles.tones.map(fitModifier),
  };
}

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

// "Sounds like" presets for a pedal that has none of its own, from the pedal it
// borrows from: presets that use only effects this pedal has, with their values
// fitted to this pedal's knobs.
export function borrowPresets(presets, effectsById) {
  return presets
    .filter((p) => p.slots.every((s) => effectsById.has(s.effect)))
    .map((p) => ({
      ...p,
      slots: p.slots.map((s) => ({ ...s, values: fitValues(effectsById.get(s.effect), s.values) })),
    }));
}
