// "Listen" (#94): js/preview-plan.js and js/preview-loops.js. The Web Audio
// part (js/preview-audio.js) needs a browser and is not tested here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planFor, planChain, chainShape, notSimulated, knobs, hzOf, shaperCurve, reverbImpulse } from '../js/preview-plan.js';
import { CURVE_RANGE, VOICED_CURVES } from '../js/preview-voicing.js';
import { LOOPS, loopsFor, renderLoop, LOOP_SECONDS } from '../js/preview-loops.js';
import { startValues } from '../js/library.js';
import { createRng } from '../js/random.js';
import { randomValues } from '../js/generator.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const b2 = read('../vendor/msplus-kit/data/b2four/effects.json').effects;
const g2 = read('../vendor/msplus-kit/data/g2four/effects.json').effects;
const find = (list, name) => list.find((e) => e.name === name);
const KINDS = new Set(['pass', 'eq', 'comp', 'envfilter', 'drive', 'amp', 'chorus', 'phaser', 'tremolo', 'pan', 'ring', 'pitch', 'delay', 'reverb', 'octave', 'vibe', 'gate', 'swell', 'synth']);
const FREQ_KEYS = ['freq', 'base', 'toneHz', 'dampHz', 'cabLowpass', 'cabHighpass', 'smoothHz', 'trackHz', 'baseHz'];

