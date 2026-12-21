// "Tones" section: finding, adjusting and comparing researched tones
// (data/tone-library.json). Pure functions, no DOM; tone-library-ui.js draws them.

import { toneToRecipe } from './tone-library.js';

// The three versions of a tone: as researched, or with one of its two tweaks.
export const VERSIONS = { base: 'As researched', tooMuddy: 'Too muddy', tooThin: 'Too thin' };

// Lower case, no accents, "hip-hop" and "hip hop" alike.
export function searchKey(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function playersOf(tone) {
  return [...new Set(tone.references.map((r) => r.player))];
}

// The players in the library, A–Z: [{ player, count }].
export function playerMenu(tones) {
  return countMenu(tones, playersOf).map(({ value, count }) => ({ player: value, count }));
}

// The effects the tones use, by name: [{ id, name, count }].
export function effectMenu(tones, effectsById) {
  return countMenu(tones, (t) => t.slots.map((s) => s.effect))
    .map(({ value, count }) => ({ id: value, name: effectsById.get(value)?.name ?? value, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function countMenu(tones, valuesOf) {
  const counts = new Map();
  for (const tone of tones) for (const v of new Set(valuesOf(tone))) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
}

// Everything a search looks at, best place first.
function searchFields(tone, effectsById) {
  return [
    searchKey(tone.name),
    searchKey(tone.references.map((r) => `${r.player} ${r.artist} ${r.song}`).join(' ')),
    searchKey(tone.slots.map((s) => effectsById.get(s.effect)?.name ?? s.effect).join(' ')),
    searchKey(`${tone.goal} ${tone.id} ${tone.patchName} ${tone.play.join(' ')}`),
  ];
}

// filter: { text, kind, player, effect, played: '' | 'yes' | 'no' }.
// isPlayed(tone) -> true once it has been tried on a pedal.
// Every search word must be found somewhere; tones that match in the name come first.
export function filterTones(tones, filter = {}, effectsById = new Map(), isPlayed = () => false) {
  const words = searchKey(filter.text).split(' ').filter(Boolean);
  const found = [];
  tones.forEach((tone, index) => {
    if (filter.kind && tone.kind !== filter.kind) return;
    if (filter.player && !playersOf(tone).includes(filter.player)) return;
    if (filter.effect && !tone.slots.some((s) => s.effect === filter.effect)) return;
    if (filter.played && isPlayed(tone) !== (filter.played === 'yes')) return;
    let score = 0;
    if (words.length) {
      const fields = searchFields(tone, effectsById);
      for (const word of words) {
        const at = fields.findIndex((f) => f.split(' ').some((w) => w.startsWith(word)));
        if (at === -1) return;
        score += at;
      }
    }
    found.push({ tone, score, index });
  });
  return found.sort((a, b) => a.score - b.score || a.index - b.index).map((f) => f.tone);
}

// The tone with one tweak in its settings; 'base' (or an unknown version) is the tone itself.
export function toneVersion(tone, version = 'base') {
  const tweak = version === 'tooMuddy' || version === 'tooThin' ? tone[version] : null;
  if (!tweak) return tone;
  return {
    ...tone,
    slots: tone.slots.map((s, i) => (i === tweak.slot - 1 ? { ...s, values: { ...s.values, [tweak.knob]: tweak.value } } : s)),
  };
}

export function versionRecipe(tone, version, effectsById, pedal) {
  return toneToRecipe(toneVersion(tone, version), effectsById, pedal);
}

// Which version of the tone a recipe is, or null when its settings are its own.
export function versionOf(tone, recipe) {
  const key = (slots, id) => JSON.stringify(slots.map((s) => [s[id], Object.entries(s.values).sort(([a], [b]) => (a < b ? -1 : 1)), Boolean(s.off)]));
  const played = key(recipe.slots, 'effectId');
  return Object.keys(VERSIONS).find((v) => key(toneVersion(tone, v).slots, 'effect') === played) ?? null;
}

// What sets two tones apart. Effects are matched in order by id:
// { shared: [{ effect, knobs: [{ knob, a, b }] }], onlyA: [effect id], onlyB: [effect id] }
// knobs lists only the settings that differ.
export function compareTones(a, b) {
  const rest = [...b.slots];
  const shared = [];
  const onlyA = [];
  for (const slot of a.slots) {
    const i = rest.findIndex((s) => s.effect === slot.effect);
    if (i === -1) {
      onlyA.push(slot.effect);
      continue;
    }
    const [other] = rest.splice(i, 1);
    shared.push({
      effect: slot.effect,
      knobs: Object.keys(slot.values).filter((k) => slot.values[k] !== other.values[k])
        .map((k) => ({ knob: k, a: slot.values[k], b: other.values[k] })),
    });
  }
  return { shared, onlyA, onlyB: rest.map((s) => s.effect) };
}

// A tone's own address: index.html?tone=<id>#v2/... The recipe is in the hash as in
// any share link, so the link still opens the sound if the tone is ever renamed.
export function readToneParam(search) {
  const id = new URLSearchParams(search).get('tone');
  return id && /^[a-z0-9-]{1,60}$/.test(id) ? id : null;
}

export function withToneParam(search, id) {
  const params = new URLSearchParams(search);
  if (id) params.set('tone', id);
  else params.delete('tone');
  return params.size ? `?${params}` : '';
}
