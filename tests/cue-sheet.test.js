import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { makeFavourite } from '../js/favourites.js';
import { PEDALS } from '../js/pedals.js';
import { makeSetlist, itemFromFavourite, updateItem } from '../js/setlist.js';
import { cueSheetText, layoutCueSheet, drawCueSheet, patchLabel, cueFileName, CUE_WIDTH } from '../js/cue-sheet.js';

const { effects } = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url), 'utf8'));
const byId = new Map(effects.map((e) => [e.id, e]));
const B2 = PEDALS.b2four;
// About 0.55 em per character, like a real sans-serif.
const measure = (text, font) => text.length * Number(/(\d+)px/.exec(font)[1]) * 0.55;

function set(count = 3) {
  const items = Array.from({ length: count }, (_, i) => itemFromFavourite(
    makeFavourite(generateRandom(effects, i + 1), `Patch ${i + 1}`), { id: `i${i}` }));
  return updateItem(makeSetlist('Friday gig', items, { id: 's' }), 'i0', { song: 'Night Bus', note: 'Octave only in the chorus' });
}

test('text lists every song in order with every knob and the note', () => {
  const s = set();
  const text = cueSheetText(s, byId, B2);
  assert.match(text, /^Friday gig: B2 Four setlist, 3 songs/);
  assert.match(text, /\n1\. Night Bus\n {3}Patch: Patch 1\n/);
  assert.match(text, /\n2\. Patch 2\n/);
  assert.match(text, /Note: Octave only in the chorus/);
  const first = s.items[0].recipe.slots[0];
  const param = byId.get(first.effectId).params[0];
  assert.ok(text.includes(`- ${first.name}`));
  assert.ok(text.includes(param.name));
});

test('patch numbers show once the set is loaded into the pedal', () => {
  assert.equal(patchLabel({}), '');
  assert.equal(patchLabel({ patch: 23 }), 'Patch 023');
  const s = set(1);
  s.items[0].patch = 23;
  assert.match(cueSheetText(s, byId, B2), /Patch 023: Patch 1/);
});

test('layout keeps every text run inside the image and grows with the set', () => {
  const short = layoutCueSheet(set(2), B2, measure);
  const long = layoutCueSheet(set(8), B2, measure);
  assert.equal(short.width, CUE_WIDTH);
  assert.ok(long.height > short.height);
  for (const op of long.ops) {
    assert.ok(op.y <= long.height);
    if (op.kind === 'text') assert.ok(op.x + measure(op.text, op.font) <= CUE_WIDTH - 60, op.text);
  }
  assert.equal(long.ops.filter((op) => op.kind === 'rule').length, 8);
});

test('long names wrap instead of running off the image', () => {
  const s = updateItem(set(1), 'i0', { note: 'word '.repeat(60) });
  const layout = layoutCueSheet(s, B2, measure);
  const noteLines = layout.ops.filter((op) => op.kind === 'text' && op.text.startsWith('word'));
  assert.ok(noteLines.length > 1);
});

test('drawing paints the background and every text run', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (_, key) => (['save', 'restore', 'scale', 'fillRect', 'fillText'].includes(key) ? (...a) => calls.push([key, ...a]) : undefined),
    set: () => true,
  });
  const layout = layoutCueSheet(set(2), B2, measure);
  drawCueSheet(ctx, layout, 2);
  assert.deepEqual(calls.find((c) => c[0] === 'scale'), ['scale', 2, 2]);
  assert.equal(calls.filter((c) => c[0] === 'fillText').length, layout.ops.filter((o) => o.kind === 'text').length);
});

test('file name comes from the setlist name', () => {
  assert.equal(cueFileName({ name: 'Friday gig!' }, B2), 'b2four-friday-gig-cue-sheet.png');
  assert.equal(cueFileName({ name: '***' }, B2), 'b2four-setlist-cue-sheet.png');
});
