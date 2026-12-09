import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stylesForEffects, fitValues, borrowPresets } from '../js/pedal-data.js';
import { loadPedalData } from './helpers/pedal-data.js';
import { PEDALS } from '../js/pedals.js';
import { readFileSync } from 'node:fs';

const raw = JSON.parse(readFileSync(new URL('../data/styles.json', import.meta.url), 'utf8'));
const B2 = loadPedalData(PEDALS.b2four);
const MS = loadPedalData(PEDALS.ms60bplus);

test('stylesForEffects keeps everything when the pedal has every effect', () => {
  assert.deepEqual(stylesForEffects(raw, B2.byId), raw);
  assert.equal(stylesForEffects(null, B2.byId), null);
});

test('stylesForEffects drops missing choices and empty slots, also in modifiers', () => {
  const styles = {
    genres: [{ id: 'g', slots: [
      { choices: [{ effect: 'dynamic-compressor' }, { effect: 'plate-reverb' }] },
      { choices: [{ effect: 'plate-reverb' }] },
    ] }],
    playingStyles: [{ id: 'p', set: {} }],
    tones: [{ id: 't', add: [{ choices: [{ effect: 'hd-hall-reverb' }] }] }],
  };
  const fitted = stylesForEffects(styles, MS.byId);
  assert.deepEqual(fitted.genres[0].slots, [{ choices: [{ effect: 'dynamic-compressor' }] }]);
  assert.deepEqual(fitted.tones[0].add, []);
  assert.deepEqual(fitted.playingStyles, styles.playingStyles);
});

test('fitValues keeps shared knobs, drops the B2 BLEND and sets CABINET to the middle', () => {
  const amp = MS.byId.get('fliptop');
  const values = fitValues(amp, { GAIN: 20, VOL: 70, BLEND: 100, ULTRA: 'LOW', BRIGHT: 'ON', BASS: 3, MID: -2, TREBLE: 1.5 });
  assert.deepEqual(values, { GAIN: 20, VOL: 70, CABINET: 50, ULTRA: 'LOW', BRIGHT: 'ON', BASS: 3, MID: -2, TREBLE: 1.5 });
  assert.equal(fitValues(MS.byId.get('b-man100'), {}).CABINET, 55);
});

test('borrowPresets leaves out presets with effects the pedal lacks', () => {
  const presets = [
    { id: 'a', slots: [{ effect: 'dynamic-compressor', values: { SENSE: 6, ATTACK: 'FAST', TONE: 55, VOL: 70 } }] },
    { id: 'b', slots: [{ effect: 'plate-reverb', values: {} }] },
  ];
  assert.deepEqual(borrowPresets(presets, MS.byId).map((p) => p.id), ['a']);
});
