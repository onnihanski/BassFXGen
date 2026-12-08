import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tokenize, describeTone, recipeFromDescription } from '../js/describe.js';
import { validateChain } from '../js/rules.js';
import { GAIN_CAP, GAIN_PARAMS } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const vocab = read('../data/tone-words.json');
const PEDAL_DATA = Object.values(PEDALS).map((pedal) => ({
  pedal,
  effects: read(`../${pedal.effectsPath}`).effects,
  styles: read(`../${pedal.stylesPath}`),
}));
const [B2, G2] = PEDAL_DATA;
const byIdOf = (data) => new Map(data.effects.map((e) => [e.id, e]));

const DESCRIPTIONS = [
  'warm 80s chorus',
  'very fuzzy stoner bass with no reverb',
  'Flea slap',
  'dub reggae, lots of echo',
  'clean jazz, a little more mids, less treble',
  'spacey shimmer, no delay or chorus',
  'growly pick rock like Lemmy',
  'something funky with an envelope filter and octave down',
  'bright modern djent tone, tight, noise gate',
  'crunchy blues, slapback, a touch of tremolo',
  'chorus flanger phaser tremolo delay reverb octave fuzz compressor synth',
  'not too bright, no compression, subtle chorus and a hint of reverb',
  'nothing I can recognise here',
  '',
];
const SEEDS = [0, 1, 42, 99991, 4294967295];

const understood = (text, styles = B2.styles) => describeTone(text, vocab, styles).understood.map((u) => u.phrase);

test('tokenize lowercases and normalises common spellings', () => {
  assert.deepEqual(tokenize("80's R&B, w/o reverb!"), ['80s', 'rnb', 'without', 'reverb']);
  assert.deepEqual(tokenize('Rock ’n’ roll'), ['rock', 'n', 'roll']);
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(undefined), []);
});

test('every phrase in the vocabulary can be typed (it survives tokenize)', () => {
  const all = [
    ...vocab.words.flatMap((w) => w.phrases),
    ...Object.keys(vocab.intensifiers), ...vocab.cuts, ...vocab.negations,
  ];
  for (const phrase of all) assert.equal(tokenize(phrase).join(' '), phrase, phrase);
  const words = vocab.words.flatMap((w) => w.phrases);
  assert.equal(new Set(words).size, words.length, 'a phrase is listed twice');
});

test('vocabulary ids exist in at least one pedal and effect kinds are defined', () => {
  const ids = (key) => new Set(PEDAL_DATA.flatMap((d) => d.styles[key].map((s) => s.id)));
  const genres = ids('genres');
  const playing = ids('playingStyles');
  const tones = ids('tones');
  const categories = new Set(PEDAL_DATA.flatMap((d) => d.pedal.categoryOrder));
  const check = (entry, where) => {
    for (const id of [...(entry.genre ?? []), ...(entry.hint ?? [])]) assert.ok(genres.has(id), `${where}: genre ${id}`);
    for (const id of entry.playingStyle ?? []) assert.ok(playing.has(id), `${where}: playing style ${id}`);
    for (const id of entry.tone ?? []) assert.ok(tones.has(id), `${where}: tone ${id}`);
    for (const k of entry.effects ?? []) assert.ok(vocab.effects[k], `${where}: effect kind ${k}`);
    for (const c of entry.avoid ?? []) assert.ok(categories.has(c), `${where}: category ${c}`);
    for (const band of Object.keys(entry.eq ?? {})) assert.ok(['bass', 'mid', 'treble'].includes(band), `${where}: eq ${band}`);
  };
  for (const entry of vocab.words) {
    check(entry, entry.phrases[0]);
    if (entry.opposite) check(entry.opposite, `${entry.phrases[0]} (opposite)`);
  }
  for (const id of vocab.defaultGenres) assert.ok(genres.has(id), `default genre ${id}`);
});

test('every effect kind finds an effect on at least one pedal', () => {
  for (const [kind, spec] of Object.entries(vocab.effects)) {
    const found = PEDAL_DATA.some(({ effects }) => effects.some((e) => spec.category.includes(e.category) &&
      (spec.ids ? spec.ids.includes(e.id) : spec.match.some((m) => e.id.includes(m)))));
    assert.ok(found, kind);
    for (const id of spec.ids ?? []) {
      assert.ok(PEDAL_DATA.some(({ effects }) => effects.some((e) => e.id === id)), `${kind}: ${id}`);
    }
  }
});

test('genre, playing style, tones and effects are recognised', () => {
  const d = describeTone('Funky slap with a bright tone and some chorus', vocab, B2.styles);
  assert.equal(d.genre, 'funk');
  assert.equal(d.playingStyle, 'slap');
  assert.deepEqual(d.tones.map((t) => t.id), ['bright']);
  assert.deepEqual(d.wants.map((w) => w.kind), ['chorus']);
  assert.deepEqual(d.unknown, []);
});

