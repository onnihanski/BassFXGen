import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseAudio, profileFromFeatures, prepare, fft } from '../js/audio-analysis.js';
import * as S from './helpers/audio-synth.js';

const profileOf = (signal, instrument = 'bass') => profileFromFeatures(analyseAudio(S.input(signal), { instrument }));
const base = S.normalise(S.bassLine());
const clean = profileOf(base);

test('fft finds a pure tone in the right bin', () => {
  const n = 256;
  const re = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 10 * i) / n));
  const im = new Float64Array(n);
  fft(re, im);
  const mags = Array.from(re, (r, i) => Math.hypot(r, im[i]));
  assert.equal(mags.indexOf(Math.max(...mags.slice(0, n / 2))), 10);
});

test('prepare mixes to mono, makes a side channel and cuts the range', () => {
  const left = new Float32Array([1, 1, 1, 1]);
  const right = new Float32Array([0, 0, 1, 1]);
  const out = prepare([left, right], 2, 0.5, 2);
  assert.deepEqual(Array.from(out.mono), [0.5, 1, 1]);
  assert.deepEqual(Array.from(out.side), [0.5, 0, 0]);
});

test('a plain plucked line reads as clean, uncompressed and dry', () => {
  assert.equal(clean.profile.drive, 0);
  assert.ok(clean.profile.compression < 0.3);
  for (const key of ['modulation', 'delay', 'reverb', 'octave']) assert.equal(clean.profile[key], undefined, key);
});

test('a darker or brighter version moves the treble the right way', () => {
  const dark = profileOf(S.normalise(S.lowpass(base, 300)));
  const bright = profileOf(S.brighten(base, 800, 3));
  assert.ok(dark.profile.treble < clean.profile.treble - 0.4, `${dark.profile.treble} vs ${clean.profile.treble}`);
  assert.ok(bright.profile.treble > clean.profile.treble);
  assert.ok(dark.profile.bass > clean.profile.bass);
});

test('more clipping reads as more drive, and hard clipping as fuzz', () => {
  const od = profileOf(S.drive(base, 4)).profile;
  const dist = profileOf(S.drive(base, 15)).profile;
  const fuzz = profileOf(S.hardClip(base, 40)).profile;
  assert.ok(od.drive >= 0.2 && od.drive < dist.drive && dist.drive <= fuzz.drive, `${od.drive} ${dist.drive} ${fuzz.drive}`);
  assert.equal(od.driveType, 'overdrive');
  assert.equal(dist.driveType, 'distortion');
  assert.equal(fuzz.driveType, 'fuzz');
});

test('a compressor narrows the loudness range', () => {
  const comp = profileOf(S.squash(base)).profile;
  assert.ok(comp.compression >= 0.6, String(comp.compression));
  assert.equal(comp.drive, 0);
});

test('tremolo: rate and depth', () => {
  const long = S.normalise(S.bassLine({ gap: 1.2, length: 1.1 }));
  const { profile } = profileOf(S.tremolo(long, 5, 0.8));
  assert.equal(profile.modulation?.type, 'tremolo');
  assert.ok(profile.modulation.depth > 0.4);
  // 5 Hz on the 0.2-10 Hz log scale.
  assert.ok(Math.abs(profile.modulation.rate - 0.82) < 0.08, String(profile.modulation.rate));
});

test('a chorus on long notes reads as chorus-type modulation', () => {
  const long = S.normalise(S.bassLine({ seconds: 8, gap: 2.5, length: 2.4, fadeDbPerSec: 6 }));
  const { profile } = profileOf(S.chorus(long, 2, 4));
  assert.ok(['chorus', 'flanger', 'phaser'].includes(profile.modulation?.type), JSON.stringify(profile.modulation));
  // And the same notes without it have none.
  assert.equal(profileOf(long).profile.modulation, undefined);
});

test('echoes: delay time, repeats and mix', () => {
  const short = S.normalise(S.bassLine({ gap: 1.2, length: 0.2 }));
  const { profile, findings } = profileOf(S.echo(short, 350, 0.4, 0.5));
  assert.ok(Math.abs(profile.delay.timeMs - 350) <= 20, String(profile.delay.timeMs));
  assert.ok(profile.delay.repeat > 0.2);
  assert.ok(profile.delay.mix > 0.3);
  assert.equal(findings.find((f) => f.id === 'delay').confidence, 'high');
  assert.equal(profileOf(short).profile.delay, undefined);
});

test('a reverb tail after short notes reads as reverb', () => {
  const short = S.normalise(S.bassLine({ gap: 1.0, length: 0.25 }));
  const wet = profileOf(S.reverb(short, 1.8, 0.4)).profile;
  assert.ok(wet.reverb, 'reverb found');
  assert.equal(profileOf(short).profile.reverb, undefined);
  const longer = profileOf(S.reverb(short, 3, 0.4)).profile;
  assert.ok(longer.reverb.decay > wet.reverb.decay, `${longer.reverb.decay} vs ${wet.reverb.decay}`);
});

test('notes below the instrument range suggest an octave pedal', () => {
  assert.equal(profileOf(S.normalise(S.bassLine({ notes: [20, 24, 22] }))).profile.octave, 'down');
  const guitar = S.normalise(S.bassLine({ notes: [110, 147, 196, 165] }));
  assert.equal(profileOf(guitar, 'guitar').profile.octave, undefined);
  assert.equal(profileOf(S.normalise(S.bassLine({ notes: [55, 62, 49] })), 'guitar').profile.octave, 'down');
});

test('wide stereo hints at a chorus and warns about mixes', () => {
  const left = base;
  const right = base.map((v, i) => (base[i - 40] ?? 0) * 0.9 - v * 0.6);
  const { profile, warnings } = profileFromFeatures(analyseAudio(prepare([left, right], S.SR)));
  assert.equal(profile.modulation?.type, 'chorus');
  assert.ok(warnings.some((w) => /stereo/.test(w)));
});

test('silence and very short clips give a warning, not a profile', () => {
  const silent = profileOf(new Float32Array(S.SR * 2));
  assert.deepEqual(silent.profile, {});
  assert.match(silent.warnings[0], /silent/);
  const short = profileOf(base.slice(0, 1000));
  assert.match(short.warnings[0], /too short/);
});

test('every finding has a label, text and confidence', () => {
  for (const f of clean.findings) {
    assert.ok(f.id && f.label && f.text, JSON.stringify(f));
    assert.ok(['low', 'medium', 'high'].includes(f.confidence));
  }
});

test('profile values stay in their ranges', () => {
  for (const signal of [base, S.drive(base, 15), S.echo(base, 300, 0.6, 0.8)]) {
    const { profile } = profileOf(signal);
    for (const key of ['bass', 'mid', 'treble']) assert.ok(profile[key] >= -1 && profile[key] <= 1, key);
    for (const key of ['drive', 'compression']) assert.ok(profile[key] >= 0 && profile[key] <= 1, key);
    for (const part of [profile.delay, profile.reverb, profile.modulation].filter(Boolean)) {
      for (const [k, v] of Object.entries(part)) if (k !== 'timeMs' && k !== 'type') assert.ok(v >= 0 && v <= 1, k);
    }
  }
});
