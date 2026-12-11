// Recipe generation. Pure functions, no DOM, so they can be tested with node --test.

import { createRng } from './random.js';
import { categoryFits, categoryRank, sortByOrder } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';
import { gridOf, snapToGrid, linkValues } from './param-grid.js';
import { knobWeight, likedCentre, STYLE_PULL } from './ratings.js';

const DEFAULT_MIN_SIZE = 3;

// Gain cap (#44): generated recipes keep every gain-type knob at or below this,
// because high gain on the pedal adds background noise. Knobs edited by hand can
// still go higher. options.gainCap changes it; null turns the cap off.
export const GAIN_CAP = 25;
// Params that add gain or distortion. EQ band GAIN (dB, at most +20) is never above
// the cap, so it needs no exception. Compressor/limiter INPUT is left out on purpose:
// it sets how hard they compress, not distortion.
export const GAIN_PARAMS = ['GAIN', 'DRIVE', 'FUZZ', 'SUSTAIN', 'BOOST', 'DIST'];

// The param as the generator may use it: a gain param has its range (or numeric
// list values, like Sun CB's DIST) cut down to the cap. Other params are unchanged.
// If the whole range is above the cap, the param is left alone.
export function cappedParam(param, cap = GAIN_CAP) {
  if (cap === null || cap === undefined || !GAIN_PARAMS.includes(param.name)) return param;
  if (param.type === 'list') {
    const values = param.values.filter((v) => !(Number(v) > cap));
    return values.length && values.length < param.values.length ? { ...param, values } : param;
  }
  if (param.max <= cap || param.min > cap) return param;
  return { ...param, max: cap };
}

// A random valid value for one parameter.
// The rng is drawn the same number of times with or without the cap, and with
// or without a weight, so a seed picks the same effects either way.
// weight: optional function value -> weight (> 0) from the ratings (knobWeight).
export function randomValue(param, rng, weight = null) {
  const values = param.type === 'list' ? param.values : gridOf(param);
  // One draw, like rng.int(0, steps): plain 1 or 0.1 steps give the same values as before.
  return weight ? weightedPick(values, weight, rng) : rng.pick(values);
}

// lean: optional knob leanings (knobLeanings in ratings.js).
export function randomValues(effect, rng, cap = GAIN_CAP, lean = null) {
  const values = {};
  for (const param of effect.params) {
    values[param.name] = randomValue(cappedParam(param, cap), rng, knobWeight(lean, effect.id, param.name));
  }
  return linkValues(effect, values);
}

// Mode B: a fully random chain that follows the rules.
// options.pedal: pedal profile from js/pedals.js (default B2 Four).
// options.size: number of effects (1 to the pedal's maximum); default is random
//   between 3 and the pedal's maximum without a pedal effect (never fewer than the locked slots).
// options.locked: slots to keep as they are, effect and values ("keep this effect").
//   They are re-sorted with the new effects, so their slot number can change.
// options.installedAddons: ids of add-on effects ("addon": true in the data, e.g. the
//   G2 Four's Handy Guitar Lab effects) that the user has installed. Other add-ons are skipped.
// options.includePedal: also pick PEDAL effects. Off by default, because they
//   need an expression pedal to do anything.
// options.weights: optional Map effectId -> weight (> 0) from ratings (js/ratings.js).
//   Effects with a bigger weight come up more often. Without it the result is
//   exactly what it was before ratings existed, so old seeds still reproduce.
// options.lean: optional knob leanings (knobLeanings in js/ratings.js). Knob values
//   lean toward liked settings and away from disliked ones. It uses the same rng
//   draws, so a seed picks the same effects with or without it.
// options.gainCap: highest value for gain-type knobs (default GAIN_CAP, null = no cap).
// Returns { seed, slots: [{ effectId, name, category, values, locked }] }.
export function generateRandom(effects, seed, options = {}) {
  const pedal = options.pedal ?? DEFAULT_PEDAL;
  const locked = options.locked ?? [];
  checkLocked(locked, pedal);

  const rng = createRng(seed);
  const size = options.size ?? rng.int(Math.max(DEFAULT_MIN_SIZE, locked.length), pedal.maxOtherEffects);
  if (!Number.isInteger(size) || size < 1 || size > pedal.maxEffects) {
    throw new RangeError(`size must be 1–${pedal.maxEffects}, got ${size}`);
  }
  if (size < locked.length) {
    throw new RangeError(`size ${size} is smaller than the ${locked.length} locked slots`);
  }

  // Each entry is either a kept slot or a newly picked effect.
  const chosen = locked.map((slot) => ({
    category: slot.category,
    slot: { ...slot, values: { ...slot.values }, locked: true },
  }));
  const lockedIds = new Set(locked.map((slot) => slot.effectId));
  const installed = new Set(options.installedAddons ?? []);

  // Only effects whose category has a place in the order can be used,
  // and each effect at most once.
  const usable = effects.filter((e) =>
    categoryRank(e.category, pedal) !== -1 &&
    !lockedIds.has(e.id) &&
    (!e.addon || installed.has(e.id)) &&
    (options.includePedal || e.category !== 'PEDAL'));
  const pool = options.weights
    ? weightedShuffle(usable, (e) => weightOf(options.weights, e.id), rng)
    : rng.shuffle(usable);
  for (const effect of pool) {
    if (chosen.length === size) break;
    if (categoryFits(effect.category, chosen.map((c) => c.category), pedal)) {
      chosen.push({ category: effect.category, effect });
    }
  }

  const slots = sortByOrder(chosen, pedal).map((c) => c.slot ?? {
    effectId: c.effect.id,
    name: c.effect.name,
    category: c.effect.category,
    values: randomValues(c.effect, rng, options.gainCap === undefined ? GAIN_CAP : options.gainCap, options.lean),
    locked: false,
  });
  return { pedal: pedal.id, seed, slots };
}

