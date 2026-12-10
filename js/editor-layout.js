// Editor layout (#152): the pure parts of the A layout. How big the pedals are
// drawn so the whole chain fits, how the inspector lays out its settings, which
// control a setting gets, and moving the selection. No DOM, so it can be tested.

import { gridOf, snapToGrid } from './param-grid.js';

// The pedal being edited is never drawn smaller than this, so its own lettering
// stays readable; when the chain doesn't fit at this size the others give way.
export const FOCUS_ZOOM = 0.8;

// sizes: [{ w, h }] of each item in the chain at zoom 1 (w includes the gap to
// the next item). width, height: the room for the chain. selected: index of the
// pedal being edited (or -1). Returns one zoom per item.
// Everything gets the same zoom when that is at least `focus`; otherwise the
// selected item gets `focus` (or less if even that is too tall) and the rest
// share what is left.
export function fitChain(sizes, width, height, selected, { maxZoom = 1.25, focus = FOCUS_ZOOM, minZoom = 0.3 } = {}) {
  if (!sizes.length || !(width > 0) || !(height > 0)) return sizes.map(() => 1);
  const sumW = sizes.reduce((a, s) => a + s.w, 0);
  const maxH = Math.max(...sizes.map((s) => s.h));
  const even = Math.min(maxZoom, width / sumW, height / maxH);
  const sel = sizes[selected];
  if (even >= focus || !sel || sizes.length === 1) return sizes.map(() => round(Math.max(minZoom, even)));
  const zs = Math.min(focus, height / sel.h, width / sel.w);
  const restW = sumW - sel.w;
  const zo = Math.max(minZoom, Math.min((width - sel.w * zs) / restW, height / maxH, zs));
  return sizes.map((_, i) => round(i === selected ? zs : zo));
}

function round(z) {
  return Math.floor(z * 1000) / 1000;
}

// How many columns of settings the inspector shows: all in one row when each
// gets at least minCell px, otherwise two rows (at most 4 columns), one on phones.
export function inspectorColumns(count, width, { phone = false, minCell = 104 } = {}) {
  if (phone || count <= 1) return 1;
  if (width / count >= minCell) return count;
  return Math.min(4, Math.ceil(count / 2));
}

// The control a setting gets in the inspector: a slider for numbers, buttons
// for a short list (when there's room), a menu for a long one.
export function controlKind(param, roomy = true) {
  if (param.type === 'range') return 'slider';
  return param.values.length <= (roomy ? 4 : 2) ? 'choice' : 'select';
}

// A slider moves along the knob's real steps (param-grid.js): its position is
// an index into them. sliderSteps -> how many; sliderIndex/sliderValue convert.
export function sliderSteps(param) {
  return gridOf(param).length;
}

export function sliderIndex(param, value) {
  const grid = gridOf(param);
  const i = grid.indexOf(snapToGrid(param, value));
  return i < 0 ? 0 : i;
}

export function sliderValue(param, index) {
  const grid = gridOf(param);
  return grid[Math.min(grid.length - 1, Math.max(0, Math.round(index)))];
}

// The selection after a key on the chain: arrows wrap, Home and End jump.
// null for other keys.
export function nextSelection(index, count, key) {
  if (count < 1) return null;
  switch (key) {
    case 'ArrowRight': return (index + 1) % count;
    case 'ArrowLeft': return (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

// Keep a selection valid after the chain changed (a pedal removed, a new recipe).
export function clampSelection(index, count) {
  if (count < 1) return -1;
  if (!Number.isInteger(index) || index < 0) return 0;
  return Math.min(index, count - 1);
}
