// Patch of the day: one recipe per pedal per calendar day, the same for everyone.
// Everything comes from the date, so no server is needed: the date and pedal id
// are hashed into a seed, the seed picks a style (genre, playing style, tone) and
// the recipe. Pure functions, no DOM.
//
// The patch changes if the effect data or style templates change, because the
// same seed then picks from a different list. That is fine for a daily patch.

import { createRng } from './random.js';
import { generateFromStyle, generateRandom } from './generator.js';

// The calendar day as 'YYYY-MM-DD' in the user's own time zone, so the patch
// changes at their midnight. Everyone on the same date gets the same patch.
export function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// A 32-bit seed for a day and pedal (FNV-1a hash of "<day>/<pedal id>").
// Each pedal gets its own patch on the same day.
export function dailySeed(day, pedalId) {
  let hash = 0x811c9dc5;
  for (const ch of `${day}/${pedalId}`) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

// The patch of the day. styles may be null (a pedal without style templates):
// then it is a random chain. Ratings, add-ons and the expression pedal setting
// are left out on purpose, so every visitor gets the same recipe.
// Returns a recipe like the generators do, plus daily: <day> and a patch name.
export function patchOfTheDay(effects, styles, pedal, day) {
  const seed = dailySeed(day, pedal.id);
  let recipe;
  if (styles?.genres?.length) {
    const rng = createRng(seed);
    // A playing style and tone are optional, so "none" is one of the picks.
    const choice = {
      genre: rng.pick(styles.genres).id,
      playingStyle: rng.pick([null, ...styles.playingStyles])?.id ?? '',
      tone: rng.pick([null, ...styles.tones])?.id ?? '',
    };
    recipe = generateFromStyle(effects, styles, seed, choice, { pedal });
  } else {
    recipe = generateRandom(effects, seed, { pedal });
  }
  return { ...recipe, patchName: dailyName(day), daily: day };
}

// "Day 2026-12-09": fits the pedal's 14-character patch names.
export function dailyName(day) {
  return `Day ${day}`;
}
