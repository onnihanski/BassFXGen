// "Listen" (#94): computed speaker cabinets in js/preview-cabinet.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CABINETS, cabinetFor, cabinetDb, cabinetImpulse } from '../js/preview-cabinet.js';

const SR = 48000;
const responseDb = (h, hz) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < h.length; i++) {
    const a = (-2 * Math.PI * hz * i) / SR;
    re += h[i] * Math.cos(a);
    im += h[i] * Math.sin(a);
  }
  return 20 * Math.log10(Math.hypot(re, im));
};

test('each cabinet impulse sounds like its curve, front-loaded and finite', () => {
  for (const id of Object.keys(CABINETS)) {
    const h = cabinetImpulse(id, SR);
    assert.equal(h.length, 2048);
    for (const v of h) assert.ok(Number.isFinite(v));
    for (const hz of [80, 500, 2500, 6000]) {
      assert.ok(Math.abs(responseDb(h, hz) - cabinetDb(CABINETS[id], hz)) < 1, `${id} ${hz} Hz`);
    }
    // Minimum phase: the energy comes right at the start.
    const energy = (from, to) => h.subarray(from, to).reduce((s, v) => s + v * v, 0);
    assert.ok(energy(0, 200) > 0.99 * energy(0, h.length), id);
  }
});

test('speakers roll off the top: guitar cabs above 5 kHz, a 15" lower still', () => {
  for (const id of Object.keys(CABINETS)) {
    assert.ok(cabinetDb(CABINETS[id], 10000) < -12, id);
    assert.ok(Math.abs(cabinetDb(CABINETS[id], 600)) < 3, id);
  }
  assert.ok(cabinetDb(CABINETS['1x15'], 4000) < cabinetDb(CABINETS['4x10'], 4000));
});

test('amps get a cabinet, preamps and other effects do not', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../vendor/msplus-kit/data/${f}/effects.json`, import.meta.url))).effects;
  for (const e of read('b2four')) {
    const cab = cabinetFor(e, false);
    if (e.category === 'BASS AMP') assert.ok(CABINETS[cab], e.name);
    else assert.equal(cab, null, e.name);
  }
  for (const e of read('g2four')) {
    const cab = cabinetFor(e, true);
    if (e.category === 'AMP') assert.ok(['4x12', '2x12', '1x12'].includes(cab), e.name);
    else assert.equal(cab, null, e.name);
  }
  assert.equal(cabinetFor({ name: 'AMPG SVT', category: 'BASS AMP' }, false), '8x10');
});
