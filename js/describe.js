// "Describe your tone": turns a short free-text description into a recipe.
// Pure functions, no DOM, no network: a hand-built vocabulary
// (data/tone-words.json) maps words and phrases to the style templates
// (genre, playing style, tones), effects to add, categories to leave out and
// EQ moves. The recipe itself comes from generateFromStyle, so the chain rules
// and the gain cap (GAIN_CAP) apply as in Style mode, and the same text and
// seed always give the same recipe.

import { createRng } from './random.js';
import { generateFromStyle, cappedParam, GAIN_CAP, GAIN_PARAMS } from './generator.js';
import { categoryRank } from './rules.js';
import { DEFAULT_PEDAL } from './pedals.js';
import { snapToGrid, linkValues } from './param-grid.js';

// Words that carry no tone meaning; they are not listed as "not understood".
const STOP_WORDS = new Set(`a an the and or nor with of for to my i im me we our you your like some something
  sound sounds sounding sounded tone tones toned bass basses bassline basslines guitar guitars line lines riff riffs
  please that this these those in on at by from but is are be been it its it's was want wanted wants give gives make
  need needs kind sort style type feel feeling playing player play played plays song songs track tracks music
  just really quite pretty bit lot lots also then than as if into over under up down out about around very
  much many any all both each one two ish y er er like-ish good nice great cool awesome sort-of type-of`.split(/\s+/));

// The vocabulary plus the current pedal's "Sounds like" presets
// (data/sounds-like.json, js/sounds-like.js): each preset's aliases become a word
// that puts the preset's effects, with its settings, in the recipe. A preset
// alias wins over the same phrase in the vocabulary ("big muff" is then that
// preset, not any fuzz). Cached, so the lexicon is built once per pedal.
const withPresetsCache = new WeakMap();
export function withPresets(vocab, presets) {
  if (!presets?.length) return vocab;
  let byPresets = withPresetsCache.get(vocab);
  if (!byPresets) withPresetsCache.set(vocab, byPresets = new WeakMap());
  if (!byPresets.has(presets)) {
    const words = presets.map((preset) => ({ phrases: preset.aliases, preset }));
    byPresets.set(presets, { ...vocab, words: [...vocab.words, ...words] });
  }
  return byPresets.get(presets);
}

// After "no X", these keep the "no" going: "no reverb or delay".
const NEGATION_CONTINUES = new Set(['or', 'nor']);

// How far (in words) a "very", "no" or "less" reaches.
const MODIFIER_REACH = 2;

// Which knobs an EQ move turns, and how far per unit (fraction of the range).
const EQ_PARAMS = {
  bass: { BASS: 0.15, SUB: 0.15 },
  mid: { MID: 0.15, 'LO-MID': 0.12, 'HI-MID': 0.12 },
  treble: { TREBLE: 0.15, PRESENC: 0.12, TONE: 0.1 },
};
const MAX_ADJUST = 0.4;

