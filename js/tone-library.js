// "Tone library": researched tones (tones/<id>.json, TONE_RULES.md). The build
// script puts the ones that passed review into data/tone-library.json, which the
// app shows. Pure functions, no DOM; scripts/check-tone.mjs uses them too.

import { validateChain } from './rules.js';
import { PATCH_NAME_LENGTH, NOTES_LENGTH } from './favourites.js';

export const KINDS = { genre: 'Genres', 'use-case': 'Use cases' };
export const LABELS = ['CONFIRMED', 'DISPUTED', 'MY GUESS'];
export const STATUSES = ['UNTESTED', 'TESTED'];
export const SOURCE_TYPES = ['interview', 'rig rundown', 'engineer', 'article', 'reference'];
// At least one source must be someone who was there.
export const FIRST_HAND = ['interview', 'rig rundown', 'engineer'];
export const PASS_SCORE = 8;
export const MAX_ATTEMPTS = 3;
// Two tones with the same effects closer than this (0 = same settings, 1 = the
// other end of every knob) count as the same tone.
export const MIN_DISTANCE = 0.12;

// [{ group, tones }] in KINDS order, empty groups left out.
export function groupTones(tones) {
  return Object.entries(KINDS)
    .map(([kind, group]) => ({ group, tones: tones.filter((t) => t.kind === kind) }))
    .filter((g) => g.tones.length);
}

// The tone as a recipe for the recipe card, share links and favourites.
export function toneToRecipe(tone, effectsById, pedal) {
  return {
    pedal: pedal.id,
    seed: null,
    tone: tone.id,
    style: { label: tone.name },
    patchName: tone.patchName,
    notes: tone.note,
    slots: tone.slots.map((s) => {
      const effect = effectsById.get(s.effect);
      if (!effect) throw new RangeError(`tone ${tone.id}: unknown effect ${s.effect}`);
      return { effectId: effect.id, name: effect.name, category: effect.category, values: { ...s.values }, locked: false };
    }),
  };
}

// "100 Hz" and "1.5 kHz" as Hz; other text as null.
export function hertz(text) {
  const m = /^(\d+(?:\.\d+)?) (k?)Hz$/.exec(text);
  return m ? Number(m[1]) * (m[2] ? 1000 : 1) : null;
}

// Is the value allowed by the PDF's range (data/effects.json)?
export function fitsPdf(param, value) {
  if (param.type === 'list') return param.values.includes(value);
  if (param.type === 'range') return typeof value === 'number' && value >= param.min && value <= param.max;
  // 'ends': the PDF prints only the two ends of the scale.
  if (value === param.from || value === param.to || param.also?.includes(value)) return true;
  const hz = typeof value === 'string' ? hertz(value) : null;
  if (hz !== null && hertz(param.from) !== null) return hz >= hertz(param.from) && hz <= hertz(param.to);
  // OFF – 100 is a number scale with OFF at its low end.
  return param.from === 'OFF' && typeof value === 'number' && value >= 0 && value <= param.to;
}

function passed(review) {
  const s = review?.scores ?? {};
  return review?.result === 'PASS' && ['accuracy', 'specificity', 'usefulness'].every((k) => s[k] >= PASS_SCORE);
}
export { passed as reviewPassed };

