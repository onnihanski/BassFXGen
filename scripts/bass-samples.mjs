// Writes data/bass-samples/ (#172): the recorded notes Listen's fingers and pick
// loops play, cut from Karoryfer's Black And Blue Basses (CC0 1.0,
// github.com/sfzinstruments/karoryfer.black-and-blue-basses).
//
//   node scripts/bass-samples.mjs <folder of a Black And Blue Basses checkout>
//
// Only the notes the loops play are kept, each only as long as its longest
// note lasts at the slowest tempo, so the files stay small. Repeated notes get
// a few different takes (round robins), like a player's. Run it again when the
// loops' notes in js/preview-loops.js change; tests/bass-samples.test.js checks
// that every note is there.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { recordedNeeds } from '../js/preview-loops.js';
import { MIN_BPM } from '../js/practice-tempo.js';
import { parseWav, writeWav } from '../js/bass-samples.js';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'data/bass-samples');

// Which recordings each bank uses. `layer` is the dynamic layer in the file
// names, `takes` how many round robins a note gets at most (the file names'
// rr1, rr2, ...), and `most` the same for the loop's most repeated note.
const BANKS = {
  fingers: {
    folder: 'Samples/darkblack/reg', prefix: 'darkblack', layer: 'f', takes: 2, most: 3,
    about: 'Washburn AB-95 5-string, fingers, neck pickup, DI ("darkblack", regular plucks, f layer)',
  },
  pick: {
    folder: 'Samples/babyblue/reg', prefix: 'babyblue', layer: 'ff', takes: 2, most: 4,
    about: 'Thunderbird-shaped parts bass 5-string, pick, bridge pickup, DI ("babyblue", ff layer)',
  },
};

const PRE_SECONDS = 0.003; // kept before the attack, so the pick or finger touching the string stays
const FADE_IN_SECONDS = 0.0015; // from silence, so the cut doesn't click
const END_FADE_SECONDS = 0.03;
const SPARE_SECONDS = 0.05; // past the note's end, for the mute fade

// The library names notes an octave above MIDI's usual numbering: its low E
// (41.2 Hz, MIDI 28) is e2, so the octave in a name is MIDI / 12, not MIDI / 12 - 1.
// Flats as in its file names.
const NAMES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
const fileName = (prefix, midi, layer, rr) => `${prefix}_${NAMES[midi % 12]}${Math.floor(midi / 12)}_${layer}_rr${rr}.wav`;

const [folder] = process.argv.slice(2);
if (!folder) {
  console.error('Give the Black And Blue Basses folder, e.g. node scripts/bass-samples.mjs ../karoryfer.black-and-blue-basses');
  process.exit(1);
}

// Where the note starts: the first sample above 20% of the take's peak. A
// lower mark would catch a pick scraping the string up to 20 ms before the note.
function attackAt(x) {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  return x.findIndex((v) => Math.abs(v) > 0.2 * peak);
}

const needs = recordedNeeds(MIN_BPM);
mkdirSync(OUT, { recursive: true });
const index = {
  source: 'Karoryfer Samples, Black And Blue Basses (CC0 1.0), github.com/sfzinstruments/karoryfer.black-and-blue-basses. Clean DI recordings. Cut by scripts/bass-samples.mjs; do not edit by hand.',
  license: 'CC0-1.0',
  notes: [
    'midi = the note played (E1 = 28). takes = [start, length] in samples of the bank file; each take starts `pre` samples before its attack.',
    'Takes after the first are only as long as the second-longest note they play; renderLoop uses the first take for a longer note.',
  ],
  banks: {},
};

let total = 0;
for (const [name, cfg] of Object.entries(BANKS)) {
  const plays = needs[name];
  const most = Math.max(...Object.values(plays).map((p) => p.length));
  const parts = [];
  const notes = [];
  let at = 0;
  let sampleRate = 0;
  for (const midi of Object.keys(plays).map(Number).sort((a, b) => a - b)) {
    const lengths = [...plays[midi]].sort((a, b) => b - a);
    const count = Math.min(plays[midi].length, plays[midi].length === most ? cfg.most : cfg.takes);
    const takes = [];
    for (let k = 0; k < count; k++) {
      const wav = parseWav(readFileSync(join(folder, cfg.folder, fileName(cfg.prefix, midi, cfg.layer, k + 1))));
      if (sampleRate && wav.sampleRate !== sampleRate) throw new Error(`${name}: mixed sample rates`);
      sampleRate = wav.sampleRate;
      const pre = Math.round(PRE_SECONDS * sampleRate);
      const from = Math.max(0, attackAt(wav.data) - pre);
      const seconds = (k === 0 ? lengths[0] : lengths[Math.min(1, lengths.length - 1)]) + SPARE_SECONDS;
      const take = wav.data.slice(from, from + Math.round(seconds * sampleRate));
      const fadeIn = Math.round(FADE_IN_SECONDS * sampleRate);
      for (let i = 0; i < fadeIn && i < take.length; i++) take[i] *= i / fadeIn;
      const fade = Math.round(END_FADE_SECONDS * sampleRate);
      for (let i = 0; i < fade && i < take.length; i++) take[take.length - 1 - i] *= i / fade;
      parts.push(take);
      takes.push([at, take.length]);
      at += take.length;
    }
    notes.push({ midi, takes });
  }
  const data = new Float32Array(at);
  let pos = 0;
  for (const p of parts) { data.set(p, pos); pos += p.length; }
  const file = `${name}.wav`;
  const bytes = writeWav(data, sampleRate);
  writeFileSync(join(OUT, file), bytes);
  total += bytes.length;
  index.banks[name] = { file, about: cfg.about, pre: Math.round(PRE_SECONDS * sampleRate), notes };
  console.log(`${file}: ${notes.length} notes, ${parts.length} takes, ${(at / sampleRate).toFixed(1)} s, ${(bytes.length / 1024).toFixed(0)} KB`);
}
writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`Total ${(total / 1024).toFixed(0)} KB`);
