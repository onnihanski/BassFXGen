// The Tones section: finding, adjusting and comparing tones, and pedal reports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterTones, playerMenu, effectMenu, toneVersion, versionRecipe, versionOf, compareTones, readToneParam, withToneParam, searchKey,
} from '../js/tone-browse.js';
import {
  cleanReport, loadReports, saveReports, reportFor, isCurrent, toneRev, mergeReports, playedSlots, changedSettings, reportText, allReportsText,
  REPORT_NOTES_LENGTH,
} from '../js/tone-reports.js';
import { validateChain } from '../js/rules.js';
import { PEDAL, ROOT, effectsById, readJson } from '../scripts/tone-files.mjs';
import { join } from 'node:path';

const { tones } = readJson(join(ROOT, 'data/tone-library.json'));
const byId = (id) => tones.find((t) => t.id === id);
const ids = (list) => list.map((t) => t.id);
const find = (filter, isPlayed) => ids(filterTones(tones, filter, effectsById, isPlayed));
const nameOf = (id) => effectsById.get(id)?.name ?? id;
const motown = byId('motown');

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
}
const report = (extra = {}) => cleanReport({
  tone: 'motown', name: 'Motown', at: '2026-12-22T10:00:00.000Z', verdict: 'tweak', issues: ['muddy'], version: 'base',
  notes: 'Rings too long', rev: toneRev(motown), slots: motown.slots, ...extra,
});

test('no filter lists every tone in library order', () => {
  assert.deepEqual(find({}), ids(tones));
});

test('search finds names, players, songs and effects, in any case, and needs every word', () => {
  assert.equal(find({ text: 'MOTOWN' })[0], 'motown');
  assert.ok(find({ text: 'jamerson' }).includes('motown'));
  assert.ok(find({ text: 'bernadette four' }).includes('motown'));
  assert.ok(find({ text: nameOf('1176-limiter') }).includes('motown'));
  assert.deepEqual(find({ text: 'jamerson zzz' }), []);
  assert.equal(searchKey('Hip-Hop / Café'), 'hip hop cafe');
});

test('a match in the name comes before one elsewhere', () => {
  const [a, b] = structuredClone(tones);
  a.goal = 'zebra sound';
  b.name = 'Zebra';
  assert.deepEqual(ids(filterTones([a, b], { text: 'zebra' }, effectsById)), [b.id, a.id]);
});

test('filters by kind, player, effect and played', () => {
  assert.ok(filterTones(tones, { kind: 'genre' }, effectsById).every((t) => t.kind === 'genre'));
  const jamerson = ids(tones.filter((t) => t.references.some((r) => r.player === 'James Jamerson')));
  assert.ok(jamerson.includes('motown') && jamerson.length < tones.length);
  assert.deepEqual(find({ player: 'James Jamerson' }), jamerson);
  assert.ok(filterTones(tones, { effect: '1073-preamp' }, effectsById).every((t) => t.slots.some((s) => s.effect === '1073-preamp')));
  const isPlayed = (t) => t.id === 'motown';
  assert.deepEqual(find({ played: 'yes' }, isPlayed), ['motown']);
  assert.equal(find({ played: 'no' }, isPlayed).length, tones.length - 1);
});

test('menus list each player and effect once', () => {
  const players = playerMenu(tones).map((p) => p.player);
  assert.equal(new Set(players).size, players.length);
  for (const e of effectMenu(tones, effectsById)) assert.equal(e.name, nameOf(e.id));
});

test('every tweak changes one knob, is allowed on the pedal and leaves the tone alone', () => {
  for (const tone of tones) {
    const before = JSON.stringify(tone);
    for (const v of ['tooMuddy', 'tooThin']) {
      const { shared, onlyA, onlyB } = compareTones(tone, toneVersion(tone, v));
      assert.equal(shared.flatMap((s) => s.knobs).length, 1, `${tone.id} ${v}`);
      assert.deepEqual([onlyA, onlyB], [[], []]);
      const recipe = versionRecipe(tone, v, effectsById, PEDAL);
      assert.deepEqual(validateChain(recipe.slots, effectsById, PEDAL, { checkOrder: false }), []);
      assert.equal(versionOf(tone, recipe), v);
    }
    assert.equal(versionOf(tone, versionRecipe(tone, 'base', effectsById, PEDAL)), 'base');
    assert.equal(JSON.stringify(tone), before);
  }
});