// Problems with a tone file. pdfById: effects of data/effects.json (Zoom's PDF);
// effectsById: the app's effects, with the knob steps read from the pedal.
export function checkTone(tone, pdfById, effectsById, pedal) {
  const errors = [];
  const bad = (text) => errors.push(`${tone.id}: ${text}`);
  const filled = (x) => typeof x === 'string' && x.trim().length > 0;
  for (const key of ['id', 'name', 'goal', 'patchName', 'note', 'myBass']) if (!filled(tone[key])) bad(`missing ${key}`);
  if (!KINDS[tone.kind]) bad(`unknown kind ${tone.kind}`);
  if (!STATUSES.includes(tone.status)) bad('status must be UNTESTED or TESTED');
  if (!/^[A-Za-z0-9 !%&'+,\-.=_]+$/.test(tone.patchName ?? '') || tone.patchName.length > PATCH_NAME_LENGTH) {
    bad(`patchName must be at most ${PATCH_NAME_LENGTH} characters the pedal can show`);
  }
  if ((tone.note ?? '').length > NOTES_LENGTH) bad(`note is longer than ${NOTES_LENGTH} characters`);

  if ((tone.references ?? []).length < 2) bad('needs 2 reference songs');
  for (const r of tone.references ?? []) if (!filled(r.song) || !filled(r.artist) || !filled(r.player)) bad('a reference needs song, artist and player');
  const sources = tone.sources ?? [];
  if (sources.length < 3) bad('needs at least 3 sources');
  if (new Set(sources.map((s) => s.url)).size !== sources.length) bad('the same source is listed twice');
  for (const s of sources) {
    if (!/^https?:\/\//.test(s.url ?? '') || !filled(s.title)) bad(`source ${s.n} needs url and title`);
    if (!SOURCE_TYPES.includes(s.type)) bad(`source ${s.n}: unknown type ${s.type}`);
    if (!filled(s.opened)) bad(`source ${s.n} was not marked as opened`);
  }
  if (!sources.some((s) => FIRST_HAND.includes(s.type))) bad('needs an interview, rig rundown or engineer\'s account');
  if (!(tone.claims ?? []).length) bad('needs claims');
  for (const c of tone.claims ?? []) {
    if (!LABELS.includes(c.label)) bad(`unknown claim label ${c.label}`);
    if (c.label !== 'MY GUESS' && !(c.sources ?? []).length) bad(`"${c.text}" is ${c.label} but has no source`);
    for (const n of c.sources ?? []) if (!sources.some((s) => s.n === n)) bad(`"${c.text}" points to a missing source ${n}`);
  }

  const slots = tone.slots ?? [];
  if (!slots.length) bad('has no effects');
  slots.forEach((slot, i) => {
    const where = `slot ${i + 1} ${slot.effect}`;
    if (!filled(slot.why)) bad(`${where}: no reason given`);
    const effect = pdfById.get(slot.effect);
    if (!effect) return bad(`${where}: not in data/effects.json`);
    const names = effect.params.map((p) => p.name);
    for (const name of Object.keys(slot.values ?? {})) if (!names.includes(name)) bad(`${where}: no knob ${name}`);
    for (const p of effect.params) {
      const value = slot.values?.[p.name];
      if (value === undefined) bad(`${where}: ${p.name} is not set`);
      else if (!fitsPdf(p, value)) bad(`${where}: ${p.name} ${value} is outside ${p.pdf}`);
    }
  });
  // Any order: on the pedal the chain is free (manual p. 39).
  if (slots.every((s) => effectsById.has(s.effect))) {
    const chain = slots.map((s) => ({ effectId: s.effect, values: s.values ?? {} }));
    for (const e of validateChain(chain, effectsById, pedal, { checkOrder: false })) bad(`on the pedal: ${e}`);
    for (const key of ['tooMuddy', 'tooThin']) {
      const t = tone[key];
      const slot = slots[(t?.slot ?? 0) - 1];
      if (!filled(t?.text) || !slot) { bad(`${key} needs text, slot, knob and value`); continue; }
      if (t.value === slot.values[t.knob]) bad(`${key} doesn't change anything`);
      const changed = chain.map((s, i) => (i === t.slot - 1 ? { ...s, values: { ...s.values, [t.knob]: t.value } } : s));
      if (!(t.knob in slot.values) || validateChain(changed, effectsById, pedal, { checkOrder: false }).length) bad(`${key}: ${t.knob} ${t.value} is not possible`);
    }
  }
  if (!(tone.play ?? []).length) bad('needs playing tips');
  if (!['low', 'medium', 'high'].includes(tone.overflow?.risk) || !filled(tone.overflow?.note)) bad('needs an overflow risk and note');
  return errors;
}

// How far apart two tones with the same effects are, 0–1 (average over the
// knobs); null when their effects differ. Volume knobs don't count.
export function toneDistance(a, b, effectsById) {
  const ids = (t) => t.slots.map((s) => s.effect).sort().join();
  if (ids(a) !== ids(b)) return null;
  const parts = [];
  for (const slot of a.slots) {
    const other = b.slots.find((s) => s.effect === slot.effect);
    for (const p of effectsById.get(slot.effect).params) {
      if (['VOL', 'OUTPUT'].includes(p.name)) continue;
      const [x, y] = [slot.values[p.name], other.values[p.name]];
      if (p.type === 'range') parts.push(Math.abs(x - y) / (p.max - p.min));
      else if (p.values.length > 6) parts.push(Math.abs(p.values.indexOf(x) - p.values.indexOf(y)) / (p.values.length - 1));
      else parts.push(x === y ? 0 : 1);
    }
  }
  return parts.reduce((s, x) => s + x, 0) / parts.length;
}

// Pairs of tones that are too alike: [{ a, b, distance }].
export function tooClose(tones, effectsById) {
  const pairs = [];
  tones.forEach((a, i) => tones.slice(i + 1).forEach((b) => {
    const distance = toneDistance(a, b, effectsById);
    if (distance !== null && distance < MIN_DISTANCE) pairs.push({ a: a.id, b: b.id, distance });
  }));
  return pairs;
}
