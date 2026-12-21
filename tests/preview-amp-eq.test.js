// "Listen" amp EQ from the originals' manuals (#178).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planFor } from '../js/preview-plan.js';
import { ampEqFor } from '../js/preview-amp-eq.js';
import { startValues } from '../js/library.js';

const load = (pedal) => {
  const d = JSON.parse(readFileSync(new URL(`../vendor/msplus-kit/data/${pedal}/effects.json`, import.meta.url)));
  return d.effects ?? d;
};
const b2 = load('b2four');
const byName = (name) => b2.find((e) => e.name === name);
const plan = (name, set = {}) => {
  const e = byName(name);
  return planFor(e, { ...startValues(e), ...set }, { guitar: false });
};
const find = (p, type, freq) => p.bands.find((b) => b.type === type && b.freq === freq);
const DOCUMENTED = ['AMPG SVT', 'FLIPTOP', 'AG 750', 'SMR400', 'EBH360', 'TE400SMX', 'MINI MARK-B', '1073 PREAMP'];

test('documented amps use their original EQ and say where it comes from', () => {
  for (const name of DOCUMENTED) {
    assert.ok(byName(name), name);
    const p = plan(name);
    assert.ok(p.eqSource && p.eqSource.length > 20, `${name} source`);
  }
  // Other amps keep the generic bands (or the tone stack).
  assert.equal(plan('AC 370').eqSource, null);
  assert.equal(plan('B-MAN100').bands.length, 0);
});

test('band count stays fixed while knobs turn (filters update in place)', () => {
  const e = byName('AMPG SVT');
  const n = plan('AMPG SVT').bands.length;
  for (const ultra of e.params.find((p) => p.name === 'ULTRA').values) assert.equal(plan('AMPG SVT', { ULTRA: ultra }).bands.length, n);
  const f = plan('FLIPTOP').bands.length;
  assert.equal(plan('FLIPTOP', { BRIGHT: 'ON', ULTRA: 'BOTH' }).bands.length, f);
  const c = plan('EBH360').bands.length;
  assert.equal(plan('EBH360', { CHARA: 'ON' }).bands.length, c);
});

test('SVT: knob ends reach the manual\'s boost and cut', () => {
  assert.equal(find(plan('AMPG SVT', { BASS: 20 }), 'lowshelf', 40).gain, 12);
  assert.equal(find(plan('AMPG SVT', { TREBLE: 20 }), 'highshelf', 4000).gain, 15);
  assert.equal(find(plan('AMPG SVT', { TREBLE: -20 }), 'highshelf', 4000).gain, -20);
  const mid = plan('AMPG SVT', { MID: -20, 'MID-FREQ': '800 Hz' }).bands.find((b) => b.type === 'peaking');
  assert.equal(mid.freq, 800);
  assert.equal(mid.gain, -20);
  assert.equal(find(plan('AMPG SVT', { ULTRA: 'HI' }), 'highshelf', 8000).gain, 9);
  assert.equal(find(plan('AMPG SVT', { ULTRA: 'OFF' }), 'highshelf', 8000).gain, 0);
  assert.equal(find(plan('AMPG SVT', { ULTRA: 'LOW' }), 'peaking', 500).gain, -10);
});

test('centre knobs are flat, switches off add nothing', () => {
  for (const name of ['AMPG SVT', 'FLIPTOP', 'SMR400', 'EBH360', 'TE400SMX', '1073 PREAMP']) {
    const e = byName(name);
    const flat = {};
    for (const p of e.params) {
      if (p.type === 'range' && p.min < 0) flat[p.name] = 0;
      if (p.type === 'list' && p.values.includes('OFF')) flat[p.name] = 'OFF';
    }
    if (name === 'SMR400') flat.ENHANCE = 0;
    if (name === 'EBH360') flat.BRIGHT = 0;
    for (const b of plan(name, flat).bands) if (b.type !== 'lowpass') assert.equal(Math.abs(b.gain), 0, `${name} ${b.type} ${b.freq}`);
  }
});

test('AG 750 is boost-only on BASS and TREBLE; EBH360 CHARA and TE400SMX pre-shape match the manuals', () => {
  assert.equal(find(plan('AG 750', { BASS: 0 }), 'lowshelf', 40).gain, 0);
  assert.equal(find(plan('AG 750', { BASS: 100 }), 'lowshelf', 40).gain, 12);
  assert.equal(find(plan('AG 750', { DEEP: 'ON' }), 'lowshelf', 30).gain, 3);
  const chara = plan('EBH360', { CHARA: 'ON' });
  assert.deepEqual([find(chara, 'lowshelf', 80).gain, find(chara, 'peaking', 900).gain, find(chara, 'highshelf', 7500).gain], [6, -2, 3]);
  const shape = plan('TE400SMX', { SHAPE: 1 });
  assert.deepEqual([find(shape, 'lowshelf', 50).gain, find(shape, 'peaking', 400).gain, find(shape, 'highshelf', 4000).gain], [8, -8, 8]);
});

test('1073 follows its frequency switches', () => {
  const p = plan('1073 PREAMP', { 'BASS-F': '220 Hz', 'MID-F': '3.2 kHz', 'TRBL-F': '16 kHz', BASS: 50, MID: -50, TREBLE: 50 });
  assert.deepEqual(p.bands.map((b) => [b.freq, b.gain]), [[220, 16], [3200, -18], [16000, 16]]);
});

test('Markbass VINTAGE closes the low-pass, SHAPE digs the 380 Hz notch', () => {
  const open = plan('MINI MARK-B', { VINTAGE: 0 }).bands.find((b) => b.type === 'lowpass').freq;
  const closed = plan('MINI MARK-B', { VINTAGE: 100 }).bands.find((b) => b.type === 'lowpass').freq;
  assert.ok(open > 15000 && closed < 2500);
  assert.equal(find(plan('MINI MARK-B', { SHAPE: 100 }), 'peaking', 380).gain, -10);
});

test('unknown names get no documented EQ', () => {
  assert.equal(ampEqFor('NOT AN AMP', {}), null);
});