// Mode A: a chain from a style template (data/styles.json).
// choice: { genre, playingStyle?, tone? } as ids; playingStyle and tone may be empty.
// options.variation: random variation as a fraction of each range (default 0.05),
//   so the same choices give a few different versions.
// options.weights: optional Map effectId -> weight from ratings; where a template
//   slot has several choices, heavier ones are picked more often.
// options.pedal: pedal profile (default B2 Four); styles must be that pedal's templates.
// options.lean: optional knob leanings; range values move toward the liked centre
//   before the variation, and list values picked from several lean too. No extra rng draws.
// options.gainCap: as in generateRandom.
// Returns { seed, style: { genre, playingStyle, tone, label }, slots }.
export const DEFAULT_VARIATION = 0.05;

export function generateFromStyle(effects, styles, seed, choice, options = {}) {
  const genre = findStyle(styles.genres, choice.genre, 'genre');
  const playingStyle = choice.playingStyle ? findStyle(styles.playingStyles, choice.playingStyle, 'playing style') : null;
  const tone = choice.tone ? findStyle(styles.tones, choice.tone, 'tone') : null;
  const modifiers = [playingStyle, tone].filter(Boolean);
  const variation = options.variation ?? DEFAULT_VARIATION;
  const pedal = options.pedal ?? DEFAULT_PEDAL;
  const cap = options.gainCap === undefined ? GAIN_CAP : options.gainCap;
  const effectsById = new Map(effects.map((e) => [e.id, e]));
  const rng = createRng(seed);

  // Genre slots first, then slots the modifiers add.
  const chosen = [];
  const tryAdd = (slot, onlyNewCategory) => {
    const used = chosen.map((c) => c.effect.category);
    const candidates = slot.choices.filter((c) => {
      const effect = effectsById.get(c.effect);
      if (!effect) throw new Error(`unknown effect in style templates: ${c.effect}`);
      return !chosen.some((x) => x.effect.id === effect.id) && categoryFits(effect.category, used, pedal) &&
        !(onlyNewCategory && used.includes(effect.category));
    });
    if (candidates.length === 0 || chosen.length === pedal.maxOtherEffects) return;
    const pick = options.weights
      ? weightedPick(candidates, (c) => weightOf(options.weights, c.effect), rng)
      : rng.pick(candidates);
    chosen.push({ effect: effectsById.get(pick.effect), values: pick.values ?? {} });
  };
  for (const slot of genre.slots) {
    // Draw the chance even for slots that always play, so the sequence stays stable.
    if (rng.next() < (slot.chance ?? 1)) tryAdd(slot, false);
  }
  for (const modifier of modifiers) {
    for (const slot of modifier.add ?? []) tryAdd(slot, true);
  }

  const slots = sortByOrder(chosen.map((c) => ({ ...c, category: c.effect.category })), pedal).map((c) => ({
    effectId: c.effect.id,
    name: c.effect.name,
    category: c.effect.category,
    values: styleValues(c.effect, c.values, modifiers, variation, rng, cap, options.lean),
    locked: false,
  }));

  const label = [genre, playingStyle, tone].filter(Boolean).map((s) => s.label).join(', ');
  return {
    pedal: pedal.id,
    seed,
    style: { genre: genre.id, playingStyle: playingStyle?.id ?? '', tone: tone?.id ?? '', label },
    slots,
  };
}

