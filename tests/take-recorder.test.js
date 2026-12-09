import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinChunks, encodeWav, takeFileName, formatDuration, alignAndMix, roundTrip, chooseOffset } from '../js/take-recorder.js';
import { findLag, syncSignal } from '../js/calibration-dsp.js';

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


test('input is moved earlier by the lag and mixed with the drums', () => {
  const input = f(0, 0, 0, 1, 2, 3);
  const drums = f(10, 20, 30, 40, 50, 60);
  const [l, r] = alignAndMix(input, drums, 3);
  assert.deepEqual([...l], [11, 22, 33]);
  assert.deepEqual([...r], [...l]);
  assert.deepEqual([...alignAndMix(input, drums, 0, { drumGain: 0 })[0]], [0, 0, 0, 1, 2, 3]);
  assert.equal(alignAndMix(input, drums, 99)[0].length, 0);
});

test('round trip from a loopback recording', () => {
  const sr = 8000;
  const sync = syncSignal(sr, -12);
  const pad = (x, lead, total) => { const o = new Float32Array(total); o.set(x, lead); return o; };
  const total = sync.length + 2000;
  // The reference shows up 37 samples in (the recorder started a little early),
  // the input 37 + 180 samples in (22.5 ms round trip), a bit quieter.
  const ref = pad(sync, 37, total);
  const input = pad(sync.map((v) => v * 0.3), 217, total);
  const rt = roundTrip(input, ref, sync, sr, findLag);
  assert.equal(rt.samples, 180);
  assert.equal(rt.ms, 22.5);
  assert.ok(rt.confidence > 8);
  assert.ok(rt.match > 0.99);
  // A loud unrelated tone in the input is not taken for the burst.
  const tone = new Float32Array(total).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr));
  assert.ok(roundTrip(tone, ref, sync, sr, findLag).match < 0.3);
});

test('offset: set here, then calibration, then browser estimate', () => {
  assert.deepEqual(chooseOffset({ manualMs: 12, calibrationMs: 30, estimateMs: 50 }), { ms: 12, from: 'set here' });
  assert.deepEqual(chooseOffset({ manualMs: null, calibrationMs: 30, estimateMs: 50 }), { ms: 30, from: 'calibration page' });
  assert.deepEqual(chooseOffset({ manualMs: NaN, estimateMs: 50 }), { ms: 50, from: 'browser estimate' });
  assert.deepEqual(chooseOffset(), { ms: 0, from: 'none' });
});
