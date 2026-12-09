// Learn-your-effects: plain-words help for effects and knobs (data/learn.json).
// Pure functions, no DOM. Used by the '?' buttons and by "Why this recipe works".

// What each source means, as shown under the text in the app.
export const SOURCE_LABELS = {
  zoom: "Meaning from Zoom's Effects List, in our words.",
  general: 'General effects knowledge.',
  guess: 'Our guess.',
};

// Knob names that are a frequency, like 400Hz or 3.2kHz: graphic EQ bands.
const BAND_NAME = /^\d+(\.\d+)?k?Hz$/;

function ruleMatches(rule, effect, param) {
  if (rule.category && !rule.category.includes(effect.category)) return false;
  if (rule.effects && !rule.effects.includes(effect.id)) return false;
  if (rule.type && rule.type !== param.type) return false;
  return true;
}

function pick(entry, from) {
  const out = { text: entry.text, source: entry.source ?? 'general', from };
  if (entry.low) out.low = entry.low;
  if (entry.high) out.high = entry.high;
  return out;
}

// Help for one knob of an effect: { text, source, from, low?, high?, position }
// or null when nothing fits. from: 'effect' (per-effect note), 'rule' (a 'when'
// rule of the glossary), 'glossary' or 'band'. low/high are only given for
// range knobs; position: false means the value shouldn't be called low or high.
export function explainKnob(data, effect, param) {
  if (!data || !effect || !param) return null;
  let out = null;
  const own = data.effects?.[effect.id]?.knobs?.[param.name];
  const entry = data.knobs?.[param.name];
  if (own) {
    out = pick(own, 'effect');
  } else if (entry) {
    const rule = (entry.when ?? []).find((r) => ruleMatches(r, effect, param));
    out = rule ? pick(rule, 'rule') : pick(entry, 'glossary');
  } else if (BAND_NAME.test(param.name) && data.bands) {
    out = pick(data.bands, 'band');
  }
  if (!out) return null;
  if (param.type !== 'range') {
    delete out.low;
    delete out.high;
  }
  out.position = param.type === 'range' && (own?.position ?? entry?.position) !== false;
  return out;
}

// Help for an effect: { text, source, from, category } where from is 'effect'
// (its own note) or 'category' (the category's text, until it has its own).
// category is always the category's text, or null.
export function explainEffect(data, effect) {
  if (!data || !effect) return null;
  const cat = data.categories?.[effect.category] ?? null;
  const own = data.effects?.[effect.id];
  const category = cat ? cat.text : null;
  if (own?.text) return { text: own.text, source: own.source ?? 'general', from: 'effect', category };
  if (cat) return { text: cat.text, source: cat.source ?? 'general', from: 'category', category };
  return null;
}

// Where a value sits on a range knob, in words. null for list knobs and when
// the help says position: false. Ranges around zero (-12 to 12) read as cut,
// flat or boost; others from very low to very high by fifths.
export function positionWord(param, value) {
  if (!param || param.type !== 'range' || typeof value !== 'number') return null;
  const { min, max } = param;
  if (!(max > min)) return null;
  if (min < 0 && max > 0) {
    if (value === 0) return 'flat';
    return value < 0 ? 'cut' : 'boost';
  }
  const f = (value - min) / (max - min);
  if (f < 0.2) return 'very low';
  if (f < 0.4) return 'low';
  if (f <= 0.6) return 'middle';
  if (f <= 0.8) return 'high';
  return 'very high';
}

// One line about a knob's current value: "18 of 0–100: low. Clean or slightly
// warm." Uses the low hint below the middle, the high hint above it, none in
// the middle. null when there is nothing to say.
export function describeValue(help, param, value) {
  if (!help?.position) return null;
  const word = positionWord(param, value);
  if (!word) return null;
  const lowSide = word === 'very low' || word === 'low' || word === 'cut';
  const highSide = word === 'very high' || word === 'high' || word === 'boost';
  const hint = lowSide ? help.low : highSide ? help.high : null;
  const range = `${param.min}–${param.max}`;
  return `${value} of ${range}: ${word}.${hint ? ` ${hint}` : ''}`;
}

// How much of a pedal's knobs get any help: { total, covered, missing: [names] }.
// Used by the tests so new effects can't be left without text.
export function coverage(data, effects) {
  let total = 0;
  let covered = 0;
  const missing = new Set();
  for (const effect of effects) {
    for (const param of effect.params) {
      total++;
      if (explainKnob(data, effect, param)) covered++;
      else missing.add(param.name);
    }
  }
  return { total, covered, missing: [...missing].sort() };
}
