// Loading a pedal's data files. The loader is passed in, so the same code works
// in a browser (fetch), in Node (fs) or in an app that bundles the JSON.

// The package's data/ folder, next to src/.
export const DATA_URL = new URL('../data/', import.meta.url);

// Default loader: fetch, relative to the package's data/ folder. Works in
// browsers and in Node 18+ for http(s) URLs; for file: URLs in Node pass
// nodeLoader() from 'msplus-kit/node' or your own.
export async function fetchJson(path) {
  const response = await fetch(new URL(path, DATA_URL));
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

const cache = new Map();

// { effects, effectsById, rhythms, midiMap, dataVersion } for a pedal profile.
// rhythms and midiMap are null for a pedal without that data. midiMap is the
// "effects" of data/<pedal>/midi.json: Zoom effect IDs and raw knob values.
// options.load(path) => Promise<object>, path relative to data/ (e.g. 'b2four/effects.json').
export function loadPedalData(pedal, { load = fetchJson } = {}) {
  const key = `${pedal.id}\u0000${load === fetchJson ? '' : 'custom'}`;
  if (load === fetchJson && cache.has(key)) return cache.get(key);
  const promise = (async () => {
    const [effectsFile, rhythms, midi] = await Promise.all([
      load(pedal.data.effects),
      pedal.data.rhythms ? load(pedal.data.rhythms) : null,
      pedal.data.midi ? load(pedal.data.midi) : null,
    ]);
    const { effects, dataVersion } = effectsFile;
    return {
      effects,
      effectsById: new Map(effects.map((e) => [e.id, e])),
      rhythms,
      midiMap: midi?.effects ?? null,
      dataVersion,
    };
  })();
  if (load === fetchJson) {
    cache.set(key, promise);
    promise.catch(() => cache.delete(key));
  }
  return promise;
}
