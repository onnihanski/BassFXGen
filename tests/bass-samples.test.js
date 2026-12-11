// Recorded bass notes for Listen's loops (#172): js/bass-samples.js, the files
// in data/bass-samples/ and how js/preview-loops.js plays them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseWav, writeWav, banksFrom, loadBassBanks } from '../js/bass-samples.js';
import { LOOPS, renderLoop, recordedNeeds, pickTake } from '../js/preview-loops.js';
import { MIN_BPM, MAX_BPM } from '../js/practice-tempo.js';

const root = new URL('..', import.meta.url).pathname;
const dir = join(root, 'data/bass-samples');
const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
const files = Object.fromEntries(Object.entries(index.banks).map(([name, b]) => [name, parseWav(readFileSync(join(dir, b.file)))]));
const banks = banksFrom(index, files);
const midiHz = (n) => 440 * 2 ** ((n - 69) / 12);

// Level of frequency f in x (Hann-windowed DFT bin), dB.
function levelAt(x, sr, f) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
    re += x[i] * w * Math.cos((2 * Math.PI * f * i) / sr);
    im += x[i] * w * Math.sin((2 * Math.PI * f * i) / sr);
  }
  return 20 * Math.log10(Math.hypot(re, im) + 1e-12);
}

test('writeWav and parseWav round-trip 16-bit mono', () => {
  const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7) * 0.8);
  const back = parseWav(writeWav(x, 44100));
  assert.equal(back.sampleRate, 44100);
  assert.equal(back.data.length, 1000);
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(back.data[i] - x[i]) < 1e-4);
});

