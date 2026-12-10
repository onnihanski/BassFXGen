// The real rig's MIDI and timing logic, with a pretend MIDI connection and sound
// card (no browser needed). The pedal's answer is a real patch dump.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createPedalRig } from '../js/calibration-rig.js';
import { sine } from '../js/calibration-dsp.js';
import { parseCurrentPatchDump, parsePTCF, patchToRecipe } from '../js/zoom-patch.js';
import { KNOWN_PEDALS, parseParamAck, toHex } from '../js/zoom-sysex.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const effects = load('../vendor/msplus-kit/data/b2four/effects.json').effects;
const midiMap = load('../vendor/msplus-kit/data/b2four/midi.json').effects;
const fixtures = load('./fixtures/b2four-patch-dumps.json');
const B2 = KNOWN_PEDALS[0];

// Dump 0: ZOOM NOISE REDUCTION alone in slot 0, at the pedal's defaults.
function dump0() {
  const [head, tail] = fixtures.dumps[0].hex.split(' ... ').map((t) => t.split(' ').map((h) => parseInt(h, 16)));
  return [...head, ...new Array(fixtures.totalLength - head.length - tail.length).fill(0), ...tail];
}

function fakeConnection() {
  const sent = [];
  return {
    pedal: B2,
    sent,
    async request(bytes, match) {
      sent.push(toHex(bytes));
      const b = Array.from(bytes);
      if (b[4] === 0x50) return match([0xf0, 0x52, 0x00, 0x6e, 0x00, 0x00, 0xf7]) ? [0xf0, 0x52, 0x00, 0x6e, 0x00, 0x00, 0xf7] : null;
      // Choosing an effect in slot 0 answers with the patch dump.
      if (b[4] === 0x64 && b[7] === 0 && b[8] === 1) return dump0();
      // Knob edits are echoed (64 20 01).
      if (b[4] === 0x64 && b[6] === 0x00) {
        const echo = [...b];
        echo[6] = 0x01;
        return parseParamAck(echo) && match(echo) ? echo : null;
      }
      return null;
    },
  };
}

function fakeAudio(latency = 500) {
  return {
    sampleRate: 48000,
    async playAndRecord(signal, extraSeconds) {
      const out = new Float32Array(signal.length + Math.round(extraSeconds * 48000));
      out.set(signal.subarray(0, Math.max(0, Math.min(signal.length, out.length - latency))).map((v) => v * 0.5), latency);
      return out;
    },
    async record(seconds) {
      return new Float32Array(Math.round(seconds * 48000)).fill(1e-4);
    },
  };
}

test('the pedal rig empties the other slots once, reads the defaults and sends only changed knobs', async () => {
  const connection = fakeConnection();
  const rig = createPedalRig({ connection, audio: fakeAudio(), midiMap, settleMs: 0 });
  const effect = effects.find((e) => e.id === 'zoom-noise-reduction');
  const { defaults, zoomId } = await rig.selectEffect(effect);
  const expected = patchToRecipe(parsePTCF(parseCurrentPatchDump(dump0()).data), effects, midiMap, 'b2four').recipe.slots[0].values;
  assert.deepEqual(defaults, expected);
  assert.equal(zoomId, midiMap['zoom-noise-reduction'].zoomId);
  assert.equal(connection.sent[0], 'F0 52 00 6E 50 F7', 'parameter edit enable first');
  assert.equal(connection.sent.filter((h) => / 64 20 00 0[1-4] 01 00 00 00 00 00 F7$/.test(h)).length, 4, 'slots 1-4 emptied');

  const before = connection.sent.length;
  await rig.setKnobs(effect, { ...defaults, DEPTH: defaults.DEPTH === 100 ? 0 : 100 });
  assert.equal(connection.sent.length - before, 1, 'one knob changed, one message');
  await rig.setKnobs(effect, { ...defaults, DEPTH: defaults.DEPTH === 100 ? 0 : 100 });
  assert.equal(connection.sent.length - before, 1, 'nothing changed, nothing sent');
  await rig.setOn(false);
  await rig.setOn(false);
  assert.equal(connection.sent.at(-1), 'F0 52 00 6E 64 20 00 00 00 00 00 00 00 00 F7', 'effect off, sent once');
  assert.equal(connection.sent.filter((h) => h.endsWith('00 00 00 00 00 00 F7') && h.includes('64 20 00 00 00 ')).length, 1);

  await rig.selectEffect(effect);
  assert.equal(connection.sent.filter((h) => / 64 20 00 0[1-4] 01 00 00 00 00 00 F7$/.test(h)).length, 4, 'not emptied again');
});

test('the pedal rig measures the latency and lines recordings up', async () => {
  const rig = createPedalRig({ connection: fakeConnection(), audio: fakeAudio(777), midiMap, settleMs: 0 });
  const { latencyMs, confidence } = await rig.measureLatency(-24);
  assert.ok(Math.abs(latencyMs - (777 / 48)) < 0.01, `latency ${latencyMs}`);
  assert.ok(confidence > 8);
  const tone = sine(110, 0.5, -12, 48000);
  const recording = await rig.play(tone);
  assert.equal(recording.length, tone.length);
  for (const i of [1000, 5000, 20000]) assert.ok(Math.abs(recording[i] - tone[i] * 0.5) < 1e-6, `sample ${i}`);
  assert.ok((await rig.inputLevelDb(0.2)) < -70);
});