test('the longest phrase wins and plurals match', () => {
  assert.deepEqual(understood('scooped mids'), ['scooped mids']);
  assert.deepEqual(describeTone('tape echoes', vocab, B2.styles).wants.map((w) => w.kind), ['tape-echo']);
  assert.ok(describeTone('more mids', vocab, B2.styles).eq.mid > 0);
});

test('"no" removes an effect, also through "or"', () => {
  const d = describeTone('spacey, no reverb or chorus', vocab, B2.styles);
  assert.deepEqual(d.avoid.sort(), ['MODULATION', 'REVERB']);
  assert.ok(!d.wants.some((w) => w.kind === 'reverb'), 'spacey brings reverb, but "no reverb" wins');
  // Another effect of the same category is still welcome.
  const p = describeTone('no chorus, just phaser', vocab, B2.styles);
  assert.deepEqual(p.wants.map((w) => w.kind), ['phaser']);
});

test('"not bright" means warm, "less treble" turns treble down', () => {
  assert.deepEqual(describeTone('not bright', vocab, B2.styles).tones.map((t) => t.id), ['warm']);
  assert.ok(describeTone('less treble', vocab, B2.styles).eq.treble < 0);
  assert.ok(describeTone('no treble', vocab, B2.styles).eq.treble < 0);
});

test('"very" and "a little" change the amount', () => {
  const strong = describeTone('very warm, lots of chorus', vocab, B2.styles);
  const light = describeTone('a little warm, subtle chorus', vocab, B2.styles);
  assert.ok(strong.tones[0].factor > 1 && strong.wants[0].factor > 1);
  assert.ok(light.tones[0].factor < 1 && light.wants[0].factor < 1);
  // Without a word after it, "heavy" is a sound word, not "very".
  assert.deepEqual(understood('heavy'), ['heavy']);
  assert.deepEqual(understood('heavy fuzz'), ['heavy fuzz']);
});

test('unknown words are listed, filler words are not', () => {
  const d = describeTone('I want a bass sound like blorpy wizzle', vocab, B2.styles);
  assert.deepEqual(d.unknown, ['blorpy', 'wizzle']);
});

test('genre ids fall back to what the pedal has', () => {
  assert.equal(describeTone('jazz', vocab, G2.styles).genre, 'clean');
  assert.equal(describeTone('stoner', vocab, G2.styles).genre, 'metal');
  assert.equal(describeTone('slap', vocab, G2.styles).playingStyle, null);
});

test('a plain "echo" gives way to the tape echo "dub" asked for', () => {
  const d = describeTone('dub, lots of echo', vocab, B2.styles);
  assert.deepEqual(d.wants.map((w) => w.kind), ['tape-echo']);
  assert.ok(d.wants[0].factor > 1);
});

test('the profile uses the shared tone-profile shape', () => {
  const { profile } = describeTone('warm, very fuzzy, chorus, slapback, hall reverb, octave down, envelope filter', vocab, B2.styles);
  assert.ok(profile.treble < 0);
  assert.equal(profile.driveType, 'fuzz');
  assert.ok(profile.drive > 0.8 && profile.drive <= 1);
  assert.equal(profile.modulation.type, 'chorus');
  assert.equal(profile.delay.timeMs, 110);
  assert.ok(profile.reverb.decay > 0);
  assert.equal(profile.octave, 'down');
  assert.equal(profile.envelopeFilter, true);
});

for (const data of PEDAL_DATA) {
  test(`${data.pedal.name}: described recipes follow the rules and the gain cap`, () => {
    const byId = byIdOf(data);
    for (const text of DESCRIPTIONS) {
      for (const seed of SEEDS) {
        const { recipe } = recipeFromDescription(data.effects, data.styles, vocab, seed, text, { pedal: data.pedal });
        const where = `"${text}" seed ${seed}`;
        assert.ok(recipe.slots.length >= 1, where);
        assert.deepEqual(validateChain(recipe.slots, byId, data.pedal), [], where);
        for (const slot of recipe.slots) {
          const effect = byId.get(slot.effectId);
          assert.ok(!effect.addon, `${where}: add-on ${effect.id} without being installed`);
          assert.notEqual(effect.category, 'PEDAL', `${where}: pedal effect without an expression pedal`);
          for (const p of effect.params) {
            const v = slot.values[p.name];
            if (GAIN_PARAMS.includes(p.name) && typeof v === 'number' && p.min <= GAIN_CAP) {
              assert.ok(v <= GAIN_CAP, `${where}: ${effect.name} ${p.name} ${v}`);
            }
          }
        }
      }
    }
  });

  test(`${data.pedal.name}: the same text and seed give the same recipe`, () => {
    for (const text of DESCRIPTIONS) {
      const a = recipeFromDescription(data.effects, data.styles, vocab, 1234, text, { pedal: data.pedal });
      const b = recipeFromDescription(data.effects, data.styles, vocab, 1234, text, { pedal: data.pedal });
      assert.deepEqual(a, b, text);
    }
  });
}

