// Reads what the tone scripts and tests need: the tone files, Zoom's effect list
// (data/effects.json) and the app's effect data. No packages needed.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PEDALS } from '../js/pedals.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const PEDAL = PEDALS.b2four;
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const byId = (path) => new Map(readJson(join(ROOT, path)).effects.map((e) => [e.id, e]));

export const pdfById = byId('data/effects.json');
export const effectsById = byId(PEDAL.effectsPath);

export function loadTones() {
  const dir = join(ROOT, 'tones');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => ({ file: f, tone: readJson(join(dir, f)) }));
}