test('parseWav reads 24-bit stereo and rejects other files', () => {
  const frames = 3;
  const bytes = new Uint8Array(44 + frames * 6);
  const v = new DataView(bytes.buffer);
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + frames * 6, true); text(8, 'WAVE'); text(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, 48000, true);
  v.setUint32(28, 48000 * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); text(36, 'data'); v.setUint32(40, frames * 6, true);
  const put = (at, n) => { v.setUint8(at, n & 255); v.setUint8(at + 1, (n >> 8) & 255); v.setUint8(at + 2, (n >> 16) & 255); };
  put(44, 4194304); put(47, 4194304); // +0.5 both
  put(50, -4194304 & 0xffffff); put(53, 0); // -0.5 and 0 -> -0.25
  const wav = parseWav(bytes);
  assert.equal(wav.sampleRate, 48000);
  assert.ok(Math.abs(wav.data[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(wav.data[1] + 0.25) < 1e-6);
  assert.throws(() => parseWav(new TextEncoder().encode('not a wav file at all')), /Not a WAV/);
});

test('the files are CC0 and hold a take of every note the recorded loops play', () => {
  assert.equal(index.license, 'CC0-1.0');
  const needs = recordedNeeds(MIN_BPM);
  for (const loop of LOOPS.filter((l) => l.samples)) {
    const bank = banks[loop.samples];
    assert.ok(bank, `${loop.id}: bank ${loop.samples}`);
    for (const [note, plays] of Object.entries(needs[loop.samples])) {
      const takes = bank.notes[note];
      assert.ok(takes?.length, `${loop.samples}: note ${note}`);
      // The first take lasts the longest note at the slowest tempo.
      const longest = Math.max(...plays);
      assert.ok(takes[0].length >= longest * bank.sampleRate, `${loop.samples} ${note}: first take too short`);
    }
  }
});

test('every take is the note it says (fundamental, not an octave off)', () => {
  for (const [name, bank] of Object.entries(banks)) {
    for (const [note, takes] of Object.entries(bank.notes)) {
      const sr = bank.sampleRate;
      const x = takes[0].subarray(Math.round(0.1 * sr), Math.round(0.4 * sr));
      const f0 = midiHz(Number(note));
      // An octave-high take has nothing at f0 or 3*f0; a real low note does.
      assert.ok(levelAt(x, sr, f0) > levelAt(x, sr, f0 * 1.5) + 20, `${name} ${note}: no fundamental`);
      assert.ok(levelAt(x, sr, f0 * 3) > levelAt(x, sr, f0 * 2.5) + 20, `${name} ${note}: no 3rd harmonic`);
    }
  }
});

test('takes start quietly just before the attack (no click at the cut)', () => {
  for (const [name, bank] of Object.entries(banks)) {
    for (const [note, takes] of Object.entries(bank.notes)) {
      for (const take of takes) {
        assert.equal(take[0], 0, `${name} ${note}`);
        let peak = 0;
        for (let i = 0; i < Math.round(0.03 * bank.sampleRate); i++) peak = Math.max(peak, Math.abs(take[i]));
        assert.ok(peak > 0.05, `${name} ${note}: attack within 30 ms`);
        assert.ok(Math.abs(take[take.length - 1]) < 1e-3, `${name} ${note}: faded out`);
      }
    }
  }
});

test('recorded loops: every note starts on its beat, with no click before it', () => {
  const sr = 48000;
  for (const loop of LOOPS.filter((l) => l.samples)) {
    for (const bpm of [MIN_BPM, 100, MAX_BPM]) {
      const x = renderLoop(loop.id, sr, bpm, banks);
      let peak = 0;
      for (const v of x) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
      assert.ok(Math.abs(peak - 0.5) < 1e-6, 'peaks at -6 dBFS');
      const beat = 60 / bpm;
      for (const [, b, beats] of loop.notes) {
        const start = Math.round(b * beat * sr);
        if (start >= x.length) continue;
        let before = 0;
        let after = 0;
        // Just before the take's 3 ms lead-in, the previous note has been muted; the note peaks soon after its beat.
        for (let i = start - Math.round(0.006 * sr); i < start - Math.round(0.0035 * sr); i++) before = Math.max(before, Math.abs(x[i] ?? 0));
        for (let i = start; i < Math.min(x.length, start + Math.round(0.02 * sr)); i++) after = Math.max(after, Math.abs(x[i]));
        assert.ok(after > 0.05, `${loop.id} @${bpm}: note at beat ${b} sounds`);
        assert.ok(after > 10 * before, `${loop.id} @${bpm}: beat ${b} starts from quiet`);
        assert.ok(beats > 0);
      }
    }
  }
});

test('repeated notes go round the takes', () => {
  const takes = [new Float32Array(100), new Float32Array(50), new Float32Array(50)];
  assert.equal(pickTake(takes, 0, 40), takes[0]);
  assert.equal(pickTake(takes, 1, 40), takes[1]);
  assert.equal(pickTake(takes, 2, 40), takes[2]);
  assert.equal(pickTake(takes, 4, 40), takes[1]);
  assert.equal(pickTake(takes, 1, 80), takes[0], 'too short: the longest take');
});

test('slap and guitar loops keep the plucked-string model; no banks = the model too', () => {
  const sr = 24000;
  for (const loop of LOOPS.filter((l) => !l.samples)) {
    assert.deepEqual(renderLoop(loop.id, sr, 100, banks), renderLoop(loop.id, sr, 100));
  }
  const fingers = renderLoop('bass-fingers', sr, 100, banks);
  assert.notDeepEqual(fingers, renderLoop('bass-fingers', sr, 100));
  assert.deepEqual(renderLoop('bass-fingers', sr, 100, {}), renderLoop('bass-fingers', sr, 100));
});

test('loadBassBanks fetches the index and both files', async () => {
  const served = async (url) => {
    const path = new URL(url).pathname;
    const bytes = readFileSync(path);
    return { ok: true, status: 200, json: async () => JSON.parse(bytes), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
  const loaded = await loadBassBanks(served);
  assert.deepEqual(Object.keys(loaded).sort(), Object.keys(index.banks).sort());
  assert.equal(loaded.fingers.notes[28].length, banks.fingers.notes[28].length);
});
