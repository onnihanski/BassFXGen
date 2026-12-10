// A pedal's data loaded the way the app loads it (js/main.js loadPedalData):
// effects, a Map of them, and style templates fitted to the pedal's effects.
import { readFileSync } from 'node:fs';
import { PEDALS } from '../../js/pedals.js';
import { stylesForEffects } from '../../js/pedal-data.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));

export function loadPedalData(pedal) {
  const { effects } = read(pedal.effectsPath);
  const byId = new Map(effects.map((e) => [e.id, e]));
  const styles = pedal.stylesPath ? stylesForEffects(read(pedal.stylesPath), byId) : null;
  return { pedal, effects, byId, styles };
}

export const ALL_PEDAL_DATA = Object.values(PEDALS).map(loadPedalData);