test('a recipe with its own knob change is no version of the tone', () => {
  const recipe = versionRecipe(motown, 'base', effectsById, PEDAL);
  recipe.slots[0].off = true;
  assert.equal(versionOf(motown, recipe), null);
});

test('comparing finds shared effects and the ones only one tone has', () => {
  const { shared, onlyA, onlyB } = compareTones(motown, byId('disco'));
  assert.deepEqual(shared.map((s) => s.effect), ['1073-preamp']);
  assert.ok(shared[0].knobs.every((k) => k.a !== k.b));
  assert.deepEqual([onlyA, onlyB], [['high-eq', '1176-limiter'], ['dual-compressor']]);
});

test('the tone parameter of an address is read and taken out, others stay', () => {
  assert.equal(readToneParam('?tone=motown&x=1'), 'motown');
  assert.equal(readToneParam('?tone=<b>'), null);
  assert.equal(readToneParam(''), null);
  assert.equal(withToneParam('?tone=motown&x=1', null), '?x=1');
  assert.equal(withToneParam('', 'punk'), '?tone=punk');
});

test('reports are saved per pedal; broken data gives none', () => {
  const store = memoryStorage();
  assert.ok(saveReports(store, { motown: report() }, 'b2four'));
  assert.deepEqual(loadReports(store, 'b2four').motown, report());
  assert.deepEqual(loadReports(store, 'g2four'), {});
  store.setItem('b2four.toneReports', '{nope');
  assert.deepEqual(loadReports(store, 'b2four'), {});
  assert.equal(cleanReport({ tone: 'motown', at: 'x', verdict: 'good' }), null);
  assert.equal(cleanReport({ ...report(), verdict: 'great' }), null);
  assert.equal(cleanReport({ ...report(), notes: 'a'.repeat(900) }).notes.length, REPORT_NOTES_LENGTH);
});

test('a report is out of date once the library tone changes', () => {
  assert.ok(isCurrent(report(), motown));
  const changed = structuredClone(motown);
  changed.slots[0].values = { ...changed.slots[0].values, x: 1 };
  assert.equal(isCurrent(report(), changed), false);
  assert.match(reportText(report(), { tone: changed }), /has changed since this report/);
});

test('merging keeps the newer report, and a removed one stays removed', () => {
  const removed = cleanReport({ tone: 'motown', at: '2026-12-23T10:00:00.000Z', verdict: null });
  const here = mergeReports({ motown: removed }, { motown: report() });
  assert.equal(here.changed, 0);
  assert.equal(reportFor(here.reports, 'motown'), null);
  const there = mergeReports({ motown: report() }, { motown: removed });
  assert.equal(there.changed, 1);
  assert.equal(reportFor(there.reports, 'motown'), null);
  assert.equal(mergeReports({}, { motown: removed }).changed, 0);
  assert.equal(reportFor({}, 'constructor'), null);
});

test('the report text names the tone, the verdict and what was changed', () => {
  const recipe = versionRecipe(motown, 'base', effectsById, PEDAL);
  const knob = Object.keys(recipe.slots[1].values)[0];
  const was = recipe.slots[1].values[knob];
  recipe.slots[1].values[knob] = 'X';
  recipe.slots[2].off = true;
  const slots = playedSlots(recipe);
  assert.deepEqual(changedSettings(motown.slots, slots, nameOf), [
    `2 ${nameOf('1073-preamp')}: ${knob} ${was} > X`, `3 ${nameOf('1176-limiter')}: switched off`]);
  const text = reportText(report({ slots }), { tone: motown, nameOf });
  assert.match(text, /^Tone report: Motown \(motown\)\nPedal: B2 Four, 2026-12-22\nVerdict: Close, needs work\nHeard: Too muddy\n/);
  assert.match(text, /Notes: Rings too long/);
  assert.match(reportText(report(), { tone: motown, nameOf }), /Settings: as in the library/);
  const all = allReportsText({ motown: report(), gone: cleanReport({ tone: 'gone', at: '2026-12-23T10:00:00Z', verdict: null }) }, tones, { nameOf });
  assert.equal(all.match(/Tone report:/g).length, 1);
});

test('another effect order is reported as the whole chain', () => {
  const slots = [...motown.slots].reverse();
  assert.match(changedSettings(motown.slots, slots, nameOf)[0], /^Chain played: /);
});
