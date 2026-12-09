import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinChunks, encodeWav, takeFileName, formatDuration } from '../js/take-recorder.js';

const f = (...v) => new Float32Array(v);

test('chunks join in order, mono chunks fill both channels, skip drops the start', () => {
  const chunks = [[f(1, 2), f(-1, -2)], [f(3), f(-3)], [f(4, 5)]];
  const [l, r] = joinChunks(chunks, 2);
  assert.deepEqual([...l], [1, 2, 3, 4, 5]);
  assert.deepEqual([...r], [-1, -2, -3, 4, 5]);
  assert.deepEqual([...joinChunks(chunks, 2, 3)[0]], [4, 5]);
  assert.deepEqual([...joinChunks(chunks, 1, 1)[0]], [2, 3, 4, 5]);
  assert.equal(joinChunks(chunks, 2, 99)[0].length, 0);
  assert.equal(joinChunks([], 2)[0].length, 0);
});

test('WAV header and 16-bit samples', () => {
  const buf = encodeWav([f(0, 1, -1, 2), f(0.5, -0.5, 0, -2)], 48000);
  const v = new DataView(buf);
  const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n));
  assert.equal(buf.byteLength, 44 + 4 * 2 * 2);
  assert.equal(str(0, 4), 'RIFF');
  assert.equal(v.getUint32(4, true), buf.byteLength - 8);
  assert.equal(str(8, 8), 'WAVEfmt ');
  assert.equal(v.getUint16(20, true), 1);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(28, true), 48000 * 4);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(str(36, 4), 'data');
  assert.equal(v.getUint32(40, true), 16);
  const s = (i) => v.getInt16(44 + i * 2, true);
  // Interleaved L R L R; out-of-range values are clipped.
  assert.deepEqual([s(0), s(1), s(2), s(3), s(4), s(5), s(6), s(7)], [0, 16384, 32767, -16384, -32768, 0, 32767, -32768]);
});

test('take names use local time, a short label and the tempo', () => {
  const d = new Date(2026, 11, 9, 21, 4);
  assert.equal(takeFileName(d, { label: 'Funk, Slap, seed 12', bpm: 104 }), 'bassfxgen-take-2026-12-09-2104-funk-slap-seed-12-104bpm.wav');
  assert.equal(takeFileName(d), 'bassfxgen-take-2026-12-09-2104.wav');
  assert.equal(takeFileName(d, { label: 'Ääni / Mörkö!' }), 'bassfxgen-take-2026-12-09-2104-aani-morko.wav');
});

test('durations', () => {
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(0.4), '0:00');
  assert.equal(formatDuration(300), '5:00');
});