// "More like this" (#121): a recipe near the parent one.
// Each unlocked slot keeps its effect, except with chance `distance` it swaps to
// another effect of the same category; every knob of a kept effect moves by up
// to distance x its range (on its real steps), and a list knob moves to a
// neighbouring value with chance `distance`. A swapped-in effect gets random
// values (leaned, if options.lean is given). Locked slots and switched-off
// slots stay as they are, and the slot order is the parent's (it may be hand-set).
// A gain knob is kept at or under the cap unless the parent already had it
// higher (a hand-set value), in which case it doesn't go above the parent's.
// options: { distance (default NEAR_DISTANCES.vary), pedal, gainCap, lean, installedAddons }.
// The seed alone doesn't recreate the result (the parent is an input), so it
// carries near: { distance, of } for the card and the copied text.
export const NEAR_DISTANCES = { nudge: 0.06, vary: 0.12, shake: 0.25 };

export function generateNear(effects, parent, seed, options = {}) {
  const distance = options.distance ?? NEAR_DISTANCES.vary;
  if (!(distance >= 0 && distance <= 1)) throw new RangeError(`distance must be 0–1, got ${distance}`);
  const pedal = options.pedal ?? DEFAULT_PEDAL;
  const cap = options.gainCap === undefined ? GAIN_CAP : options.gainCap;
  const installed = new Set(options.installedAddons ?? []);
  const byId = new Map(effects.map((e) => [e.id, e]));
  const rng = createRng(seed);
  const used = new Set(parent.slots.map((s) => s.effectId));

  const slots = parent.slots.map((slot) => {
    const effect = byId.get(slot.effectId);
    if (slot.locked || !effect) return { ...slot, values: { ...slot.values } };
    // One draw per slot for the swap, even when no swap is possible, so the
    // knob draws below stay in step.
    const swap = rng.next() < distance;
    const others = swap
      ? effects.filter((e) => e.category === effect.category && !used.has(e.id) && (!e.addon || installed.has(e.id)))
      : [];
    if (others.length) {
      const next = rng.pick(others);
      used.add(next.id);
      return {
        ...slot,
        effectId: next.id, name: next.name, category: next.category,
        values: randomValues(next, rng, cap, options.lean),
      };
    }
    return { ...slot, values: nearValues(effect, slot.values, distance, rng, cap) };
  });

  const of = parent.near ? 'a variation'
    : !parent.edited && Number.isInteger(parent.seed) ? `seed ${parent.seed}`
    : 'an edited recipe';
  const recipe = { pedal: pedal.id, seed, slots, near: { distance, of } };
  if (parent.style) recipe.style = { ...parent.style };
  return recipe;
}

// Knob values moved a little from the parent's. Two draws per knob.
function nearValues(effect, parentValues, distance, rng, cap) {
  const values = {};
  for (const param of effect.params) {
    const old = parentValues[param.name];
    const move = rng.next();
    const amount = rng.next() * 2 - 1;
    if (param.type === 'list') {
      const i = param.values.indexOf(old);
      if (i === -1) {
        values[param.name] = param.values[0];
        continue;
      }
      let j = i;
      if (move < distance) j = Math.min(param.values.length - 1, Math.max(0, i + (amount < 0 ? -1 : 1)));
      // A gain-type list value (Sun CB's DIST) doesn't climb past the cap or the parent's value.
      const limit = Math.max(Number(old), cap ?? Infinity);
      values[param.name] = GAIN_PARAMS.includes(param.name) && Number(param.values[j]) > limit ? old : param.values[j];
      continue;
    }
    if (typeof old !== 'number' || !Number.isFinite(old)) {
      values[param.name] = snapToGrid(param, (param.min + param.max) / 2);
      continue;
    }
    let max = param.max;
    if (cap !== null && cap !== undefined && GAIN_PARAMS.includes(param.name)) max = Math.min(param.max, Math.max(cap, old));
    const number = old + amount * distance * (param.max - param.min);
    values[param.name] = snapToGrid(param, Math.min(max, Math.max(param.min, number)));
  }
  return linkValues(effect, values);
}

// Weight of an effect; unknown or invalid weights count as 1.
function weightOf(weights, id) {
  const w = weights.get(id);
  return typeof w === 'number' && w > 0 && Number.isFinite(w) ? w : 1;
}

// Weighted random order (Efraimidis–Spirakis): each item gets the key u^(1/w)
// and the biggest keys come first. Uses one rng draw per item.
export function weightedShuffle(items, weight, rng) {
  return items
    .map((item, i) => ({ item, i, key: rng.next() ** (1 / weight(item)) }))
    .sort((a, b) => b.key - a.key || a.i - b.i)
    .map(({ item }) => item);
}

