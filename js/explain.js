// "Why this recipe works": a short list of reasons for a recipe, built only from
// what the app knows about how it was made (the chain order rules, the style
// template, the tone and playing-style choices, the gain cap). Pure, no DOM.
// It says what the generator chose, never how the pedal will sound.

import { GAIN_PARAMS, GAIN_CAP } from './generator.js';
import { categoryRank } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';

export const CAVEAT = 'These are the reasons the app chose this chain, not a promise of how your pedal will sound.';

// How many order reasons to give at most: more reads like a lecture.
const MAX_ORDER_REASONS = 3;

// How the recipe was made, as one sentence.
export function recipeIntro(recipe) {
  const seed = recipe.seed !== null && recipe.seed !== undefined ? ` (seed ${recipe.seed})` : '';
  if (recipe.built) return 'Built by hand from the pedal library: the choices are yours.';
  if (recipe.edited) return 'Edited by hand: some choices below may no longer apply.';
  if (recipe.preset) return 'A hand-set "Sounds like" preset: the effects and settings were picked to get close to the original.';
  if (recipe.ai) return `Made by your AI${recipe.ai.model ? ` (${recipe.ai.model})` : ''} from your description, then checked against the pedal's rules and knob ranges.`;
  if (recipe.matched) return `Matched from ${recipe.matched}: effects picked to get close to the measured tone.`;
  if (recipe.daily) return `Patch of the day: a style template picked from the date${seed}.`;
  if (recipe.style?.description) return `Built from your description, read as the ${recipe.style.label.replace(/^".*" \(|\)$/g, '')} template${seed}.`;
  if (recipe.style?.genre) return `Built from the ${recipe.style.label} template, with a little random variation${seed}.`;
  if (recipe.seed === null || recipe.seed === undefined) return 'Read from the pedal or opened from a link: the choices were made elsewhere.';
  return `Rolled at random within the pedal's rules${seed}.`;
}

// Generated recipes keep gain-type knobs under the cap; presets and hand edits needn't.
function isGenerated(recipe) {
  return !recipe.built && !recipe.edited && !recipe.preset &&
    ((recipe.seed !== null && recipe.seed !== undefined) || Boolean(recipe.ai));
}

function fill(text, a, b) {
  return text.replaceAll('{a}', a).replaceAll('{b}', b ?? '');
}

// Reasons for the order of the chain: [{ text, source }].
export function orderReasons(slots, learn, pedal = DEFAULT_PEDAL) {
  const on = slots.filter((s) => !s.off);
  if (on.length < 2) return [];
  const ranks = on.map((s) => categoryRank(s.category, pedal));
  const inOrder = ranks.every((r, i) => i === 0 || r >= ranks[i - 1]);
  if (!inOrder) {
    return [{ text: 'The order is not the usual one. The pedal allows any order, and moving an effect changes how it sounds with the others.', source: 'general' }];
  }
  const reasons = [];
  for (const rule of learn?.order ?? []) {
    if (reasons.length >= MAX_ORDER_REASONS) break;
    if (rule.first) {
      if (rule.first.includes(on[0].category)) reasons.push({ text: fill(rule.text, on[0].name), source: rule.source });
      continue;
    }
    const a = on.findIndex((s) => rule.before.includes(s.category));
    if (a < 0) continue;
    const b = on.findIndex((s, i) => i > a && rule.after.includes(s.category));
    if (b < 0) continue;
    reasons.push({ text: fill(rule.text, on[a].name, on[b].name), source: rule.source });
  }
  return reasons;
}

