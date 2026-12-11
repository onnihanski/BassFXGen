// "Listen" level match (#168): each effect at the pedal's own knob defaults is
// assumed to be about as loud as bypass (a GUESS: Zoom sets each effect's default
// VOL between 25 and 100, which looks like level matching). Listen measures every
// effect once at those defaults and trims it to the dry loop's loudness; the knobs
// then move the level from there. Pure (no Web Audio): js/preview-level.js measures.

// Largest trim either way, so a measurement gone wrong can't blast or mute.
export const MAX_TRIM_DB = 12;
const MAX_TRIM = 10 ** (MAX_TRIM_DB / 20);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The effect's knobs at the pedal's defaults (data/pedal-defaults.json, one pedal's
// part). Knobs without a default get the middle of their range or list.
// Returns null when the pedal has no defaults for this effect.
export function defaultValues(effect, pedalDefaults) {
  const known = pedalDefaults?.[effect.id];
  if (!known) return null;
  const values = {};
  for (const p of effect.params) {
    if (known[p.name] !== undefined) values[p.name] = known[p.name];
    else if (p.type === 'range') values[p.name] = Math.round((p.min + p.max) / 2);
    else values[p.name] = p.values[Math.floor(p.values.length / 2)];
  }
  return values;
}

// Loudness of some channels (Float32Arrays) as one RMS figure.
export function rmsOf(channels) {
  let sum = 0;
  let n = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    n += ch.length;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

// The gain that makes the effect (wetRms) as loud as the dry loop (dryRms).
// 1 when either is silent (nothing to match), at most MAX_TRIM_DB either way.
export function trimFromRms(dryRms, wetRms) {
  if (!(dryRms > 1e-6) || !(wetRms > 1e-6)) return 1;
  return clamp(dryRms / wetRms, 1 / MAX_TRIM, MAX_TRIM);
}

// Which effects of a planned chain can be trimmed: simulated, with an output
// level, and not already levelled by a calibration measurement.
export function trimmable(p) {
  return p.plan.kind !== 'pass' && 'out' in p.plan && !p.calibrated?.length;
}

// The planned chain (planChain/calibrateChain) with each effect's output level
// multiplied by its trim. trims: Map effectId -> gain; effects without one are left.
export function applyTrims(planned, trims) {
  if (!trims?.size) return planned;
  return planned.map((p) => {
    const t = trims.get(p.effectId);
    if (t === undefined || t === 1 || !trimmable(p)) return p;
    return { ...p, plan: { ...p.plan, out: (p.plan.out ?? 1) * t } };
  });
}
