// The values a range knob can really take on the pedal (BassFXGen issue #27). Pure, no DOM.
//
// A range parameter in effects.json moves in steps of 1, or 0.1 with
// "decimals": 1, unless it says otherwise:
//   "step": 0.5                       one step size for the whole range
//   "steps": [{ "from", "to", "step" }, ...]
//                                     parts with their own step; a part with
//                                     no step is the single value "from"
//   "stepsByMode": { "param": "MODE", "SHORT": [parts], "LONG": [parts] }
//                                     the parts depend on another setting of
//                                     the same effect (delay TIME on MODE)
// Checked on a B2 FOUR (2026-12-08); the step data comes from
// thammer/zoom-explorer's B2 FOUR mappings (MIT).

const EPSILON = 1e-9;

function decimalsOf(param) {
  return param.decimals ?? 0;
}

function round(value, param) {
  return Number(value.toFixed(Math.max(decimalsOf(param), 3)));
}

// The parts that apply. values: the effect's other settings (for stepsByMode);
// without them, every mode's parts together.
export function partsOf(param, values = null) {
  if (param.stepsByMode) {
    const { param: modeParam, ...modes } = param.stepsByMode;
    const mode = values?.[modeParam];
    if (mode !== undefined && modes[mode]) return modes[mode];
    return Object.values(modes).flat();
  }
  if (param.steps) return param.steps;
  return [{ from: param.min, to: param.max, step: param.step ?? 10 ** -decimalsOf(param) }];
}

// Every allowed value, smallest first, within the parameter's min..max.
// Built once per parameter (and mode) and kept: the library, the generator and
// the rules ask for the same grids thousands of times. The returned list is
// frozen, because every caller gets the same one.
const gridCache = new WeakMap();

function modeKey(param, values) {
  if (!param.stepsByMode) return '';
  const { param: modeParam, ...modes } = param.stepsByMode;
  const mode = values?.[modeParam];
  return mode !== undefined && modes[mode] ? String(mode) : '';
}

export function gridOf(param, values = null) {
  let byMode = gridCache.get(param);
  if (!byMode) gridCache.set(param, (byMode = new Map()));
  const key = modeKey(param, values);
  let grid = byMode.get(key);
  if (!grid) byMode.set(key, (grid = Object.freeze(buildGrid(param, values))));
  return grid;
}

function buildGrid(param, values) {
  const out = [];
  for (const { from, to = from, step } of partsOf(param, values)) {
    if (!step) {
      out.push(from);
      continue;
    }
    const count = Math.round((to - from) / step);
    for (let i = 0; i <= count; i++) out.push(round(from + i * step, param));
  }
  const grid = [...new Set(out)].filter((v) => v >= param.min - EPSILON && v <= param.max + EPSILON);
  return grid.sort((a, b) => a - b);
}

// The allowed value nearest to value (ties go to the lower one).
export function snapToGrid(param, value, values = null) {
  const grid = gridOf(param, values);
  let best = grid[0];
  for (const v of grid) if (Math.abs(v - value) < Math.abs(best - value) - EPSILON) best = v;
  return best;
}

// Same answer as looking value up in gridOf(), but works it out from the parts
// with arithmetic instead of listing every value (a delay TIME has hundreds).
export function isOnGrid(param, value, values = null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (value < param.min - EPSILON || value > param.max + EPSILON) return false;
  for (const { from, to = from, step } of partsOf(param, values)) {
    if (!step) {
      if (Math.abs(from - value) < EPSILON) return true;
      continue;
    }
    const count = Math.round((to - from) / step);
    const i = Math.round((value - from) / step);
    if (i < 0 || i > count) continue;
    if (Math.abs(round(from + i * step, param) - value) < EPSILON) return true;
  }
  return false;
}

// Keep settings that depend on each other consistent (delay TIME and MODE).
// changed: the name of the setting the user just changed, if any.
// - MODE changed: TIME moves to the nearest time that mode has.
// - otherwise: MODE follows TIME (e.g. 600 ms or more is LONG).
// Returns a new values object.
export function linkValues(effect, values, changed = null) {
  const next = { ...values };
  for (const param of effect.params) {
    const link = param.stepsByMode;
    if (!link || typeof next[param.name] !== 'number') continue;
    const modeParam = link.param;
    if (changed === modeParam) {
      next[param.name] = snapToGrid(param, next[param.name], next);
    } else if (!isOnGrid(param, next[param.name], next)) {
      const { param: _, ...modes } = link;
      const mode = Object.keys(modes).find((m) => isOnGrid(param, next[param.name], { [modeParam]: m }));
      if (mode) next[modeParam] = mode;
      else next[param.name] = snapToGrid(param, next[param.name], next);
    }
  }
  return next;
}
