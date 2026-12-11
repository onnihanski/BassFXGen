// Listen level match (#168): js/preview-trim.js, the VOL taper in js/preview-plan.js
// and data/pedal-defaults.json. The measuring (js/preview-level.js) needs Web Audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultValues, rmsOf, trimFromRms, trimmable, applyTrims, MAX_TRIM_DB } from '../js/preview-trim.js';
import { planChain, planFor, volTaper } from '../js/preview-plan.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const defaults = read('../data/pedal-defaults.json');
const effectsOf = (pedal) => read(`../vendor/msplus-kit/data/${pedal}/effects.json`).effects;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('VOL taper: v/80 up to 80, then 1 + (v - 80)/40', () => {
  near(volTaper(0), 0);
  near(volTaper(40), 0.5);
  near(volTaper(80), 1);
  near(volTaper(100), 1.5);
  near(volTaper(120), 2);
  near(volTaper(Number.NaN), 0);
});

test('an effect plan uses the VOL taper for its output level', () => {
  const comp = effectsOf('b2four').find((e) => e.id === 'dynamic-compressor');
  const at = (vol) => planFor(comp, { SENSE: 5, ATTACK: 'FAST', TONE: 50, VOL: vol }).out;
  near(at(80), 1);
  near(at(100), 1.5);
  near(at(40), 0.5);
});

for (const pedal of ['b2four', 'ms60bplus']) {
  test(`pedal defaults for ${pedal} are real knob values`, () => {
    const effects = effectsOf(pedal);
    const byId = new Map(effects.map((e) => [e.id, e]));
    const part = defaults[pedal];
    assert.ok(Object.keys(part).length >= effects.length - 2, 'nearly every effect has defaults');
    for (const [id, knobs] of Object.entries(part)) {
      const effect = byId.get(id);
      assert.ok(effect, `${pedal}: ${id} is an effect`);
      for (const [name, value] of Object.entries(knobs)) {
        const p = effect.params.find((x) => x.name === name);
        assert.ok(p, `${pedal} ${id}: knob ${name}`);
        if (p.type === 'range') assert.ok(value >= p.min && value <= p.max, `${pedal} ${id} ${name} = ${value}`);
        else assert.ok(p.values.includes(value), `${pedal} ${id} ${name} = ${value}`);
      }
    }
  });
}

test('defaultValues fills every knob, from the defaults or the middle', () => {
  const effects = effectsOf('b2four');
  for (const effect of effects) {
    const values = defaultValues(effect, defaults.b2four);
    assert.ok(values, effect.id);
    for (const p of effect.params) assert.ok(values[p.name] !== undefined, `${effect.id} ${p.name}`);
  }
  const comp = effects.find((e) => e.id === 'dynamic-compressor');
  assert.deepEqual(defaultValues(comp, defaults.b2four), defaults.b2four['dynamic-compressor']);
  assert.equal(defaultValues(comp, defaults.g2four), null, 'no G2 defaults yet');
  const delay = effects.find((e) => e.id === 'delay');
  const time = delay.params.find((p) => p.name === 'TIME');
  assert.equal(defaultValues(delay, defaults.b2four).TIME, Math.round((time.min + time.max) / 2));
});

test('trimFromRms matches loudness within limits', () => {
  near(trimFromRms(0.2, 0.1), 2);
  near(trimFromRms(0.1, 0.2), 0.5);
  near(trimFromRms(0.2, 0), 1);
  near(trimFromRms(0, 0.2), 1);
  near(trimFromRms(1, 0.0001), 10 ** (MAX_TRIM_DB / 20));
  near(trimFromRms(0.0001, 1), 10 ** (-MAX_TRIM_DB / 20));
});

test('rmsOf averages over all channels', () => {
  near(rmsOf([new Float32Array([1, -1]), new Float32Array([0, 0])]), Math.sqrt(0.5));
  near(rmsOf([]), 0);
});

test('applyTrims scales output levels, but not passes or calibrated effects', () => {
  const effects = effectsOf('b2four');
  const byId = new Map(effects.map((e) => [e.id, e]));
  const slots = ['dynamic-compressor', 'loop-roll', 'room-reverb'].map((id) => ({
    effectId: id, values: defaultValues(byId.get(id), defaults.b2four),
  }));
  const planned = planChain(slots, byId);
  planned[2] = { ...planned[2], calibrated: ['VOL'] };
  const trims = new Map([['dynamic-compressor', 2], ['loop-roll', 2], ['room-reverb', 2]]);
  const out = applyTrims(planned, trims);
  near(out[0].plan.out, planned[0].plan.out * 2);
  assert.equal(out[1], planned[1], 'pass-through is left alone');
  assert.equal(trimmable(planned[1]), false);
  assert.equal(out[2], planned[2], 'calibrated level is left alone');
  assert.equal(applyTrims(planned, new Map()), planned);
});