// Knobs that grow with "lots of" / shrink with "a little" on an added effect,
// and dry knobs, which move the other way.
const WET_PARAMS = new Set(['MIX', 'DEPTH', 'WET', 'REPEAT', 'DECAY', 'RESO', 'OCT', 'OCT1', 'UPOCT', 'SIZE', 'DLYMX', 'COMP', 'SENSE', 'SUSTN']);
const DRY_PARAMS = new Set(['DRY', 'DRYMX']);
const INTENSITY_CURVE = 0.7;
const UNITY_VOL = 0.7;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Lowercase words: "80's R&B, w/o reverb!" -> ['80s', 'rnb', 'without', 'reverb'].
export function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/\br\s*(&|and|n)\s*b\b/g, 'rnb')
    .replace(/\bw\/o\b/g, 'without')
    .replace(/(\d0)'s\b/g, '$1s')
    .replace(/'/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// phrase -> { word, intensifier, cut, negation }; built once per vocabulary.
const lexicons = new WeakMap();
function lexiconOf(vocab) {
  if (lexicons.has(vocab)) return lexicons.get(vocab);
  const lex = new Map();
  const add = (phrase, key, value) => {
    const k = tokenize(phrase).join(' ');
    lex.set(k, { ...lex.get(k), [key]: value });
  };
  for (const entry of vocab.words) for (const p of entry.phrases) add(p, 'word', entry);
  for (const [p, factor] of Object.entries(vocab.intensifiers ?? {})) add(p, 'intensifier', factor);
  for (const p of vocab.cuts ?? []) add(p, 'cut', true);
  for (const p of vocab.negations ?? []) add(p, 'negation', true);
  const maxLength = Math.max(...[...lex.keys()].map((k) => k.split(' ').length));
  const result = { lex, maxLength };
  lexicons.set(vocab, result);
  return result;
}

// Longest phrase starting at token i, or null. A plural last word also matches
// its singular ("mids" -> "mid") when only the singular is listed.
function matchAt(tokens, i, { lex, maxLength }) {
  for (let len = Math.min(maxLength, tokens.length - i); len >= 1; len--) {
    const words = tokens.slice(i, i + len);
    const key = words.join(' ');
    if (lex.has(key)) return { len, lex: lex.get(key), text: key };
    const last = words[len - 1];
    if (last.length > 3 && last.endsWith('s')) {
      const singular = [...words.slice(0, -1), last.slice(0, -1)].join(' ');
      if (lex.has(singular)) return { len, lex: lex.get(singular), text: key };
    }
  }
  return null;
}

function wordWithin(tokens, from, reach, lexicon) {
  for (let j = from; j < Math.min(tokens.length, from + reach); j++) {
    if (matchAt(tokens, j, lexicon)?.lex.word) return true;
  }
  return false;
}

// Splits the text into matched words with the modifiers in front of them.
function scan(text, vocab) {
  const lexicon = lexiconOf(vocab);
  const tokens = tokenize(text);
  const terms = [];
  const unknown = [];
  let mod = { factor: 1, negate: false, cut: false, words: [], age: 0 };
  const fresh = () => ({ factor: 1, negate: false, cut: false, words: [], age: 0 });
  let lastNegated = false;
  let i = 0;
  while (i < tokens.length) {
    const m = matchAt(tokens, i, lexicon);
    if (!m) {
      const token = tokens[i];
      if (NEGATION_CONTINUES.has(token) && lastNegated) {
        mod = { ...fresh(), negate: true, words: [token] };
      } else {
        if (!STOP_WORDS.has(token) && !/^\d+$/.test(token) && !unknown.includes(token)) unknown.push(token);
        if (mod.words.length && ++mod.age > MODIFIER_REACH) mod = fresh();
      }
      i++;
      continue;
    }
    const { lex } = m;
    const isModifier = lex.intensifier !== undefined || lex.cut || lex.negation;
    if (isModifier && (!lex.word || wordWithin(tokens, i + m.len, MODIFIER_REACH, lexicon))) {
      if (lex.negation) mod.negate = true;
      else if (lex.cut) mod.cut = true;
      else mod.factor *= lex.intensifier;
      mod.words.push(m.text);
      mod.age = 0;
    } else if (lex.word) {
      terms.push({ entry: lex.word, text: [...mod.words, m.text].join(' '), factor: mod.factor, negate: mod.negate, cut: mod.cut });
      lastNegated = mod.negate;
      mod = fresh();
    }
    i += m.len;
  }
  return { terms, unknown };
}

const firstOf = (ids, list) => (ids ?? []).map((id) => list.find((s) => s.id === id)).find(Boolean) ?? null;

function strength(factor) {
  if (factor >= 1.3) return ' (strong)';
  if (factor <= 0.75) return ' (light)';
  return '';
}

function eqWords(eq, sign = 1) {
  const names = { bass: 'low end', mid: 'mids', treble: 'treble' };
  return Object.entries(eq ?? {}).map(([k, v]) => `${v * sign > 0 ? 'more' : 'less'} ${names[k]}`);
}

// Parses a description against the vocabulary and the current pedal's style
// templates. Returns what was understood; no recipe yet (see recipeFromDescription).
// {
//   genre: id | null (named in the text), genreHints: { id: score },
//   playingStyle: id | null, tones: [{ id, factor }],
//   wants: [{ kind, factor }] (effect kinds from vocab.effects, in the order named),
//   avoid: [categories], eq: { bass, mid, treble } (moves applied to knobs),
//   adjust: { PARAM: fraction }, drive: 0-1 | null,
//   presets: ["Sounds like" presets named, see withPresets],
//   songs: [songs and bands named, see withSongs in js/song-tones.js],
//   profile: the shared tone profile (see toProfile),
//   understood: [{ phrase, meaning }], notes: [text], unknown: [words not understood]
// }
export function describeTone(text, vocab, styles) {
  const { terms, unknown } = scan(text, vocab);
  const out = {
    genre: null, genreHints: {}, playingStyle: null, tones: [], wants: [], presets: [], songs: [],
    avoid: new Set(), eq: { bass: 0, mid: 0, treble: 0 }, profileEq: { bass: 0, mid: 0, treble: 0 },
    adjust: {}, drive: null, understood: [], notes: [], unknown,
  };

  const avoidKinds = new Set();
  const apply = (entry, factor, sign, meaning) => {
    factor *= entry.intensity ?? 1;
    if (entry.genre) {
      const genre = firstOf(entry.genre, styles.genres);
      if (!genre) meaning.push('no matching genre for this pedal');
      else if (!out.genre || out.genre === genre.id) {
        out.genre = genre.id;
        meaning.push(`genre ${genre.label}`);
      } else {
        meaning.push(`${genre.label} (the genre is already ${styles.genres.find((g) => g.id === out.genre).label})`);
      }
    }
    for (const id of entry.hint ?? []) {
      if (styles.genres.some((g) => g.id === id)) out.genreHints[id] = (out.genreHints[id] ?? 0) + 1;
    }
    if (entry.playingStyle) {
      const style = firstOf(entry.playingStyle, styles.playingStyles);
      if (!style) meaning.push('no matching playing style for this pedal');
      else if (!out.playingStyle || out.playingStyle === style.id) {
        out.playingStyle = style.id;
        meaning.push(`playing style ${style.label}`);
      } else {
        meaning.push(`${style.label} (the playing style is already ${styles.playingStyles.find((p) => p.id === out.playingStyle).label})`);
      }
    }
    let toneUsed = false;
    if (entry.tone) {
      const tone = firstOf(entry.tone, styles.tones);
      if (tone) {
        toneUsed = true;
        const seen = out.tones.find((t) => t.id === tone.id);
        if (seen) seen.factor = Math.max(seen.factor, factor);
        else out.tones.push({ id: tone.id, factor });
        meaning.push(`tone ${tone.label}${strength(factor)}`);
      }
    }
    if (entry.eq) {
      for (const [band, v] of Object.entries(entry.eq)) {
        out.profileEq[band] += v * sign * factor;
        if (!toneUsed) out.eq[band] += v * sign * factor;
      }
      if (!toneUsed) meaning.push(...eqWords(entry.eq, sign).map((w) => w + strength(factor)));
    }
    for (const kind of entry.effects ?? []) {
      if (!vocab.effects[kind]) throw new Error(`unknown effect kind in tone words: ${kind}`);
      const seen = out.wants.find((w) => w.kind === kind);
      if (seen) seen.factor = Math.max(seen.factor, factor);
      else out.wants.push({ kind, factor });
      meaning.push(`add ${vocab.effects[kind].label}${strength(factor)}`);
    }
    // A song or band (js/song-tones.js): its own Describe words, applied in turn.
    if (entry.song) {
      if (!out.songs.includes(entry.song)) out.songs.push(entry.song);
      for (const sub of scan(entry.song.words, vocab).terms) {
        const subMeaning = [];
        apply(sub.entry, sub.factor, 1, subMeaning);
        meaning.push(sub.entry.label ? `${sub.entry.label} (${subMeaning.join(', ')})` : subMeaning.join(', '));
      }
    }
    if (entry.preset) {
      if (!out.presets.includes(entry.preset)) out.presets.push(entry.preset);
      meaning.push(`sounds like preset "${entry.preset.name}" (inspired by ${entry.preset.inspiredBy})`);
    }
    if (entry.drive !== undefined) out.drive = clamp(Math.max(out.drive ?? 0, entry.drive * factor), 0, 1);
    for (const [param, v] of Object.entries(entry.adjust ?? {})) out.adjust[param] = (out.adjust[param] ?? 0) + v;
    if (entry.avoid?.length) {
      for (const c of entry.avoid) out.avoid.add(c);
      meaning.push(`no ${entry.avoid.join(' or ').toLowerCase()}`);
    }
  };

  for (const term of terms) {
    const { entry } = term;
    const meaning = [];
    if (term.negate) {
      for (const k of entry.effects ?? []) avoidKinds.add(k);
      if (entry.opposite) apply(entry.opposite, 1, 1, meaning);
      else if (entry.signed) apply(entry, term.factor, -1, meaning);
      else if (entry.effects) {
        const categories = [...new Set(entry.effects.flatMap((k) => vocab.effects[k].category))];
        for (const c of categories) out.avoid.add(c);
        meaning.push(`no ${categories.join(' or ').toLowerCase()}`);
      } else {
        out.notes.push(`"${term.text}" was skipped (I only understand "no" before effects and a few sound words).`);
        continue;
      }
    } else if (term.cut) {
      apply(entry, entry.signed ? term.factor : term.factor * 0.5, entry.signed ? -1 : 1, meaning);
    } else {
      apply(entry, term.factor, 1, meaning);
    }
    const text = meaning.join(', ') || 'already covered';
    out.understood.push({ phrase: term.text, meaning: entry.label ? `${entry.label}: ${text}` : text });
  }

  // "No reverb" beats a reverb that another word ("spacey") brought in. Other
  // effects of an avoided category still count: "no chorus, phaser" keeps the phaser.
  out.wants = out.wants.filter((w) => !avoidKinds.has(w.kind));
  // A plain "delay" or "reverb" gives way to a more specific one ("dub" + "lots of echo"
  // is one tape echo, with the bigger amount).
  out.wants = out.wants.filter((w) => {
    const spec = vocab.effects[w.kind];
    if (!spec.generic) return true;
    const specific = out.wants.find((o) => !vocab.effects[o.kind].generic &&
      vocab.effects[o.kind].category.some((c) => spec.category.includes(c)));
    if (specific) specific.factor = Math.max(specific.factor, w.factor);
    return !specific;
  });
  if (out.avoid.has('DRIVE')) out.drive = 0;
  const result = { ...out, avoid: [...out.avoid] };
  result.profile = toProfile(result, vocab);
  return result;
}

// The shared "tone profile" (same shape the audio-clip matcher uses):
// { bass, mid, treble: -1..1; drive: 0..1; driveType; compression: 0..1;
//   modulation: { type, rate, depth }; delay: { timeMs, repeat, mix }; reverb: { decay, mix };
//   octave: 'down' | 'up'; synth: true; envelopeFilter: true }. Fields that the text says nothing about are left out.
export function toProfile(parsed, vocab) {
  const profile = {};
  for (const band of ['bass', 'mid', 'treble']) {
    const v = parsed.profileEq?.[band] ?? parsed.eq?.[band] ?? 0;
    if (v) profile[band] = Number(clamp(v, -1, 1).toFixed(2));
  }
  if (parsed.drive !== null && parsed.drive !== undefined) profile.drive = Number(parsed.drive.toFixed(2));
  const level = (kind, param, factor) => clamp((vocab.effects[kind].values?.[param] ?? 0.5) * factor, 0, 1);
  for (const { kind, factor } of parsed.wants) {
    if (['fuzz', 'octave-fuzz'].includes(kind)) profile.driveType ??= 'fuzz';
    if (kind === 'distortion') profile.driveType ??= 'distortion';
    if (kind === 'overdrive') profile.driveType ??= 'overdrive';
    if (kind === 'compressor') profile.compression = Number(clamp(0.6 * factor, 0, 1).toFixed(2));
    if (['chorus', 'flanger', 'phaser', 'tremolo', 'vibe'].includes(kind) && !profile.modulation) {
      profile.modulation = { type: kind, rate: Number(level(kind, 'RATE', 1).toFixed(2)), depth: Number(level(kind, 'DEPTH', factor).toFixed(2)) };
    }
    if (vocab.effects[kind].category.includes('DELAY') && !profile.delay) {
      profile.delay = { timeMs: vocab.effects[kind].abs?.TIME ?? 400, repeat: Number(level(kind, 'REPEAT', factor).toFixed(2)), mix: Number(level(kind, 'MIX', factor).toFixed(2)) };
    }
    if (vocab.effects[kind].category.includes('REVERB') && !profile.reverb) {
      profile.reverb = { decay: Number(level(kind, 'DECAY', factor).toFixed(2)), mix: Number(level(kind, 'MIX', factor).toFixed(2)) };
    }
    if (kind === 'octave-down') profile.octave = 'down';
    if (kind === 'octave-up') profile.octave = 'up';
    if (kind === 'synth') profile.synth = true;
    if (kind === 'envelope-filter') profile.envelopeFilter = true;
  }
  return profile;
}

// Settings for an effect the description asked for.
function wantedValues(effect, spec, factor, drive, cap) {
  const values = {};
  for (const param of effect.params) {
    const name = param.name;
    if (param.type === 'list') {
      const want = spec.set?.[name];
      const hit = param.values.find((v) => String(v) === String(want));
      if (hit !== undefined) values[name] = hit;
      continue;
    }
    if (spec.abs?.[name] !== undefined) {
      values[name] = clamp(spec.abs[name], param.min, param.max);
    } else if (GAIN_PARAMS.includes(name) && spec.drive !== undefined) {
      const p = cappedParam(param, cap);
      const amount = clamp(drive ?? spec.drive * factor, 0, 1);
      values[name] = p.min + (p.max - p.min) * amount;
    } else if (spec.values?.[name] === undefined && name === 'VOL') {
      // Same level the style templates use, rather than the middle of the range.
      values[name] = param.min + (param.max - param.min) * UNITY_VOL;
    } else if (spec.values?.[name] !== undefined) {
      let level = spec.values[name];
      // Softened, so "a hint of reverb" is still audible and "lots of" doesn't max out.
      const k = factor ** INTENSITY_CURVE;
      if (WET_PARAMS.has(name)) level = clamp(level * k, 0, 1);
      if (DRY_PARAMS.has(name)) level = clamp(1 - (1 - level) * k, 0, 1);
      values[name] = param.min + (param.max - param.min) * level;
    }
  }
  return values;
}

function effectsOfKind(effects, spec, usable) {
  return effects.filter((e) => usable(e) && spec.category.includes(e.category) &&
    (spec.ids ? spec.ids.includes(e.id) : spec.match.some((m) => e.id.includes(m))));
}

// The genre to build on: the one named, else the best fit for the words
// (ties broken by the seed), else one of vocab.defaultGenres.
function chooseGenre(parsed, styles, vocab, rng) {
  if (parsed.genre) return { genre: styles.genres.find((g) => g.id === parsed.genre), how: 'named' };
  const scores = Object.entries(parsed.genreHints);
  if (scores.length) {
    const best = Math.max(...scores.map(([, s]) => s));
    const ids = scores.filter(([, s]) => s === best).map(([id]) => id);
    const id = rng.pick(ids);
    return { genre: styles.genres.find((g) => g.id === id), how: 'fits' };
  }
  const defaults = (vocab.defaultGenres ?? []).filter((id) => styles.genres.some((g) => g.id === id));
  const id = defaults.length ? rng.pick(defaults) : rng.pick(styles.genres).id;
  return { genre: styles.genres.find((g) => g.id === id), how: 'default' };
}

const SHORT_TEXT = 40;
const ABS_VARIATION = 0.05;

// A recipe from a description.
// effects/styles: the current pedal's data. vocab: data/tone-words.json, with the
// pedal's "Sounds like" presets added by withPresets (optional).
// options: { pedal, includePedal, installedAddons, weights, gainCap, variation } as in generator.js.
// Returns { recipe, description }, where description is describeTone's result plus
// genre (id used), genreHow ('named' | 'fits' | 'default') and the notes about effects
// that this pedal doesn't have or that didn't fit.
export function recipeFromDescription(effects, styles, vocab, seed, text, options = {}) {
  const pedal = options.pedal ?? DEFAULT_PEDAL;
  const cap = options.gainCap === undefined ? GAIN_CAP : options.gainCap;
  const parsed = describeTone(text, vocab, styles);
  const notes = [...parsed.notes];
  const byId = new Map(effects.map((e) => [e.id, e]));
  const installed = new Set(options.installedAddons ?? []);
  const avoid = new Set(parsed.avoid);
  const usable = (e) => categoryRank(e.category, pedal) !== -1 && (!e.addon || installed.has(e.id)) &&
    (options.includePedal || e.category !== 'PEDAL');
  // Leaves out template choices in avoided categories, and ones that can't be used here.
  const keep = (choice) => {
    const e = byId.get(choice.effect);
    return e && usable(e) && !avoid.has(e.category);
  };
  const filterSlots = (slots) => (slots ?? [])
    .map((s) => ({ ...s, choices: s.choices.filter(keep) }))
    .filter((s) => s.choices.length);

  // The genre is picked with its own random stream, so the template draws
  // below use the seed exactly as Style mode would.
  const ownRng = createRng((seed ^ 0x9e3779b9) >>> 0);
  const { genre, how } = chooseGenre(parsed, styles, vocab, ownRng);
  const genreSlots = filterSlots(genre.slots);

  // Effects the text asked for come first, so they always get a place. An
  // asked-for effect takes over a template slot of the same single category
  // ("fuzz" replaces the template's overdrive) instead of adding a second one.
  // Named "Sounds like" presets go first of all, each of their effects with the
  // preset's settings.
  const wanted = [];
  const presetSlots = [];
  const sameCategory = (category) => (s) => !s.kind && !s.preset &&
    s.choices.every((c) => byId.get(c.effect).category === category);
  for (const preset of parsed.presets) {
    for (const { effect: id, values } of preset.slots) {
      const effect = byId.get(id);
      if (!effect || !usable(effect) || avoid.has(effect.category)) {
        notes.push(`The ${effect?.name ?? id} of the "${preset.name}" preset was left out${effect && avoid.has(effect.category) ? ` (no ${effect.category.toLowerCase()})` : ''}.`);
        continue;
      }
      const slot = { preset, choices: [{ effect: effect.id, values }] };
      const at = genreSlots.findIndex(sameCategory(effect.category));
      if (at >= 0) genreSlots[at] = slot;
      else wanted.push(slot);
      presetSlots.push(slot);
    }
  }
  const presetCategories = new Set(presetSlots.map((s) => byId.get(s.choices[0].effect).category));
  for (const want of parsed.wants) {
    const spec = vocab.effects[want.kind];
    const candidates = effectsOfKind(effects, spec, usable);
    if (!candidates.length) {
      notes.push(`This pedal has no ${spec.label} effect${spec.category.includes('PEDAL') ? '' : ' that fits'}, so it was left out.`);
      continue;
    }
    // "big muff fuzz": the preset already is the fuzz.
    if (candidates.every((e) => presetCategories.has(e.category))) {
      const preset = presetSlots.find((s) => candidates.some((e) => e.category === byId.get(s.choices[0].effect).category)).preset;
      notes.push(`The ${spec.label} comes from the "${preset.name}" preset.`);
      continue;
    }
    const slot = {
      kind: want.kind,
      choices: candidates.map((e) => ({ effect: e.id, values: wantedValues(e, spec, want.factor, parsed.drive, cap) })),
    };
    const categories = new Set(candidates.map((e) => e.category));
    const at = categories.size === 1
      ? genreSlots.findIndex((s) => !s.kind && !s.preset && s.choices.every((c) => categories.has(byId.get(c.effect).category)))
      : -1;
    if (at >= 0) genreSlots[at] = slot;
    else wanted.push(slot);
  }

  // All tone words become one modifier: their template moves (scaled by
  // "very" / "a little"), plus EQ moves from words without a template.
  const adjust = {};
  const set = {};
  const add = [];
  const move = (param, v) => { adjust[param] = (adjust[param] ?? 0) + v; };
  for (const { id, factor } of parsed.tones) {
    const tone = styles.tones.find((t) => t.id === id);
    for (const [param, v] of Object.entries(tone.adjust ?? {})) move(param, v * factor);
    Object.assign(set, tone.set);
    add.push(...(tone.add ?? []));
  }
  for (const [band, amount] of Object.entries(parsed.eq)) {
    for (const [param, per] of Object.entries(EQ_PARAMS[band])) if (amount) move(param, amount * per);
  }
  for (const [param, v] of Object.entries(parsed.adjust)) move(param, v);
  for (const param of Object.keys(adjust)) adjust[param] = clamp(adjust[param], -MAX_ADJUST, MAX_ADJUST);

  const customStyles = {
    genres: [{ id: genre.id, label: genre.label, slots: [...wanted, ...genreSlots] }],
    playingStyles: styles.playingStyles.map((p) => ({ ...p, add: filterSlots(p.add) })),
    tones: [{ id: 'described', label: '', adjust, set, add: filterSlots(add) }],
  };
  const recipe = generateFromStyle(effects, customStyles, seed,
    { genre: genre.id, playingStyle: parsed.playingStyle ?? '', tone: 'described' },
    { pedal, weights: options.weights, lean: options.lean, gainCap: cap, variation: options.variation });

  const asked = [...wanted, ...genreSlots].filter((s) => s.kind);

  // How hard the description says to drive ("a touch of grit", "very fuzzy")
  // also sets the drive effects the templates brought in. The gain cap still applies.
  if (parsed.drive) {
    for (const slot of recipe.slots) {
      if (slot.category !== 'DRIVE' || asked.some((s) => s.choices.some((c) => c.effect === slot.effectId))) continue;
      const effect = byId.get(slot.effectId);
      for (const param of effect.params) {
        if (!GAIN_PARAMS.includes(param.name) || param.type !== 'range') continue;
        const p = cappedParam(param, cap);
        const amount = clamp(parsed.drive + (ownRng.next() * 2 - 1) * ABS_VARIATION, 0, 1);
        slot.values[param.name] = snapToGrid(param, p.min + (p.max - p.min) * amount);
      }
    }
  }

  // Exact settings (delay TIME) get their small variation from the value itself:
  // the generator's variation is a share of the whole range, which for a
  // 1-4000 ms knob would turn a 110 ms slapback into anything up to 310 ms.
  for (const slot of recipe.slots) {
    const from = asked.find((s) => s.choices.some((c) => c.effect === slot.effectId));
    const abs = from && vocab.effects[from.kind].abs;
    if (!abs) continue;
    const effect = byId.get(slot.effectId);
    const values = { ...slot.values };
    for (const param of effect.params) {
      if (abs[param.name] === undefined || param.type !== 'range') continue;
      const v = abs[param.name] * (1 + (ownRng.next() * 2 - 1) * ABS_VARIATION);
      values[param.name] = snapToGrid(param, clamp(v, param.min, param.max));
    }
    slot.values = linkValues(effect, values);
  }

  // A preset's effects keep the preset's settings: no template moves or
  // variation. Gain-type knobs still stop at the cap, as in every generated recipe.
  for (const slot of recipe.slots) {
    const from = presetSlots.find((s) => s.choices[0].effect === slot.effectId);
    if (!from) continue;
    const effect = byId.get(slot.effectId);
    const values = {};
    for (const param of effect.params) {
      const p = cappedParam(param, cap);
      const v = from.choices[0].values[param.name];
      if (param.type === 'range') values[param.name] = snapToGrid(param, clamp(v, p.min, p.max));
      else values[param.name] = p.values.includes(v) ? v : (p.values.filter((x) => Number(x) <= cap).at(-1) ?? p.values[0]);
    }
    slot.values = linkValues(effect, values);
  }

  // An asked-for effect can still miss out when the chain is full.
  const used = new Set(recipe.slots.map((s) => s.effectId));
  for (const slot of asked) {
    if (!slot.choices.some((c) => used.has(c.effect))) {
      notes.push(`No room left for the ${vocab.effects[slot.kind].label} (the pedal takes ${pedal.maxOtherEffects} effects).`);
    }
  }
  for (const slot of presetSlots) {
    if (!used.has(slot.choices[0].effect)) {
      notes.push(`No room left for the ${byId.get(slot.choices[0].effect).name} of the "${slot.preset.name}" preset.`);
    }
  }

  const playingStyle = styles.playingStyles.find((p) => p.id === parsed.playingStyle);
  const short = text.trim().length > SHORT_TEXT ? `${text.trim().slice(0, SHORT_TEXT - 1)}…` : text.trim();
  recipe.style = {
    genre: genre.id,
    playingStyle: parsed.playingStyle ?? '',
    tone: '',
    label: `"${short}" (${[genre, playingStyle].filter(Boolean).map((s) => s.label).join(', ')})`,
    description: text.trim(),
  };
  return { recipe, description: { ...parsed, genre: genre.id, genreHow: how, notes } };
}
