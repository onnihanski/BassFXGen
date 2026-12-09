// "Tone of a song" (#122): songs and bands that Describe mode recognises
// (data/song-tones.json). Pure functions, no DOM, no network.
//
// Each entry carries Describe words ("cliff burton distortion wah"), so the
// recipe comes from recipeFromDescription with the usual rules and gain cap.
// Describe gets the entries as vocabulary through withSongs (js/describe.js);
// suggestSongs offers matches while the player is still typing.

import { tokenize } from './describe.js';
import { PEDALS } from './pedals.js';

// How sure an entry is, as shown in the app.
export const MATCH_LABELS = {
  documented: 'Documented',
  'commonly-cited': 'Commonly cited',
  rough: "Player's usual sound",
};

export const MATCH_HINTS = {
  documented: 'The source says this song used this kind of effect. The knob settings are ours.',
  'commonly-cited': 'This is how articles about the sound describe it. A starting point, not the rig.',
  rough: "Built from how the player usually sounds, not from this song's rig.",
};

// "My Girl · The Temptations", "Black Sabbath".
export function entryLabel(entry) {
  return entry.song ? `${entry.song} · ${entry.artist}` : entry.name;
}

const phrase = (text) => tokenize(text).join(' ');

// The artist as typed: "The Temptations" also matches "temptations".
function artistForms(artist) {
  const full = phrase(artist);
  const forms = [full];
  if (full.startsWith('the ')) forms.push(full.slice(4));
  return forms;
}

// Every phrase that names the entry. A song: its title (unless alone is false)
// and aliases, each also with the artist before or after it, or with "by".
// A band or player: its name and aliases.
export function phrasesFor(entry) {
  const out = new Set();
  if (entry.song) {
    const titles = [entry.song, ...(entry.aliases ?? [])].map(phrase).filter(Boolean);
    for (const title of titles) {
      if (entry.alone !== false) out.add(title);
      for (const artist of artistForms(entry.artist)) {
        out.add(`${title} ${artist}`);
        out.add(`${artist} ${title}`);
        out.add(`${title} by ${artist}`);
      }
    }
  } else {
    for (const name of [entry.name, ...(entry.aliases ?? [])]) {
      const p = phrase(name);
      if (p) out.add(p);
    }
  }
  return [...out];
}

// The songs and bands for one pedal (profile or id): [{ ...entry, kind: 'song' | 'artist' }].
export function songsFor(data, pedal) {
  const id = typeof pedal === 'string' ? pedal : pedal?.id;
  // A pedal that borrows another pedal's templates (MS-60B+ from the B2) gets its songs too.
  const from = PEDALS[id]?.borrowsFrom;
  const forPedal = (e) => !e.pedals || e.pedals.includes(id) || (from && e.pedals.includes(from));
  return [
    ...(data?.songs ?? []).filter(forPedal).map((e) => ({ ...e, kind: 'song' })),
    ...(data?.artists ?? []).filter(forPedal).map((e) => ({ ...e, kind: 'artist' })),
  ];
}

// The text that picks this entry in Describe: "Blue Monday by New Order".
export function entryQuery(entry) {
  return entry.song ? `${entry.song} by ${entry.artist}` : entry.name;
}

// Small edit distance, for typos in the last (still being typed) word.
function closeEnough(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

// Songs and bands that the text seems to be about, best first, at most `limit`.
// Every word of the query has to fit a word of the title, artist or player
// (the last one may still be half typed), so "blue mon" finds Blue Monday and
// "warm chorus" finds nothing. Entries the text already names in full are left out.
export function suggestSongs(text, entries, limit = 4) {
  const query = tokenize(text);
  if (!query.length || query.join('').length < 3) return [];
  const full = ` ${query.join(' ')} `;
  const scored = [];
  for (const entry of entries) {
    if (phrasesFor(entry).some((p) => full.includes(` ${p} `))) continue;
    const titleWords = tokenize(entry.song ?? entry.name);
    const words = [...new Set([...titleWords, ...tokenize(entry.artist ?? ''), ...tokenize(entry.player ?? ''),
      ...(entry.aliases ?? []).flatMap(tokenize)])];
    let score = 0;
    let ok = true;
    query.forEach((q, i) => {
      const last = i === query.length - 1;
      if (words.includes(q)) score += titleWords.includes(q) ? 3 : 2;
      else if (last && q.length >= 2 && words.some((w) => w.startsWith(q))) score += 1;
      else if (q.length >= 4 && words.some((w) => closeEnough(q, w))) score += 1;
      else ok = false;
    });
    if (ok && score) scored.push({ entry, score });
  }
  const rank = (e) => (e.kind === 'song' ? 0 : 1);
  scored.sort((a, b) => b.score - a.score || rank(a.entry) - rank(b.entry) ||
    entryLabel(a.entry).localeCompare(entryLabel(b.entry)));
  return scored.slice(0, limit).map((s) => s.entry);
}

// The Describe vocabulary plus these songs and bands: each becomes a word whose
// meaning is its own Describe words (see describeTone). Cached per vocabulary
// and list, like withPresets.
const withSongsCache = new WeakMap();
export function withSongs(vocab, entries) {
  if (!vocab || !entries?.length) return vocab;
  let byEntries = withSongsCache.get(vocab);
  if (!byEntries) withSongsCache.set(vocab, byEntries = new WeakMap());
  if (!byEntries.has(entries)) {
    const words = entries.map((entry) => ({ phrases: phrasesFor(entry), label: entryLabel(entry), song: entry }));
    byEntries.set(entries, { ...vocab, words: [...vocab.words, ...words] });
  }
  return byEntries.get(entries);
}
