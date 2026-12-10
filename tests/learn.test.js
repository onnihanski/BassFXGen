import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { explainKnob, explainEffect, positionWord, describeValue, coverage, SOURCE_LABELS } from '../js/learn.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const learn = load('../data/learn.json');
const b2 = load('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = load('../vendor/msplus-kit/data/g2four/effects.json').effects;
const ms = load('../vendor/msplus-kit/data/ms60bplus/effects.json').effects;
// An id two pedals share is the same model; the first pedal's version is enough here.
const all = [...new Map([...b2, ...g2, ...ms].reverse().map((e) => [e.id, e])).values()].reverse();
const byId = new Map(all.map((e) => [e.id, e]));
const param = (effectId, name) => byId.get(effectId).params.find((p) => p.name === name);

test('every category of both pedals has a text', () => {
  for (const cat of new Set(all.map((e) => e.category))) {
    assert.ok(learn.categories[cat]?.text, cat);
  }
});

test('every glossary knob exists on some effect', () => {
  const names = new Set([...b2, ...g2, ...ms].flatMap((e) => e.params.map((p) => p.name)));
  for (const name of Object.keys(learn.knobs)) assert.ok(names.has(name), name);
});

test('rules and per-effect notes name real effects and categories', () => {
  const cats = new Set(all.map((e) => e.category));
  for (const [name, entry] of Object.entries(learn.knobs)) {
    for (const rule of entry.when ?? []) {
      for (const c of rule.category ?? []) assert.ok(cats.has(c), `${name}: ${c}`);
      for (const id of rule.effects ?? []) assert.ok(byId.has(id), `${name}: ${id}`);
      assert.ok(rule.text, name);
    }
  }
  for (const [id, entry] of Object.entries(learn.effects)) {
    assert.ok(byId.has(id), id);
    for (const name of Object.keys(entry.knobs ?? {})) assert.ok(byId.get(id).params.some((p) => p.name === name), `${id}: ${name}`);
  }
});

test('every text has a known source and is short', () => {
  const check = (where, e) => {
    assert.ok(e.source in SOURCE_LABELS, `${where}: ${e.source}`);
    assert.ok(e.text.length <= 240, `${where} is long`);
  };
  for (const [k, v] of Object.entries(learn.categories)) check(k, v);
  for (const [k, v] of Object.entries(learn.knobs)) {
    check(k, v);
    for (const r of v.when ?? []) check(`${k} rule`, r);
  }
  check('bands', learn.bands);
});

test('B2 Four: nearly every knob has help', () => {
  const c = coverage(learn, b2);
  assert.ok(c.covered / c.total >= 0.98, `${c.covered}/${c.total}, missing ${c.missing}`);
});

test('MS-60B+: nearly every knob has help', () => {
  const c = coverage(learn, ms);
  assert.ok(c.covered / c.total >= 0.98, `${c.covered}/${c.total}, missing ${c.missing}`);
});

test('G2 Four: at least 90% of knobs have help', () => {
  const c = coverage(learn, g2);
  assert.ok(c.covered / c.total >= 0.9, `${c.covered}/${c.total}`);
});

test('rules pick the meaning by category, effect and knob type', () => {
  const time = explainKnob(learn, byId.get('slow-attack'), param('slow-attack', 'TIME'));
  assert.equal(time.from, 'rule');
  assert.match(time.text, /swell/);
  const comp = explainKnob(learn, byId.get('ts-boost-drive'), param('ts-boost-drive', 'COMP'));
  assert.match(comp.text, /clipping/);
  const bright = explainKnob(learn, byId.get('ag-750'), param('ag-750', 'BRIGHT'));
  assert.match(bright.text, /switch/);
  assert.equal(bright.low, undefined, 'list knobs get no low/high hints');
  const gain = explainKnob(learn, byId.get('ag-750'), param('ag-750', 'GAIN'));
  assert.equal(gain.from, 'glossary');
  assert.ok(gain.low && gain.high && gain.position);
});

test('frequency-named knobs use the EQ band text', () => {
  const eq = all.find((e) => e.params.some((p) => p.name === '400Hz'));
  const help = explainKnob(learn, eq, eq.params.find((p) => p.name === '400Hz'));
  assert.equal(help.from, 'band');
});

test('per-effect notes win over the glossary', () => {
  const data = { ...learn, effects: { 'ag-750': { text: 'Own.', source: 'guess', knobs: { GAIN: { text: 'Own gain.', source: 'guess' } } } } };
  assert.equal(explainKnob(data, byId.get('ag-750'), param('ag-750', 'GAIN')).text, 'Own gain.');
  assert.equal(explainEffect(data, byId.get('ag-750')).from, 'effect');
});

test('effects fall back to their category text', () => {
  const help = explainEffect(learn, byId.get('dynamic-compressor'));
  assert.equal(help.from, 'category');
  assert.equal(help.text, learn.categories.DYNAMICS.text);
});

test('unknown knobs and missing data give null', () => {
  assert.equal(explainKnob(learn, byId.get('ag-750'), { name: 'NOPE', type: 'range', min: 0, max: 1 }), null);
  assert.equal(explainKnob(null, byId.get('ag-750'), param('ag-750', 'GAIN')), null);
  assert.equal(explainEffect(learn, { id: 'x', category: 'NOPE' }), null);
});

test('position words', () => {
  const p = { type: 'range', min: 0, max: 100 };
  assert.equal(positionWord(p, 5), 'very low');
  assert.equal(positionWord(p, 30), 'low');
  assert.equal(positionWord(p, 50), 'middle');
  assert.equal(positionWord(p, 70), 'high');
  assert.equal(positionWord(p, 95), 'very high');
  const eq = { type: 'range', min: -12, max: 12 };
  assert.equal(positionWord(eq, -3), 'cut');
  assert.equal(positionWord(eq, 0), 'flat');
  assert.equal(positionWord(eq, 4), 'boost');
  assert.equal(positionWord({ type: 'list', values: ['A'] }, 'A'), null);
});

test('describeValue uses the hint on the matching side', () => {
  const gp = param('ag-750', 'GAIN');
  const help = explainKnob(learn, byId.get('ag-750'), gp);
  assert.equal(describeValue(help, gp, 15), `15 of ${gp.min}–${gp.max}: very low. ${help.low}`);
  assert.equal(describeValue(help, gp, 50), `50 of ${gp.min}–${gp.max}: middle.`);
  const tp = byId.get('delay').params.find((p) => p.name === 'TIME');
  const timeHelp = explainKnob(learn, byId.get('delay'), tp);
  assert.equal(timeHelp.position, false);
  assert.equal(describeValue(timeHelp, tp, 300), null);
});