// Every number in a plan must be usable by Web Audio.
function checkPlan(plan, where) {
  assert.ok(KINDS.has(plan.kind), `${where}: kind ${plan.kind}`);
  const walk = (v, path) => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${where} ${path} = ${v}`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(plan, '');
  for (const key of FREQ_KEYS) if (key in plan) assert.ok(plan[key] >= 1 && plan[key] <= 24000, `${where} ${key} = ${plan[key]}`);
  for (const b of plan.bands ?? []) {
    assert.ok(b.freq >= 10 && b.freq <= 24000, `${where} band ${b.freq}`);
    // Amps with their original's EQ (#178) may cut up to 30 dB (B-15 treble).
    assert.ok(Math.abs(b.gain) <= (plan.eqSource ? 30 : 15), `${where} band gain ${b.gain}`);
  }
  if ('feedback' in plan) assert.ok(Math.abs(plan.feedback) < 1, `${where} feedback ${plan.feedback}`);
  if ('wet' in plan) assert.ok(plan.wet >= 0 && plan.wet <= 1, `${where} wet ${plan.wet}`);
  if ('dry' in plan) assert.ok(Math.abs(plan.dry) <= 1, `${where} dry ${plan.dry}`);
  if ('out' in plan) assert.ok(plan.out >= 0 && plan.out <= 8, `${where} out ${plan.out}`);
  if ('timeMs' in plan) assert.ok(plan.timeMs >= 1 && plan.timeMs <= 4000, `${where} timeMs ${plan.timeMs}`);
  if ('decay' in plan) assert.ok(plan.decay > 0 && plan.decay <= 12, `${where} decay ${plan.decay}`);
  if ('preGain' in plan && !Array.isArray(plan.stages)) assert.ok(plan.preGain >= 1 && plan.preGain <= 100, `${where} preGain ${plan.preGain}`);
  // Voiced drives (#170): clipping stages with the original's gains, fixed filters in range.
  if (Array.isArray(plan.stages)) {
    assert.ok(plan.stages.length >= 1 && plan.stages.length <= 3, `${where} stages`);
    for (const s of plan.stages) {
      assert.ok(s.gain > 0 && s.gain * CURVE_RANGE <= 2400, `${where} stage gain ${s.gain}`);
      assert.ok(VOICED_CURVES.includes(s.curve), `${where} stage curve ${s.curve}`);
      for (const f of s.filters) assert.ok(f.freq >= 10 && f.freq <= 24000 && Math.abs(f.gain ?? 0) <= 18, `${where} stage filter ${f.freq}`);
    }
    for (const f of plan.post ?? []) assert.ok(f.freq >= 10 && f.freq <= 24000, `${where} post filter ${f.freq}`);
    assert.ok(plan.preGain >= 1, `${where} preGain ${plan.preGain}`);
  }
}

for (const [pedal, effects, guitar] of [['B2 Four', b2, false], ['G2 Four', g2, true]]) {
  test(`${pedal}: every effect gets a usable plan, at start values and at random values`, () => {
    const rng = createRng(11);
    for (const effect of effects) {
      checkPlan(planFor(effect, startValues(effect), { guitar }), effect.id);
      for (let i = 0; i < 5; i++) checkPlan(planFor(effect, randomValues(effect, rng), { guitar }), `${effect.id} random`);
    }
  });

  test(`${pedal}: most effects are simulated; the rest are named as heard dry`, () => {
    const plans = effects.map((e) => planFor(e, startValues(e), { guitar }));
    const passed = plans.filter((p) => p.kind === 'pass').length;
    assert.ok(passed / effects.length < 0.2, `${passed} of ${effects.length} pass through`);
    for (const category of ['DRIVE', 'DELAY', 'REVERB', 'MODULATION']) {
      for (const e of effects.filter((x) => x.category === category && !/ACOUSTIC/.test(x.name))) {
        assert.notEqual(planFor(e, startValues(e), { guitar }).kind, 'pass', e.name);
      }
    }
  });
}

test('knob reader: ranges, signed knobs, lists and frequency lists', () => {
  assert.equal(hzOf('1.5 kHz'), 1500);
  assert.equal(hzOf('800 Hz'), 800);
  assert.equal(hzOf('OFF'), null);
  const effect = {
    params: [
      { name: 'GAIN', type: 'range', min: 0, max: 100 },
      { name: 'BASS', type: 'range', min: -10, max: 10 },
      { name: 'MID-FREQ', type: 'list', values: ['500 Hz', '1.0 kHz'] },
      { name: 'DIST', type: 'list', values: ['OFF', '0', '50', '100'] },
      { name: 'VOL', type: 'range', min: 0, max: 100 },
    ],
  };
  const k = knobs(effect, { GAIN: 25, BASS: -5, 'MID-FREQ': '1.0 kHz', DIST: 'OFF', VOL: 80 });
  assert.equal(k.unit('GAIN'), 0.25);
  assert.equal(k.tilt('GAIN'), -0.5);
  assert.equal(k.tilt('BASS'), -0.5);
  assert.equal(k.value('MID-FREQ'), 1000);
  assert.equal(k.unit('DIST'), 0);
  assert.equal(k.level(), 1);
  assert.equal(k.unit('MISSING', 0.3), 0.3);
});

test('knobs move the sound the right way', () => {
  const drive = find(b2, 'BASS OVER DRIVE');
  const low = planFor(drive, { ...startValues(drive), GAIN: 5 });
  const high = planFor(drive, { ...startValues(drive), GAIN: 25 });
  assert.ok(high.preGain > low.preGain);

  const hall = find(b2, 'HALL REVERB');
  const decayParam = hall.params.find((p) => p.name === 'DECAY');
  const short = planFor(hall, { ...startValues(hall), DECAY: decayParam.min });
  const long = planFor(hall, { ...startValues(hall), DECAY: decayParam.max });
  assert.ok(long.decay > short.decay * 3);

  const delay = find(b2, 'DELAY');
  assert.equal(planFor(delay, { ...startValues(delay), TIME: 320, MODE: 'SHORT' }).timeMs, 320);

  const eq = find(b2, 'BASS GRAPHIC EQ');
  const bands = planFor(eq, { ...startValues(eq), '120Hz': 6, '4.5kHz': -3 }).bands;
  assert.deepEqual(bands.map((b) => [b.freq, b.gain]).slice(1, 2), [[120, 6]]);
  assert.equal(bands.find((b) => b.freq === 4500).gain, -3);

  const octaver = find(b2, 'BASS OCTAVER');
  const oct = planFor(octaver, { ...startValues(octaver), OCT: 100, DRY: 0 });
  assert.equal(oct.kind, 'octave');
  assert.equal(oct.sub1, 1);
  assert.equal(oct.dry, 0);
  assert.equal(oct.innerDry, 0);
  assert.equal(oct.style, 'clean');
  assert.equal(oct.trackHz, 100);
  assert.equal(planFor(octaver, { ...startValues(octaver), LO: 5, HI: 5 }).loDb, 0);
  assert.ok(planFor(octaver, { ...startValues(octaver), LO: 10 }).loDb > 0);
  const analog = find(b2, 'BASS ANALOG OCTAVER');
  const an = planFor(analog, { ...startValues(analog), OCT1: 100, MOD: 50, DRY: 80 });
  assert.deepEqual([an.style, an.minHz, an.mod, an.dry, an.innerDry], ['analog', 42, 0.5, 0.8, 0]);

  const vibe = find(b2, 'THE VIBE');
  const vp = planFor(vibe, { ...startValues(vibe), SPEED: 50, MODE: 'VIBRT' });
  assert.deepEqual([vp.kind, vp.speedHz, vp.chorus], ['vibe', 7.6, false]);
  assert.equal(planFor(vibe, { ...startValues(vibe), MODE: 'CHORS' }).chorus, true);
  const clone = find(b2, 'CLONE CHORUS');
  assert.ok(planFor(clone, { ...startValues(clone), TONE: 100 }).toneHz <= 7000);

  const swell = find(b2, 'SLOW ATTACK');
  assert.ok(planFor(swell, { ...startValues(swell), TIME: 40 }).attackMs > planFor(swell, { ...startValues(swell), TIME: 5 }).attackMs);
});

test('reverb styles (#184): plates start dense and stay bright, rooms and halls start with reflections, springs drip', () => {
  const sr = 16000;
  const energy = (a, from, to) => { let e = 0; for (let i = Math.round(from * sr); i < Math.round(to * sr); i++) e += a[i] * a[i]; return e; };
  const plate = reverbImpulse(sr, { decay: 2, toneHz: 12000, style: 'plate' })[0];
  const hall = reverbImpulse(sr, { decay: 2, toneHz: 12000, style: 'hall' })[0];
  // A plate is at full density in the first 10 ms; a hall's tail is still building.
  assert.ok(energy(plate, 0.002, 0.01) / energy(plate, 0.05, 0.06) > energy(hall, 0.002, 0.01) / energy(hall, 0.05, 0.06));
  // Late in the tail the plate keeps more top end: more sample-to-sample change.
  const rough = (a) => { let d = 0, e = 0; for (let i = 1.5 * sr; i < 1.7 * sr; i++) { d += (a[i] - a[i - 1]) ** 2; e += a[i] ** 2; } return d / e; };
  assert.ok(rough(plate) > rough(hall));
  const room = reverbImpulse(sr, { decay: 0.8, style: 'room' })[0];
  const peak = room.slice(0, Math.round(0.03 * sr)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak > 0.2, 'early reflections stand out');
  for (const style of ['plate', 'hall', 'room', 'spring', 'other']) {
    for (const ch of reverbImpulse(sr, { decay: 1.5, style })) for (const v of ch) assert.ok(Number.isFinite(v));
  }
  const plateFx = find(b2, 'PLATE REVERB');
  assert.equal(planFor(plateFx, startValues(plateFx)).style, 'plate');
});

test('pitch shifters (#186): each effect gets the right shifter, HARMONY intervals come from Zoom\'s table', () => {
  const shifters = { PITCHSHIFT: 'poly', 'BASS POLYPHONIC PITCH SHIFTER': 'poly', 'BASS MONO PITCH SHIFTER': 'mono', 'HARMONY PITCH SHIFTER': 'mono' };
  for (const [name, shifter] of Object.entries(shifters)) {
    const p = planFor(find(b2, name), startValues(find(b2, name)));
    assert.deepEqual([p.kind, p.shifter, p.voices.length], ['pitch', shifter, 1], name);
  }
  const detune = find(b2, 'BASS DETUNE');
  assert.equal(planFor(detune, startValues(detune)).shifter, undefined);
  const harmony = find(b2, 'HARMONY PITCH SHIFTER');
  const semis = (SCALE) => planFor(harmony, { ...startValues(harmony), SCALE }).voices[0].semitones;
  const scales = harmony.params.find((p) => p.name === 'SCALE').values;
  assert.deepEqual(scales.map(semis), [-9, -7, -5, -4, -3, 3, 4, 5, 7, 9]);
  const shift = find(b2, 'PITCHSHIFT');
  const tone = (TONE) => planFor(shift, { ...startValues(shift), TONE }).toneHz;
  assert.ok(tone(2) < tone(9));
});

test('moving filters (#188): direction, sensitivity and the generator at rest', () => {
  const plan = (list, name, values = {}, opts) => planFor(find(list, name), { ...startValues(find(list, name)), ...values }, opts);
  const wah = (SENSE) => plan(b2, 'BASS AUTO WAH', { SENSE });
  assert.deepEqual([wah(5).down, wah(-5).down], [false, true]);
  assert.equal(wah(5).sense, wah(-5).sense);
  assert.ok(wah(-9).sense > wah(-1).sense);
  assert.equal(plan(b2, 'AUTO FILTER', { MODE: 'DOWN' }).down, true);
  const mxr = (ATTACK) => plan(b2, 'ENVELOPE FILTER', { ATTACK }).attackMs;
  assert.ok(mxr(90) < mxr(10), 'ATTACK up = opens faster');
  // Nobody presses the foot switch: the filter rests at FREQ1, whatever FREQ2 says.
  const gen = (FREQ2) => plan(b2, 'ENVELOPE GENERATOR FILTER', { FREQ1: 50, FREQ2, TYPE: 'HPF4' });
  assert.deepEqual(gen(10), gen(90));
  assert.deepEqual(gen(10).bands.map((b) => b.type), ['highpass', 'highpass']);
  const seq = plan(b2, 'SEQUENCE FILTER', { STEP: 5, PATTERN: 2 });
  assert.deepEqual([seq.wave, seq.steps.length], ['steps', 5]);
  assert.equal(plan(g2, 'LFO FILTER', { WAVE: 'SAWUP' }, { guitar: true }).wave, 'sawup');
});

test('HARMONY follows KEY (#188): the plan carries the scale', () => {
  const fx = find(b2, 'HARMONY PITCH SHIFTER');
  const h = (SCALE, KEY) => planFor(fx, { ...startValues(fx), SCALE, KEY }).harmony;
  assert.deepEqual(h('3', 'G'), { root: 7, minor: false, steps: 2 });
  assert.deepEqual(h('-m', 'A'), { root: 9, minor: true, steps: -2 });
  assert.deepEqual(h('-6', 'C'), { root: 0, minor: false, steps: -5 });
});

test('chain plan: footswitch, shape and effects heard dry', () => {
  const byId = new Map(b2.map((e) => [e.id, e]));
  const comp = find(b2, 'DYNAMIC COMPRESSOR');
  const synth = find(b2, 'LOOP ROLL');
  const chorus = find(b2, 'CHORUS ONE');
  const slots = [
    { effectId: comp.id, name: comp.name, values: startValues(comp) },
    { effectId: synth.id, name: synth.name, values: startValues(synth) },
    { effectId: chorus.id, name: chorus.name, values: startValues(chorus), off: true },
  ];
  const planned = planChain(slots, byId);
  assert.deepEqual(planned.map((p) => p.plan.kind), ['comp', 'pass', 'chorus']);
  assert.equal(planned[2].off, true);
  assert.deepEqual(notSimulated(planned), [{ name: 'LOOP ROLL', reason: 'not simulated' }]);
  // Without AudioWorklet the synth is heard dry too.
  const bassSynth = find(b2, 'BASS SYNTHESIZER');
  const withSynth = planChain([{ effectId: bassSynth.id, name: bassSynth.name, values: startValues(bassSynth) }], byId);
  assert.deepEqual(notSimulated(withSynth), []);
  assert.deepEqual(notSimulated(withSynth, { noWorklet: true }).map((m) => m.name), ['BASS SYNTHESIZER']);

  // A knob turn keeps the shape (the sound updates in place); a new effect changes it.
  const turned = planChain([{ ...slots[0], values: { ...slots[0].values, VOL: 90 } }, slots[1], slots[2]], byId);
  assert.equal(chainShape(turned), chainShape(planned));
  assert.notEqual(chainShape(planChain(slots.slice(0, 2), byId)), chainShape(planned));
  assert.equal(chainShape([]), '');
});

test('clipper curves stay within -1..1 and the window fades to 0 at its ends', () => {
  for (const type of ['soft', 'hard', 'fuzz', 'octave', 'abs', 'window']) {
    const c = shaperCurve(type, 513);
    assert.equal(c.length, 513);
    for (const v of c) assert.ok(Math.abs(v) <= 1.0001, `${type} ${v}`);
  }
  const soft = shaperCurve('soft', 101);
  for (let i = 1; i < soft.length; i++) assert.ok(soft[i] >= soft[i - 1]);
  const w = shaperCurve('window', 101);
  assert.ok(w[0] < 1e-9 && w[100] < 1e-9 && Math.abs(w[50] - 1) < 1e-9);
  // Two taps half a cycle apart add up to 1.
  assert.ok(Math.abs(w[25] + w[75] - 1) < 1e-9);
});

test('reverb impulse: same settings give the same impulse, and it dies away', () => {
  const a = reverbImpulse(8000, { decay: 1, toneHz: 4000 });
  const b = reverbImpulse(8000, { decay: 1, toneHz: 4000 });
  assert.equal(a.length, 2);
  assert.equal(a[0].length, 9600);
  assert.deepEqual(a[0], b[0]);
  const energy = (x, from, to) => x.slice(from, to).reduce((s, v) => s + v * v, 0);
  assert.ok(energy(a[0], 0, 800) > 1000 * energy(a[0], 8800, 9600));
  assert.ok(reverbImpulse(8000, { decay: 2, gated: true })[0].length <= 0.35 * 8000);
});

test('loops: bass loops for the B2, guitar loops for the G2', () => {
  assert.ok(loopsFor('bass').length >= 2);
  assert.ok(loopsFor('guitar').length >= 2);
  assert.equal(new Set(LOOPS.map((l) => l.id)).size, LOOPS.length);
});

test('loops render the same every time, peak at -6 dB and loop cleanly', () => {
  const sr = 16000;
  for (const loop of LOOPS) {
    const a = renderLoop(loop.id, sr);
    assert.equal(a.length, Math.round(LOOP_SECONDS * sr));
    let peak = 0;
    for (const v of a) {
      assert.ok(Number.isFinite(v));
      peak = Math.max(peak, Math.abs(v));
    }
    assert.ok(Math.abs(peak - 0.5) < 1e-6, `${loop.id} peak ${peak}`);
    assert.deepEqual(renderLoop(loop.id, sr).subarray(0, 2000), a.subarray(0, 2000));
    // Quiet at the very end, so the loop point doesn't click.
    const tail = a.subarray(a.length - 50).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(tail < 0.05, `${loop.id} tail ${tail}`);
  }
});

test('the fingers groove starts on a low E (41.2 Hz)', () => {
  const sr = 16000;
  const x = renderLoop('bass-fingers', sr).subarray(800, 800 + 4000);
  let best = 0;
  let bestLag = 0;
  for (let lag = 250; lag <= 600; lag++) {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    if (s > best) { best = s; bestLag = lag; }
  }
  const hz = sr / bestLag;
  assert.ok(Math.abs(hz - 41.2) < 1.5, `${hz} Hz`);
});
