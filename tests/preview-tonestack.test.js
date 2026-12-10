// "Listen" (#94): the amp tone circuit in js/preview-tonestack.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CIRCUITS, circuitFor, analogCoefficients, bilinear, magnitude, toneStackFilter } from '../js/preview-tonestack.js';
import { planFor } from '../js/preview-plan.js';
import { startValues } from '../js/library.js';

const SR = 48000;
const db = (x) => 20 * Math.log10(x);

// |H(j 2 pi f)| of the analog circuit.
function analogMagnitude({ b, a }, hz) {
  const w = 2 * Math.PI * hz;
  const at = (coefs) => {
    let re = 0;
    let im = 0;
    coefs.forEach((c, k) => {
      const v = c * w ** k;
      [() => { re += v; }, () => { im += v; }, () => { re -= v; }, () => { im -= v; }][k % 4]();
    });
    return Math.hypot(re, im);
  };
  return at(b) / at(a);
}

test('the digital filter matches the analog circuit below 10 kHz', () => {
  for (const circuit of Object.values(CIRCUITS)) {
    for (const [t, m, l] of [[0.5, 0.5, 0.5], [1, 0, 0.2], [0.1, 1, 1]]) {
      const analog = analogCoefficients(circuit, t, m, l);
      const digital = bilinear(analog, SR);
      for (const hz of [50, 200, 1000, 5000]) {
        assert.ok(Math.abs(db(magnitude(digital, hz, SR)) - db(analogMagnitude(analog, hz))) < 0.5, `${hz} Hz`);
      }
    }
  }
});

test('the filters are stable: an impulse dies away', () => {
  for (const name of Object.keys(CIRCUITS)) {
    for (const knobs of [{ treble: 0, middle: 0, bass: 0 }, { treble: 1, middle: 1, bass: 1 }, { treble: 0.5, middle: 0.5, bass: 0.5 }]) {
      const { feedforward: b, feedback: a } = toneStackFilter(name, knobs, SR);
      const x = new Float64Array(SR);
      const y = new Float64Array(SR);
      x[0] = 1;
      for (let n = 0; n < SR; n++) {
        let v = 0;
        for (let k = 0; k < b.length; k++) if (n - k >= 0) v += b[k] * x[n - k];
        for (let k = 1; k < a.length; k++) if (n - k >= 0) v -= a[k] * y[n - k];
        y[n] = v;
      }
      const tail = y.subarray(SR - 1000).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      assert.ok(tail < 1e-6, `${name} ${JSON.stringify(knobs)} tail ${tail}`);
    }
  }
});

test('the knobs do what they say', () => {
  for (const name of Object.keys(CIRCUITS)) {
    const at = (knobs, hz) => db(magnitude(toneStackFilter(name, { treble: 0.5, middle: 0.5, bass: 0.5, ...knobs }, SR), hz, SR));
    assert.ok(at({ treble: 1 }, 5000) > at({ treble: 0 }, 5000) + 3, `${name} treble`);
    assert.ok(at({ bass: 1 }, 80) > at({ bass: 0 }, 80) + 3, `${name} bass`);
    assert.ok(at({ middle: 1 }, 500) > at({ middle: 0 }, 500) + 1, `${name} middle`);
    // Loudest frequency at noon is at unity.
    const noon = toneStackFilter(name, {}, SR);
    const peak = Math.max(...Array.from({ length: 40 }, (_, i) => magnitude(noon, 30 * 2 ** (i / 4), SR)));
    assert.ok(Math.abs(db(peak)) < 0.01, `${name} peak ${db(peak)}`);
  }
});

test('valve guitar amps get a circuit; bass amps mostly keep their EQ bands', () => {
  const g2 = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/g2four/effects.json', import.meta.url))).effects;
  const b2 = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;
  assert.equal(circuitFor('FD TWIN-R'), 'twin');
  assert.equal(circuitFor('MS 1959'), 'marshall');
  assert.equal(circuitFor('AMPG SVT'), null);
  for (const amp of g2.filter((e) => e.category === 'AMP')) {
    const plan = planFor(amp, startValues(amp), { guitar: true });
    if (plan.toneStack) {
      assert.ok(CIRCUITS[plan.toneStack.circuit], amp.name);
      assert.ok(!plan.bands.some((b) => b.type === 'lowshelf'), `${amp.name} has no separate bass band`);
    }
  }
  assert.ok(g2.filter((e) => e.category === 'AMP').filter((e) => planFor(e, startValues(e), { guitar: true }).toneStack).length >= 15);
  const svt = b2.find((e) => e.name === 'AMPG SVT');
  assert.equal(planFor(svt, startValues(svt)).toneStack, null);
});
