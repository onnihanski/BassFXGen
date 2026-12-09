// Loads the app's data files for the gallery scripts (Node 22, no packages).
import { readFileSync, readdirSync } from 'node:fs';
import { PEDALS } from '../js/pedals.js';

export const ROOT = new URL('../', import.meta.url);
export const PATCH_DIR = new URL('data/community/', ROOT);
export const GALLERY_FILE = new URL('data/community-patches.json', ROOT);

export function readJson(url) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

// { pedals, effectsByPedal, styleSets } as js/community.js buildPatch wants it.
export function loadAppData() {
  const effectsByPedal = {};
  const styleSets = [];
  for (const pedal of Object.values(PEDALS)) {
    const { effects } = readJson(new URL(pedal.effectsPath, ROOT));
    effectsByPedal[pedal.id] = new Map(effects.map((e) => [e.id, e]));
    if (pedal.stylesPath) styleSets.push(readJson(new URL(pedal.stylesPath, ROOT)));
  }
  return { pedals: PEDALS, effectsByPedal, styleSets };
}

// Every patch file in data/community/, as [{ file, patch }].
export function readPatchFiles() {
  return readdirSync(PATCH_DIR)
    .filter((name) => /^patch-\d+\.json$/.test(name))
    .map((file) => ({ file, patch: readJson(new URL(file, PATCH_DIR)) }));
}

export function patchFileName(id) {
  return `patch-${id}.json`;
}
