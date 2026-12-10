import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lookFor, knobPosition, knobAngle, contrastRatio, FALLBACK_LOOK } from '../js/pedal.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const ms = read('../vendor/msplus-kit/data/ms60bplus/effects.json').effects;
// Effects of every pedal. An effect several pedals have (same id) shares one look.
const effects = [...new Map([...b2, ...g2, ...ms].map((e) => [e.id, e])).values()];
const lookData = read('../data/looks.json');
const HEX = /^#[0-9a-f]{6}$/i;

test('every effect has its own look', () => {
  for (const e of effects) assert.ok(lookData.looks[e.id], `no look for ${e.id}`);
});

test('looks.json has no looks for unknown effects', () => {
  const ids = new Set(effects.map((e) => e.id));
  for (const id of Object.keys(lookData.looks)) assert.ok(ids.has(id), `unknown effect ${id}`);
});

test('no two effects look the same', () => {
  const seen = new Map();
  for (const [id, l] of Object.entries(lookData.looks)) {
    const key = [l.shape, l.body, l.knob, l.font].join('|');
    assert.ok(!seen.has(key), `${id} looks the same as ${seen.get(key)}`);
    seen.set(key, id);
  }
});

test('every look uses a known shape, knob and font, and valid colours', () => {
  for (const [id, l] of Object.entries(lookData.looks)) {
    assert.ok(lookData.shapes[l.shape], `${id} shape ${l.shape}`);
    assert.ok(lookData.knobs.includes(l.knob), `${id} knob ${l.knob}`);
    assert.ok(lookData.fonts.includes(l.font), `${id} font ${l.font}`);
    assert.ok(lookData.finishes.includes(l.finish), `${id} finish ${l.finish}`);
    assert.ok(lookData.decals.includes(l.decal), `${id} decal ${l.decal}`);
    if (l.art) {
      assert.ok(lookData.arts.includes(l.art), `${id} art ${l.art}`);
      assert.match(l.accent, HEX, `${id} accent`);
    }
    assert.match(l.ink, HEX, `${id} ink`);
    assert.equal(typeof l.body, 'string', `${id} body`);
    assert.ok(!/[;{}<>]|url\(/i.test(l.body), `${id} body must be a plain CSS background`);
    if (l.plate) assert.match(l.plate, HEX, `${id} plate`);
    if (l.frame) assert.match(l.frame, HEX, `${id} frame`);
  }
});

test('amp effects are drawn as amp heads, PEDAL effects as treadles', () => {
  for (const e of effects) {
    const { shape } = lookData.looks[e.id];
    if (e.category === 'BASS AMP' || e.category === 'AMP') assert.equal(shape, 'head', e.id);
    if (e.category === 'PEDAL') assert.equal(shape, 'treadle', e.id);
  }
});

test('pedals come in more than one size', () => {
  const widths = new Set(effects.map((e) => lookFor(e.id, lookData).width));
  assert.ok(widths.size >= 4);
});

test('lettering on a plain-colour body is readable (contrast 4.5:1)', () => {
  for (const [id, l] of Object.entries(lookData.looks)) {
    if (HEX.test(l.body)) assert.ok(contrastRatio(l.ink, l.body) >= 4.5, `${id} ${contrastRatio(l.ink, l.body).toFixed(2)}`);
  }
});

test('lookFor falls back for an unknown effect', () => {
  const l = lookFor('no-such-effect', lookData);
  assert.equal(l.body, FALLBACK_LOOK.body);
  assert.ok(l.width > 0 && l.columns > 0);
});

test('knobPosition maps range and list params to 0..1', () => {
  const range = { name: 'BASS', type: 'range', min: -20, max: 20 };
  assert.equal(knobPosition(range, -20), 0);
  assert.equal(knobPosition(range, 0), 0.5);
  assert.equal(knobPosition(range, 20), 1);
  const list = { name: 'ATTACK', type: 'list', values: ['CUT', 'FLAT', 'BOOST'] };
  assert.equal(knobPosition(list, 'CUT'), 0);
  assert.equal(knobPosition(list, 'FLAT'), 0.5);
  assert.equal(knobPosition(list, 'BOOST'), 1);
  assert.equal(knobPosition(list, 'NOPE'), 0);
});

test('knobAngle turns from -135 to +135 degrees', () => {
  assert.equal(knobAngle(0), -135);
  assert.equal(knobAngle(0.5), 0);
  assert.equal(knobAngle(1), 135);
  assert.equal(knobAngle(2), 135);
});

test('plateInk picks a readable text colour for every name plate', async () => {
  const { plateInk } = await import('../js/pedal.js');
  for (const [id, l] of Object.entries(lookData.looks)) {
    if (l.plate) assert.ok(contrastRatio(plateInk(l.plate), l.plate) >= 4.5, id);
  }
});

test('every illustration is drawn in pedal-art.js, and no effect shares one', async () => {
  const { ILLUSTRATIONS } = await import('../js/pedal-art.js');
  const used = Object.values(lookData.looks).map((look) => look.illustration).filter(Boolean);
  assert.ok(used.length >= 30, 'about 30 pedals have a signature drawing');
  for (const name of used) assert.ok(ILLUSTRATIONS.includes(name), `unknown illustration ${name}`);
  assert.equal(new Set(used).size, used.length);
  for (const look of Object.values(lookData.looks)) {
    if (look.illustrationColour) assert.match(look.illustrationColour, HEX);
  }
});