function listWords(words) {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

// What a tone or playing-style choice did to the knobs in this chain.
function modifierReason(modifier, kind, slots, effectsById) {
  const names = new Set(slots.flatMap((s) => effectsById.get(s.effectId)?.params.map((p) => p.name) ?? []));
  const up = Object.entries(modifier.adjust ?? {}).filter(([n, v]) => v > 0 && names.has(n)).map(([n]) => n);
  const down = Object.entries(modifier.adjust ?? {}).filter(([n, v]) => v < 0 && names.has(n)).map(([n]) => n);
  const set = Object.entries(modifier.set ?? {}).filter(([n]) => names.has(n)).map(([n, v]) => `${n} to ${v}`);
  const parts = [];
  if (up.length) parts.push(`turns ${listWords(up)} up`);
  if (down.length) parts.push(up.length ? `${listWords(down)} down` : `turns ${listWords(down)} down`);
  if (set.length) parts.push(`sets ${listWords(set)}`);
  if (!parts.length) return null;
  return { text: `The ${modifier.label} ${kind} ${listWords(parts)}.`, source: 'app' };
}

// Where each effect of a style recipe came from in the template.
function templateReasons(recipe, styles) {
  const genre = styles?.genres?.find((g) => g.id === recipe.style.genre);
  if (!genre) return [];
  const reasons = [];
  const modifiers = [
    styles.playingStyles?.find((p) => p.id === recipe.style.playingStyle),
    styles.tones?.find((t) => t.id === recipe.style.tone),
  ].filter(Boolean);
  for (const slot of recipe.slots) {
    const from = genre.slots.find((s) => s.choices.some((c) => c.effect === slot.effectId));
    if (from) {
      const options = from.choices.length > 1 ? `, picked from ${from.choices.length} effects for that place` : '';
      if (from.chance !== undefined && from.chance < 1) {
        reasons.push({ text: `${slot.name} came in by chance: the ${genre.label} template adds it about ${Math.round(from.chance * 10)} times in 10${options}.`, source: 'app' });
      } else if (options) {
        reasons.push({ text: `${slot.name} is a regular part of the ${genre.label} template${options}.`, source: 'app' });
      }
      continue;
    }
    const by = modifiers.find((m) => (m.add ?? []).some((s) => s.choices.some((c) => c.effect === slot.effectId)));
    if (by) reasons.push({ text: `${slot.name} was added by the ${by.label} choice.`, source: 'app' });
  }
  return reasons;
}

// The reasons for a recipe: { intro, reasons: [{ text, source }], caveat }.
// source: 'app' = a fact about how the app made it; 'general' = general effects
// knowledge (from data/learn.json). options: { effectsById, pedal, styles, learn }.
export function explainRecipe(recipe, options = {}) {
  const { effectsById = new Map(), pedal = DEFAULT_PEDAL, styles = null, learn = null } = options;
  const slots = recipe?.slots ?? [];
  if (!slots.length) return { intro: 'No effects yet.', reasons: [], caveat: CAVEAT };
  const reasons = [];
  const fresh = !recipe.edited && !recipe.built;

  if (fresh && recipe.style?.genre && !recipe.style.description && !recipe.daily) {
    reasons.push(...templateReasons(recipe, styles));
  }
  reasons.push(...orderReasons(slots, learn, pedal));

  if (fresh && recipe.style?.genre && styles) {
    const playing = styles.playingStyles?.find((p) => p.id === recipe.style.playingStyle);
    const tone = styles.tones?.find((t) => t.id === recipe.style.tone);
    if (playing) reasons.push(modifierReason(playing, 'playing style', slots, effectsById));
    if (tone) reasons.push(modifierReason(tone, 'tone', slots, effectsById));
  }

  if (isGenerated(recipe)) {
    const capped = [];
    for (const slot of slots) {
      const effect = effectsById.get(slot.effectId);
      for (const p of effect?.params ?? []) {
        if (GAIN_PARAMS.includes(p.name) && p.type === 'range' && p.max > GAIN_CAP && p.min <= GAIN_CAP) {
          capped.push(`${p.name} ${slot.values[p.name]} on ${slot.name}`);
        }
      }
    }
    if (capped.length) {
      reasons.push({ text: `Gain-type knobs stay at ${GAIN_CAP} or below to keep hiss down (${listWords(capped.slice(0, 3))}). Turn them up by hand for more dirt.`, source: 'app' });
    }
  }

  const pedalSlot = slots.find((s) => s.category === 'PEDAL');
  if (pedalSlot) reasons.push({ text: `${pedalSlot.name} is played with an expression pedal (ZOOM FP02M); without one it stays where it is set.`, source: 'app' });
  const off = slots.filter((s) => s.off).map((s) => s.name);
  if (off.length) reasons.push({ text: `Switched off: ${listWords(off)}. ${off.length > 1 ? 'They are' : 'It is'} in the patch but silent until you press the footswitch.`, source: 'app' });

  return { intro: recipeIntro(recipe), reasons: reasons.filter(Boolean), caveat: CAVEAT };
}
