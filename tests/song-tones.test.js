import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { songsFor, phrasesFor, suggestSongs, withSongs, entryLabel, entryQuery, MATCH_LABELS } from '../js/song-tones.js';
import { describeTone, recipeFromDescription, tokenize } from '../js/describe.js';
import { validateChain } from '../js/rules.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const data = read('../data/song-tones.json');
const vocab = read('../data/tone-words.json');
const PEDAL_DATA = Object.values(PEDALS).map((pedal) => ({
  pedal,
  effects: read(`../${pedal.effectsPath}`).effects,
  styles: read(`../${pedal.stylesPath}`),
}));
const ALL = [...data.songs, ...data.artists];
const b2 = songsFor(data, 'b2four');

test('every entry is complete and honest about how sure it is', () => {
  const ids = new Set();
  for (const e of ALL) {
    assert.ok(e.id && !ids.has(e.id), `duplicate or missing id ${e.id}`);
    ids.add(e.id);
    assert.ok(e.song ? e.artist : e.name, `${e.id}: song + artist or name`);
    assert.ok(e.player, `${e.id}: player`);
    assert.ok(MATCH_LABELS[e.match], `${e.id}: match ${e.match}`);
    if (e.match !== 'rough') assert.match(e.source ?? '', /^https:\/\//, `${e.id}: a ${e.match} entry needs a source`);
    assert.ok(e.pedals?.length && e.pedals.every((p) => PEDALS[p]), `${e.id}: pedals`);
  }
});

test('the words of every entry are fully understood by Describe', () => {
  for (const e of ALL) {
    for (const { pedal, styles } of PEDAL_DATA.filter((d) => e.pedals.includes(d.pedal.id))) {
      const parsed = describeTone(e.words, vocab, styles);
      assert.deepEqual(parsed.unknown, [], `${e.id} on ${pedal.id}`);
      assert.ok(parsed.understood.length, `${e.id}: no words understood`);
    }
  }
});

test('song phrases are unique and never take over an existing tone word', () => {
  const vocabPhrases = new Set(vocab.words.flatMap((w) => w.phrases.map((p) => tokenize(p).join(' '))));
  const seen = new Map();
  for (const e of ALL) {
    for (const p of phrasesFor(e)) {
      assert.ok(!vocabPhrases.has(p), `${e.id}: "${p}" is already a tone word`);
      assert.ok(!seen.has(p) || seen.get(p) === e.id, `"${p}" is in both ${seen.get(p)} and ${e.id}`);
      seen.set(p, e.id);
    }
  }
});

test('a common title only matches together with the artist', () => {
  const myGirl = data.songs.find((s) => s.id === 'temptations-my-girl');
  const phrases = phrasesFor(myGirl);
  assert.ok(!phrases.includes('my girl'));
  assert.ok(phrases.includes('my girl by the temptations'));
  assert.ok(phrases.includes('temptations my girl'));
});

test('naming a song in Describe brings in its words and says which song it was', () => {
  const { styles } = PEDAL_DATA[0];
  const parsed = describeTone('Blue Monday by New Order, no reverb', withSongs(vocab, b2), styles);
  assert.deepEqual(parsed.songs.map((s) => s.id), ['new-order-blue-monday']);
  assert.equal(parsed.playingStyle, 'pick');
  assert.ok(parsed.wants.some((w) => w.kind === 'chorus'));
  assert.ok(parsed.avoid.includes('REVERB'));
  assert.deepEqual(parsed.unknown, []);
  assert.match(parsed.understood[0].meaning, /^Blue Monday · New Order: Peter Hook/);
});

test('the query a suggestion puts in the box picks that entry', () => {
  const { styles } = PEDAL_DATA[0];
  const v = withSongs(vocab, b2);
  for (const e of b2) {
    const parsed = describeTone(entryQuery(e), v, styles);
    assert.deepEqual(parsed.songs.map((s) => s.id), [e.id], entryQuery(e));
  }
});

test('every entry gives a valid recipe on its pedals, the same one for the same seed', () => {
  for (const { pedal, effects, styles } of PEDAL_DATA) {
    const entries = songsFor(data, pedal);
    const v = withSongs(vocab, entries);
    for (const e of entries) {
      const { recipe } = recipeFromDescription(effects, styles, v, 7, entryQuery(e), { pedal });
      const errors = validateChain(recipe.slots, new Map(effects.map((x) => [x.id, x])), pedal);
      assert.deepEqual(errors, [], `${e.id} on ${pedal.id}`);
      const again = recipeFromDescription(effects, styles, v, 7, entryQuery(e), { pedal }).recipe;
      assert.deepEqual(again.slots, recipe.slots);
    }
  }
});

test('songsFor keeps each pedal to its own entries', () => {
  const g2 = songsFor(data, 'g2four');
  assert.ok(g2.length > 0 && g2.length < b2.length);
  assert.ok(g2.every((e) => e.pedals.includes('g2four')));
  assert.deepEqual(songsFor(null, 'b2four'), []);
});

test('suggestions follow the words typed so far', () => {
  assert.deepEqual(suggestSongs('blue mon', b2).map(entryLabel), ['Blue Monday · New Order']);
  assert.deepEqual(suggestSongs('sevn nation', b2).map(entryLabel), ['Seven Nation Army · The White Stripes']);
  assert.deepEqual(suggestSongs('warm chorus', b2), []);
  assert.deepEqual(suggestSongs('bl', b2), []);
  assert.ok(suggestSongs('metallica', b2).length === 2);
  assert.ok(suggestSongs('peter hook', b2, 10).length >= 4);
  assert.equal(suggestSongs('beatles', b2, 2).length, 2);
  // Already named in full: nothing more to suggest.
  assert.deepEqual(suggestSongs('blue monday', b2), []);
});

test('withSongs leaves the vocabulary alone without entries', () => {
  assert.equal(withSongs(vocab, []), vocab);
  assert.equal(withSongs(vocab, b2), withSongs(vocab, b2));
});
