// Gallery: every effect of both pedals drawn as a pedal, grouped by category,
// so each design can be checked before it ships.

import { PEDALS } from './pedals.js';
import { lookFor } from './pedal.js';
import { renderPedal } from './pedal-view.js';
import { createRng } from './random.js';

const els = {
  pedal: document.getElementById('gallery-pedal'),
  category: document.getElementById('gallery-category'),
  count: document.getElementById('gallery-count'),
  gallery: document.getElementById('gallery'),
  status: document.getElementById('gallery-status'),
};

let looks;
let entries = []; // { effect, pedals: ['B2 Four', ...] }

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

// Sample knob values, the same every time for the same effect.
function sampleValues(effect) {
  let seed = 0;
  for (const ch of effect.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rng = createRng(seed);
  const values = {};
  for (const p of effect.params) {
    if (p.type === 'list') {
      values[p.name] = p.values[Math.floor(rng.next() * p.values.length)];
    } else {
      const v = p.min + (0.2 + rng.next() * 0.6) * (p.max - p.min);
      values[p.name] = Number(v.toFixed(p.decimals ?? 0));
    }
  }
  return values;
}

function render() {
  const pedalFilter = els.pedal.value;
  const category = els.category.value;
  const shown = entries.filter((e) =>
    (pedalFilter === 'all' || e.pedalIds.includes(pedalFilter)) && (!category || e.effect.category === category));
  const groups = new Map();
  for (const e of shown) {
    if (!groups.has(e.effect.category)) groups.set(e.effect.category, []);
    groups.get(e.effect.category).push(e);
  }
  const sections = [];
  for (const [cat, list] of groups) {
    const section = document.createElement('section');
    section.className = 'gallery-group';
    const h2 = document.createElement('h2');
    h2.textContent = `${cat} (${list.length})`;
    const ol = document.createElement('ol');
    ol.className = 'slots';
    for (const { effect, pedals } of list) {
      const slot = { name: effect.name, category: `${effect.category} · ${pedals.join(' + ')}`, values: sampleValues(effect), locked: false };
      ol.append(renderPedal(slot, effect, lookFor(effect.id, looks), { onChange: () => {} }));
    }
    section.append(h2, ol);
    sections.push(section);
  }
  els.gallery.replaceChildren(...sections);
  els.count.textContent = `${shown.length} pedals`;
}

async function init() {
  try {
    looks = await loadJson('data/looks.json');
    const byId = new Map(); // id + version -> entry
    for (const pedal of Object.values(PEDALS)) {
      const { effects } = await loadJson(pedal.effectsPath);
      for (const effect of effects) {
        // A shared id is the same model, but a pedal may name it or set its knobs
        // differently (MS-60B+ amps have CABINET for the B2's BLEND): one card per version.
        const key = `${effect.id}|${effect.name}|${JSON.stringify(effect.params)}`;
        if (!byId.has(key)) byId.set(key, { effect, pedals: [], pedalIds: [] });
        byId.get(key).pedals.push(pedal.name);
        byId.get(key).pedalIds.push(pedal.id);
      }
    }
    entries = [...byId.values()];
  } catch (err) {
    els.status.textContent = `Could not load the data (${err.message}). Start a local server.`;
    return;
  }
  const categories = [...new Set(entries.map((e) => e.effect.category))];
  for (const c of categories) els.category.append(new Option(c, c));
  els.pedal.addEventListener('change', render);
  els.category.addEventListener('change', render);
  render();
}

init();