// One item, chosen with probability proportional to its weight. One rng draw.
export function weightedPick(items, weight, rng) {
  const ws = items.map(weight);
  let r = rng.next() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    r -= ws[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

function findStyle(list, id, what) {
  const style = list.find((s) => s.id === id);
  if (!style) throw new RangeError(`unknown ${what}: ${id}`);
  return style;
}

// Values for one effect: template value, then modifiers, then a little variation,
// then the gain cap. The cap uses no rng draws, so it doesn't change which effects a seed picks.
function styleValues(effect, templateValues, modifiers, variation, rng, cap, lean = null) {
  const values = {};
  for (const fullParam of effect.params) {
    const param = cappedParam(fullParam, cap);
    let value = templateValues[param.name];
    if (param.type === 'list') {
      if (Array.isArray(value)) {
        const weight = knobWeight(lean, effect.id, param.name);
        value = weight ? weightedPick(value, weight, rng) : rng.pick(value);
      }
      for (const m of modifiers) {
        const set = m.set?.[param.name];
        if (set !== undefined && param.values.includes(set)) value = set;
      }
      value = value ?? param.values[0];
      // A template list value above the cap becomes the highest value under it.
      if (!param.values.includes(value)) value = param.values.filter((v) => Number(v) <= cap).at(-1) ?? param.values[0];
      values[param.name] = value;
    } else {
      const span = param.max - param.min;
      let number = value ?? (param.min + param.max) / 2;
      for (const m of modifiers) number += (m.adjust?.[param.name] ?? 0) * span;
      const liked = likedCentre(lean, effect.id, param.name);
      if (liked) number += STYLE_PULL * liked.strength * (liked.value - number);
      number += (rng.next() * 2 - 1) * variation * span;
      values[param.name] = snapToGrid(param, Math.min(param.max, Math.max(param.min, number)));
    }
  }
  return linkValues(effect, values);
}

function checkLocked(locked, pedal) {
  if (locked.length > pedal.maxEffects) {
    throw new RangeError(`too many locked slots: ${locked.length} > ${pedal.maxEffects}`);
  }
  const used = [];
  for (const slot of locked) {
    if (!categoryFits(slot.category, used, pedal)) {
      throw new RangeError(`too many locked ${slot.category} effects`);
    }
    used.push(slot.category);
  }
  if (new Set(locked.map((s) => s.effectId)).size !== locked.length) {
    throw new RangeError('the same effect is locked twice');
  }
}

// Value as shown on the recipe card, e.g. 12 -> "12", -3 with 1 decimal -> "-3.0".
export function formatValue(param, value) {
  if (param.type === 'list') return String(value);
  return value.toFixed(param.decimals ?? 0);
}

// Plain-text recipe for the "Copy as text" button.
export function recipeToText(recipe, effectsById, pedal = DEFAULT_PEDAL) {
  // With locked slots the seed alone doesn't recreate the recipe, so say so.
  const lockedCount = recipe.slots.filter((s) => s.locked).length;
  const lockNote = lockedCount ? `, ${lockedCount} locked` : '';
  const styleNote = recipe.style ? `: ${recipe.style.label}` : '';
  // With the ratings bias on, the seed alone doesn't recreate the recipe either.
  const biasNote = recipe.biased ? ', leaned to ratings' : '';
  const origin = recipe.edited ? 'edited'
    : recipe.near ? `variation of ${recipe.near.of}, seed ${recipe.seed}`
    : recipe.matched ? `matched from ${recipe.matched}`
    : recipe.ai ? `made by ${recipe.ai.model || 'your AI'} from a description`
    : recipe.preset ? 'sounds-like preset'
    : recipe.seed === null ? 'read from the pedal' : `seed ${recipe.seed}`;
  const lines = [`${pedal.name} recipe${styleNote} (${origin}${lockNote}${biasNote})`];
  const patch = [recipe.patchName ? `Patch name: ${recipe.patchName}` : '', recipe.level !== undefined ? `Level: ${recipe.level}` : ''];
  if (patch.some(Boolean)) lines.push(patch.filter(Boolean).join(' · '));
  recipe.slots.forEach((slot, i) => {
    const effect = effectsById.get(slot.effectId);
    const knobs = effect.params
      .map((p) => `${p.name} ${formatValue(p, slot.values[p.name])}`)
      .join(' · ');
    lines.push(`${i + 1}. ${slot.name} [${slot.category}]${slot.off ? ' (off)' : ''}`, `   ${knobs}`);
  });
  return lines.join('\n');
}
