// Writes data/pedal-defaults.json: the factory default of every knob, as the
// pedal itself shows it, from thammer/zoom-explorer's effect mappings (MIT),
// which were read from real pedals. Not from Zoom's PDFs (they give no defaults).
//
//   node scripts/pedal-defaults.mjs <folder with zoom-explorer's mapping files>
//
// The folder needs zoom-effect-mappings-b2four.json and zoom-effect-mappings-ms60bp.json
// (zoom-explorer's public/ folder, or those two files downloaded from it).
// Effects are matched by Zoom's effect id (data/zoom-b2four-midi.json; the MS-60B+
// uses the B2's ids for the same models) and knobs by position, after checking
// the names agree. A default the app can't show (BPM SYNC delay times) is left
// out: the knob then has no default here.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const norm = (s) => String(s).replace(/\s/g, '').toUpperCase();
// Knobs the PDF and the pedal's screen name differently (same knob, checked by position and range).
const SAME_KNOB = new Set(['GAIN=DRIVE']);
const sameKnob = (ours, theirs) => norm(ours).slice(0, 2) === norm(theirs).slice(0, 2)
  || SAME_KNOB.has(`${norm(ours)}=${norm(theirs)}`);

const [folder] = process.argv.slice(2);
if (!folder) {
  console.error('Give the folder with zoom-explorer mapping files, e.g. node scripts/pedal-defaults.mjs ../zoom-explorer/public');
  process.exit(1);
}

const midi = read(join(ROOT, 'data/zoom-b2four-midi.json')).effects;
const PEDALS = [
  { id: 'b2four', file: 'zoom-effect-mappings-b2four.json' },
  { id: 'ms60bplus', file: 'zoom-effect-mappings-ms60bp.json' },
];

const out = {
  source: 'Factory knob defaults read from the pedals by thammer/zoom-explorer (MIT), public/zoom-effect-mappings-*.json. Not from Zoom. Made by scripts/pedal-defaults.mjs; do not edit by hand.',
  notes: [
    'Values as the pedal shows them (numbers for range knobs, the list text for list knobs).',
    'A knob without a default here has one the app cannot show (BPM SYNC delay times).',
  ],
};

for (const pedal of PEDALS) {
  const mapping = {};
  for (const [key, value] of Object.entries(read(join(folder, pedal.file)))) mapping[key.toUpperCase()] = value;
  const data = read(join(ROOT, `vendor/msplus-kit/data/${pedal.id}/effects.json`));
  const effects = Array.isArray(data) ? data : data.effects;
  const defaults = {};
  const skipped = [];
  for (const effect of effects) {
    const zoomId = midi[effect.id]?.zoomId?.replace(/^0x/i, '').toUpperCase();
    const zoom = zoomId && mapping[zoomId];
    if (!zoom) { skipped.push(`${effect.id} (no mapping)`); continue; }
    const knobs = {};
    effect.params.forEach((param, i) => {
      const z = zoom.parameters[i];
      if (!z) { skipped.push(`${effect.id} ${param.name} (no knob)`); return; }
      if (!sameKnob(param.name, z.name)) {
        throw new Error(`${pedal.id} ${effect.id}: knob ${i + 1} is ${param.name} here but ${z.name} in zoom-explorer`);
      }
      const shown = z.values[z.default];
      if (param.type === 'range') {
        const n = Number(shown);
        if (Number.isFinite(n) && n >= param.min && n <= param.max) knobs[param.name] = n;
        else skipped.push(`${effect.id} ${param.name} (${shown})`);
      } else {
        const match = param.values.find((v) => norm(v) === norm(shown));
        if (match !== undefined) knobs[param.name] = match;
        else skipped.push(`${effect.id} ${param.name} (${shown})`);
      }
    });
    defaults[effect.id] = knobs;
  }
  out[pedal.id] = defaults;
  console.log(`${pedal.id}: ${Object.keys(defaults).length} effects; left out: ${skipped.join(', ') || 'none'}`);
}

writeFileSync(join(ROOT, 'data/pedal-defaults.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log('Wrote data/pedal-defaults.json');