test('asked-for effects are in the chain, "no" effects are not', () => {
  const byId = byIdOf(B2);
  for (const seed of SEEDS) {
    const { recipe } = recipeFromDescription(B2.effects, B2.styles, vocab, seed, 'funk with chorus, no compressor', { pedal: B2.pedal });
    const cats = recipe.slots.map((s) => s.category);
    assert.ok(recipe.slots.some((s) => s.effectId.includes('chorus')), `seed ${seed}`);
    assert.ok(!cats.includes('DYNAMICS'), `seed ${seed}`);
    assert.equal(recipe.style.genre, 'funk');
    assert.deepEqual(validateChain(recipe.slots, byId, B2.pedal), []);
  }
});

test('"fuzz" replaces the template drive instead of adding a second one', () => {
  for (const seed of SEEDS) {
    const { recipe } = recipeFromDescription(B2.effects, B2.styles, vocab, seed, 'rock with fuzz', { pedal: B2.pedal });
    const drives = recipe.slots.filter((s) => s.category === 'DRIVE');
    assert.equal(drives.length, 1, `seed ${seed}`);
    assert.match(drives[0].effectId, /fuzz/);
  }
});

test('slapback keeps a short delay time', () => {
  for (const seed of SEEDS) {
    const { recipe } = recipeFromDescription(B2.effects, B2.styles, vocab, seed, 'slapback', { pedal: B2.pedal });
    const delay = recipe.slots.find((s) => s.category === 'DELAY');
    assert.ok(delay.values.TIME >= 100 && delay.values.TIME <= 120, `seed ${seed}: ${delay.values.TIME}`);
  }
});

test('effects a pedal lacks get a note instead of an error', () => {
  const { description } = recipeFromDescription(G2.effects, G2.styles, vocab, 7, 'synth bass', { pedal: G2.pedal });
  assert.ok(description.notes.some((n) => n.includes('synth')));
});

test('add-ons and pedal effects come in only when allowed', () => {
  const wah = recipeFromDescription(G2.effects, G2.styles, vocab, 3, 'wah', { pedal: G2.pedal, includePedal: true });
  assert.ok(wah.recipe.slots.some((s) => s.category === 'PEDAL' || s.category === 'FILTER'));
  // G2 "vibrato" is a Handy Guitar Lab add-on; "swell-vibrato" is built in.
  const seen = (installedAddons) => new Set(SEEDS.flatMap((seed) => recipeFromDescription(G2.effects, G2.styles, vocab, seed,
    'vibrato', { pedal: G2.pedal, installedAddons }).recipe.slots.map((s) => s.effectId)));
  assert.ok(!seen([]).has('vibrato'));
  assert.ok(seen([]).has('swell-vibrato'));
  assert.ok([...seen(['vibrato'])].some((id) => id.includes('vibrato')));
});

test('the recipe says what was described and which genre was used', () => {
  const { recipe, description } = recipeFromDescription(B2.effects, B2.styles, vocab, 5, 'warm and round', { pedal: B2.pedal });
  assert.equal(recipe.style.description, 'warm and round');
  assert.match(recipe.style.label, /^"warm and round" \(/);
  assert.equal(description.genreHow, 'fits');
  assert.ok(['soul', 'jazz', 'reggae', 'blues'].includes(description.genre));
});

test('"a touch of grit" drives less than "very dirty", both under the gain cap', () => {
  const gain = (text) => {
    const { recipe } = recipeFromDescription(B2.effects, B2.styles, vocab, 11, `rock, ${text}`, { pedal: B2.pedal });
    return recipe.slots.find((s) => s.category === 'DRIVE').values.GAIN;
  };
  const light = gain('a touch of grit');
  const heavy = gain('very dirty');
  assert.ok(light < heavy, `${light} < ${heavy}`);
  assert.ok(heavy <= GAIN_CAP);
});

test('the profile from a description works with the audio matcher (js/tone-profile.js)', async () => {
  const { recipeFromProfile } = await import('../js/tone-profile.js');
  for (const data of PEDAL_DATA) {
    const byId = byIdOf(data);
    const { profile } = describeTone('warm, very fuzzy, chorus, slapback, hall reverb, octave down', vocab, data.styles);
    const recipe = recipeFromProfile(data.effects, profile, 7, { pedal: data.pedal });
    assert.deepEqual(validateChain(recipe.slots, byId, data.pedal), [], data.pedal.name);
    assert.ok(recipe.slots.some((s) => s.effectId.includes('fuzz')), `${data.pedal.name}: fuzz`);
    assert.ok(recipe.slots.some((s) => s.effectId.includes('chorus')), `${data.pedal.name}: chorus`);
  }
});
