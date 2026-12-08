// Pedalboard helpers: how an effect is drawn. Pure functions, no DOM, so they can be tested.

// Used if an effect has no entry in looks.json (e.g. a newly added effect).
export const FALLBACK_LOOK = { shape: 'stomp', body: '#4a4f55', ink: '#ffffff', knob: 'black', font: 'condensed' };

// The look of one effect, with its shape's width and knob columns filled in.
export function lookFor(effectId, lookData) {
  const look = lookData.looks[effectId] ?? FALLBACK_LOOK;
  const shape = lookData.shapes[look.shape] ?? lookData.shapes.stomp ?? { width: 176, columns: 2 };
  return { ...look, width: shape.width, columns: shape.columns };
}

// Where a knob points, from 0 (fully left) to 1 (fully right).
// A range param uses its min–max; a list param uses the value's place in the list.
export function knobPosition(param, value) {
  if (param.type === 'range') {
    if (param.max === param.min) return 0;
    return clamp01((value - param.min) / (param.max - param.min));
  }
  const i = param.values.indexOf(value);
  if (i < 0 || param.values.length < 2) return 0;
  return i / (param.values.length - 1);
}

// Knob pointer angle in degrees: -135 (min) to +135 (max), like a real pot.
export function knobAngle(position) {
  return Math.round(-135 + clamp01(position) * 270);
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}

// Text colour for a name plate: white or near-black, whichever reads better.
export function plateInk(plateHex) {
  return contrastRatio('#ffffff', plateHex) >= contrastRatio('#111111', plateHex) ? '#ffffff' : '#111111';
}

// The main colour of a body: the first #rrggbb in its CSS background.
// Used for the enclosure's side walls.
export function baseColour(body) {
  const m = /#[0-9a-f]{6}/i.exec(body);
  return m ? m[0] : '#444444';
}

// WCAG contrast ratio between two #rrggbb colours.
export function contrastRatio(hexA, hexB) {
  const [la, lb] = [luminance(hexA), luminance(hexB)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

// --- Turning a control (issue #38) ---

// Smallest step of a range setting: 1, or 0.1 for one with a decimal.
export function stepSize(param) {
  return 10 ** -(param.decimals ?? 0);
}

function roundTo(value, decimals = 0) {
  return Number(value.toFixed(decimals));
}

// The setting `steps` steps away from value (negative = down), kept in range.
// With wrap, a list goes round from its last value back to its first
// (a click on a switch or selector).
export function stepValue(param, value, steps, { wrap = false } = {}) {
  if (param.type === 'list') {
    const n = param.values.length;
    const i = Math.max(0, param.values.indexOf(value)) + steps;
    const next = wrap ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
    return param.values[next];
  }
  const raw = value + steps * stepSize(param);
  return roundTo(Math.min(param.max, Math.max(param.min, raw)), param.decimals);
}

// The setting at a position 0..1 of the control's travel (dragging a knob).
export function valueAtPosition(param, position) {
  const pos = clamp01(position);
  if (param.type === 'list') return param.values[Math.round(pos * (param.values.length - 1))];
  const step = stepSize(param);
  const raw = param.min + Math.round((pos * (param.max - param.min)) / step) * step;
  return roundTo(Math.min(param.max, Math.max(param.min, raw)), param.decimals);
}

// Steps for Page Up / Page Down: a tenth of the travel, at least one step.
export function pageSteps(param) {
  if (param.type === 'list') return 1;
  return Math.max(1, Math.round((param.max - param.min) / stepSize(param) / 10));
}
