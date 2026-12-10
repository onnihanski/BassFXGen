// "Refine match" (#135): closes the gap between a clip and the recipe matched
// from it. The recipe is played through the Listen preview (offline), the result
// is measured the same way as the clip, and the profile asked from the recipe
// builder is corrected by what was missed. Pure functions, no DOM, so they can
// be tested with node --test; the rendering is passed in (js/match-render.js in
// the page, a fake one in tests).
//
// Everything here is only as good as the Listen preview, which is a rough sketch
// of the pedal, not its sound: the loop can learn the sketch's mistakes. The
// weights and the correction gain are guesses.

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const clampTilt = (x) => Math.min(1, Math.max(-1, x));
const round2 = (x) => Math.round(x * 100) / 100;

// The profile fields the loop compares and corrects, with how much each counts.
// mid is left out: the analyser derives it from bass and treble.
export const FIELDS = {
  bass: { weight: 1, min: -1, max: 1 },
  treble: { weight: 1, min: -1, max: 1 },
  drive: { weight: 1.5, min: 0, max: 1 },
  compression: { weight: 0.5, min: 0, max: 1 },
  'modulation.depth': { weight: 0.5, min: 0, max: 1 },
  'delay.mix': { weight: 0.5, min: 0, max: 1 },
  'reverb.mix': { weight: 0.5, min: 0, max: 1 },
};

// Correction gain: how much of the miss is added to the next request.
export const GAIN = 1;
export const MAX_ROUNDS = 5;
// A field whose measured value moved less than this share of how far its
// request moved is one the preview can't change (e.g. a compressor the preview
// barely models). It goes back to the clip's value and stays there, so the
// recipe never gets an extreme knob just because the sketch can't hear it.
export const MIN_RESPONSE = 0.15;
// A request never goes further than this from the clip's value: the preview is
// only a sketch, so a big correction for it could overshoot on the real pedal.
export const MAX_SHIFT = 0.4;
// Below these the recipe builder drops the effect (tone-profile.js), so a
// correction never takes a requested drive or compressor away.
const FLOORS = { drive: 0.2, compression: 0.3 };

function get(profile, path) {
  const [a, b] = path.split('.');
  const v = b ? profile?.[a]?.[b] : profile?.[a];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function set(profile, path, value) {
  const [a, b] = path.split('.');
  if (b) profile[a] = { ...(profile[a] ?? {}), [b]: value };
  else profile[a] = value;
}

// Value used when a profile says nothing: flat EQ, clean, no effect.
const neutral = () => 0;

// What the recipe added to the dry loop: the rendered sound's profile minus the
// dry loop's, so the loop's own colour cancels out. Effects (modulation, delay,
// reverb) are taken as found in the rendered sound, if the dry loop doesn't
// already show them.
export function achievedProfile(rendered, dry) {
  const out = {};
  out.bass = round2(clampTilt((rendered.bass ?? 0) - (dry.bass ?? 0)));
  out.treble = round2(clampTilt((rendered.treble ?? 0) - (dry.treble ?? 0)));
  out.drive = round2(clamp01((rendered.drive ?? 0) - (dry.drive ?? 0)));
  out.compression = round2(clamp01((rendered.compression ?? 0) - (dry.compression ?? 0)));
  for (const key of ['modulation', 'delay', 'reverb']) {
    if (rendered[key] && !dry[key]) out[key] = { ...rendered[key] };
  }
  return out;
}

// How far the achieved profile is from the target: a weighted root mean square
// over FIELDS (0 = the same). A field neither profile mentions counts as equal.
export function profileDistance(target, achieved) {
  let sum = 0;
  let weights = 0;
  for (const [path, { weight, min, max }] of Object.entries(FIELDS)) {
    const t = get(target, path);
    const a = get(achieved, path);
    if (t === null && a === null) continue;
    const diff = ((t ?? neutral()) - (a ?? neutral())) / (max - min);
    sum += weight * diff * diff;
    weights += weight;
  }
  return weights ? round2(Math.sqrt(sum / weights) * 100) / 100 : 0;
}

// The next profile to ask the recipe builder for: the last request plus GAIN x
// the miss on each field, kept in range. Fields the target says nothing about
// are not added. Other fields (types, delay time, octave...) stay as the target.
// frozen: fields to keep at the clip's value (see MIN_RESPONSE).
export function correctedRequest(target, request, achieved, gain = GAIN, frozen = new Set()) {
  const next = structuredClone(request);
  for (const [path, { min, max }] of Object.entries(FIELDS)) {
    const t = get(target, path);
    if (t === null) continue;
    if (frozen.has(path)) {
      set(next, path, t);
      continue;
    }
    const r = get(request, path) ?? t;
    const a = get(achieved, path) ?? neutral();
    const floor = t >= (FLOORS[path] ?? Infinity) ? FLOORS[path] : min;
    const wanted = Math.min(t + MAX_SHIFT, Math.max(t - MAX_SHIFT, r + gain * (t - a)));
    set(next, path, round2(Math.min(max, Math.max(floor, wanted))));
  }
  return next;
}

// The clip's profile with the choices that pick pedals made explicit, so a
// corrected drive amount can't switch an overdrive to a distortion between
// rounds (tone-profile.js picks the drive type from the amount when none is given).
export function pinChoices(target) {
  const pinned = structuredClone(target);
  if ((pinned.drive ?? 0) >= FLOORS.drive && !pinned.driveType) {
    pinned.driveType = pinned.drive > 0.7 ? 'distortion' : 'overdrive';
  }
  return pinned;
}

// Fields whose measured value hardly followed the last change of request.
function unresponsive(prev, cur) {
  const out = [];
  for (const path of Object.keys(FIELDS)) {
    const dr = (get(cur.request, path) ?? 0) - (get(prev.request, path) ?? 0);
    if (Math.abs(dr) < 0.05) continue;
    const da = (get(cur.achieved, path) ?? 0) - (get(prev.achieved, path) ?? 0);
    if (da / dr < MIN_RESPONSE) out.push(path);
  }
  return out;
}

// The loop. target: the clip's profile. build(request) -> recipe (the same
// seed each time, so the pedals stay and only knobs move); measure(recipe) ->
// promise of the achieved profile. onRound(round) is told about each round.
// Returns { best, rounds }: best = the round closest to the target,
// rounds = [{ request, recipe, achieved, distance }] in order.
// Fields the preview doesn't follow are frozen at the clip's value (MIN_RESPONSE).
export async function refineMatch(target, { build, measure, rounds = MAX_ROUNDS, gain = GAIN, onRound = () => {} }) {
  const done = [];
  const frozen = new Set();
  let request = pinChoices(target);
  for (let i = 0; i < rounds; i++) {
    const recipe = build(request);
    const achieved = await measure(recipe);
    const round = { request, recipe, achieved, distance: profileDistance(target, achieved) };
    done.push(round);
    onRound(round, i);
    if (round.distance < 0.02) break;
    if (i > 0) for (const path of unresponsive(done[i - 1], round)) frozen.add(path);
    const next = correctedRequest(target, request, achieved, gain, frozen);
    // Nothing left to move (every field already at its limit): stop.
    if (JSON.stringify(next) === JSON.stringify(request)) break;
    request = next;
  }
  const best = done.reduce((a, b) => (b.distance < a.distance ? b : a));
  return { best, rounds: done };
}

// Closeness as a percentage for the page (100 = the same as the clip).
export function closeness(distance) {
  return Math.round(Math.max(0, 1 - distance) * 100);
}
