// Practice hints: which tempo and which of the pedal's own drum patterns
// suit a style recipe, so the player can set them on the pedal (and, later,
// play along in Listen). Pure, no DOM.
//
// Facts: B2 FOUR and G2 FOUR Operation Manuals ("Adjusting the tempo",
// "Rhythm patterns"): tempo 40-250 BPM per patch, the same 68 patterns on both.
// The tempo ranges and genre -> pattern pairs in the style files are GUESSES.

import { createRng } from './random.js';

export const MIN_BPM = 40;
export const MAX_BPM = 250;

// In the manual's order (No. 1-68).
export const RHYTHM_PATTERNS = [
  'GUIDE', '8BEATS1', '8BEATS2', '8BEATS3', '16BEATS1', '16BEATS2', '16BEATS3',
  'ROCK1', 'ROCK2', 'ROCK3', 'ROCKABLY', "R'N'R", 'HARDROCK', 'HEAVYMTL', 'MTLCORE',
  'PUNK', 'FASTPUNK', 'EMO', 'TOMTOMBT', 'FUNK1', 'FUNK2', 'FUNKROCK', 'JAZZFUNK',
  'R&B1', 'R&B2', '70S SOUL', '90S SOUL', 'MOTOWN', 'HIPHOP', 'DISCO', 'POP', 'POPROCK',
  'INDIEPOP', 'EUROPOP', 'NEWWAVE', 'ONEDROP', 'STEPPERS', 'ROCKERS', 'SKA', '2ND LINE',
  'COUNTRY', 'SHUFFLE1', 'SHUFFLE2', 'BLUES1', 'BLUES2', 'JAZZ1', 'JAZZ2', 'FUSION',
  'SWING1', 'SWING2', 'BOSSA1', 'BOSSA2', 'SAMBA1', 'SAMBA2', 'BREAKS1', 'BREAKS2',
  'BREAKS3', '12/8 GRV', 'WALTZ', 'JZWALTZ1', 'JZWALTZ2', 'CTWALTZ1', 'CTWALTZ2',
  '5/4 GRV', 'METRO3', 'METRO4', 'METRO5', 'METRO',
];

// Mixed into the seed so the hint has its own random sequence: the generator's
// sequence (and so every share link and favourite) stays exactly as before.
const SALT = 0x7e3b05a1;

// { bpm, rhythm } for a recipe made from a style, or null when the recipe has
// no style or its genre has no hints. The same seed always gives the same hint.
// A recipe without a seed (e.g. read from the pedal) gets the middle tempo and
// the first pattern.
export function practiceHint(styles, recipe) {
  const genre = recipe?.style && styles?.genres?.find((g) => g.id === recipe.style.genre);
  if (!genre?.tempo) return null;
  const [min, max] = genre.tempo;
  const rhythms = genre.rhythm ?? [];
  if (!Number.isInteger(recipe.seed)) {
    return { bpm: Math.round((min + max) / 2), rhythm: rhythms[0] ?? null };
  }
  const rng = createRng((recipe.seed ^ SALT) >>> 0);
  const bpm = rng.int(min, max);
  return { bpm, rhythm: rhythms.length ? rng.pick(rhythms) : null };
}

// One line for the recipe card and "Copy as text", e.g.
// "tempo 104 BPM · rhythm FUNK1" (shown after "On the pedal: ").
export function practiceLine(hint) {
  if (!hint) return '';
  return [`tempo ${hint.bpm} BPM`, hint.rhythm ? `rhythm ${hint.rhythm}` : ''].filter(Boolean).join(' · ');
}

export function clampBpm(bpm) {
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
}

// Tap tempo: BPM from tap times in ms (oldest first), or null before the second
// tap. Uses the last few taps and forgets taps before a long pause, so a new
// tempo can be tapped straight away.
export function tapTempo(times, { keep = 4, pauseMs = 2000 } = {}) {
  let first = times.length - 1;
  while (first > 0 && times[first] - times[first - 1] <= pauseMs && times.length - first <= keep) first--;
  const recent = times.slice(first);
  if (recent.length < 2) return null;
  const avg = (recent.at(-1) - recent[0]) / (recent.length - 1);
  return avg > 0 ? clampBpm(60000 / avg) : null;
}
