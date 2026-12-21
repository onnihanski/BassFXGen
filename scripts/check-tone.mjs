// Checks researched tones (TONE_RULES.md): node scripts/check-tone.mjs [tones/<id>.json ...]
// Prints every setting next to the range Zoom's PDF gives it, then the problems.
import { resolve, basename } from 'node:path';
import { checkTone, tooClose, toneDistance } from '../js/tone-library.js';
import { PEDAL, pdfById, effectsById, loadTones, readJson } from './tone-files.mjs';

const all = loadTones();
const args = process.argv.slice(2);
const picked = args.length ? args.map((f) => ({ file: basename(f), tone: readJson(resolve(f)) })) : all;
let problems = 0;

for (const { file, tone } of picked) {
  const errors = checkTone(tone, pdfById, effectsById, PEDAL);
  if (file !== `${tone.id}.json`) errors.push(`${file}: the file name must be ${tone.id}.json`);
  if (args.length) {
    console.log(`\n${tone.name} (${tone.id})`);
    tone.slots.forEach((slot, i) => {
      console.log(`  ${i + 1}. ${pdfById.get(slot.effect)?.name ?? slot.effect}`);
      for (const p of pdfById.get(slot.effect)?.params ?? []) console.log(`       ${p.name.padEnd(9)} ${String(slot.values[p.name]).padEnd(9)} (PDF: ${p.pdf})`);
    });
  }
  const others = all.filter((o) => o.tone.id !== tone.id).map((o) => o.tone);
  for (const o of others) {
    const d = toneDistance(tone, o, effectsById);
    if (d !== null && args.length) console.log(`  same effects as ${o.id}, distance ${d.toFixed(2)}`);
  }
  for (const pair of tooClose([tone, ...others], effectsById)) if (pair.a === tone.id) errors.push(`${tone.id}: too close to ${pair.b} (${pair.distance.toFixed(2)})`);
  for (const e of errors) console.log(`  PROBLEM ${e}`);
  problems += errors.length;
}
console.log(`\n${picked.length} tone(s) checked, ${problems} problem(s).`);
process.exitCode = problems ? 1 : 0;
