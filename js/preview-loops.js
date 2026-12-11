// "Listen" (#94): short loops to play through a recipe, made in the browser
// with a plucked-string model (Karplus-Strong), so no recording or licence is
// needed. Pure: returns plain Float32Arrays; js/preview-audio.js plays them.
// Any tempo (#105): notes are written in beats, so the loop is re-timed, not stretched.
// Recorded notes (#172): the fingers and pick loops play real DI notes when the
// caller passes them (js/bass-samples.js loads them); otherwise, and for slap,
// the plucked-string model plays.

export const DEFAULT_BPM = 100;
const BARS = 4;
export const loopSeconds = (bpm = DEFAULT_BPM) => (BARS * 4 * 60) / bpm;
export const LOOP_SECONDS = loopSeconds(DEFAULT_BPM);

const midiHz = (n) => 440 * 2 ** ((n - 69) / 12);

// Notes: [midi note, start beat, length in beats, velocity?].
// Bass: E1 = 28, A1 = 33, D2 = 38, G2 = 43. The last bar leaves room for echoes and reverb tails.
const FINGERS = [
  [28, 0, 0.75], [28, 1, 0.45], [31, 1.5, 0.45], [33, 2, 0.95], [35, 3.5, 0.45],
  [28, 4, 0.75], [40, 5, 0.25, 0.7], [38, 5.5, 0.45], [35, 6, 0.45], [33, 6.5, 0.45], [31, 7, 0.95],
  [33, 8, 0.75], [33, 9, 0.45], [36, 9.5, 0.45], [38, 10, 0.95], [40, 11.5, 0.45],
  [28, 12, 1.5], [31, 14, 0.45], [33, 14.5, 0.45],
];
const PICKED = [
  ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b) => [28, b, 0.42]),
  ...[4, 4.5, 5, 5.5].map((b) => [28, b, 0.42]), [31, 6, 0.42], [31, 6.5, 0.42], [33, 7, 0.42], [33, 7.5, 0.42],
  ...[8, 8.5, 9, 9.5].map((b) => [36, b, 0.42]), ...[10, 10.5, 11, 11.5].map((b) => [38, b, 0.42]),
  [28, 12, 2],
];
// Slap: thumb on the low notes, pops an octave up (brighter, louder), ghost notes soft.
const SLAP = [
  [28, 0, 0.3, 1], [40, 0.75, 0.2, 1.1], [28, 1.25, 0.15, 0.4], [28, 1.5, 0.3, 1], [40, 2, 0.2, 1.1], [38, 2.5, 0.25, 0.9], [28, 3, 0.3, 1], [40, 3.5, 0.2, 1.1],
  [33, 4, 0.3, 1], [45, 4.75, 0.2, 1.1], [33, 5.25, 0.15, 0.4], [33, 5.5, 0.3, 1], [45, 6, 0.2, 1.1], [43, 6.5, 0.25, 0.9], [35, 7, 0.3, 1], [47, 7.5, 0.2, 1.1],
  [28, 8, 0.3, 1], [40, 8.75, 0.2, 1.1], [28, 9.25, 0.15, 0.4], [28, 9.5, 0.3, 1], [40, 10, 0.2, 1.1], [38, 10.5, 0.25, 0.9], [31, 11, 0.3, 1], [43, 11.5, 0.2, 1.1],
  [28, 12, 1.2, 1], [40, 13.5, 0.4, 1.1],
];
// Guitar: open chords strummed, one bar each (Em, C, G, D).
const CHORDS = { Em: [40, 47, 52, 55, 59, 64], C: [48, 52, 55, 60, 64], G: [43, 47, 50, 55, 59, 67], D: [50, 57, 62, 66] };
const STRUMS = [[0, 1.4, 1], [1.5, 0.9, 0.7], [2.5, 0.9, 0.8], [3.5, 0.45, 0.6]];
const CHORD_NOTES = ['Em', 'C', 'G', 'D'].flatMap((name, bar) => {
  const strums = bar === 3 ? [[0, 2.5, 1]] : STRUMS;
  return strums.flatMap(([b, len, vel], s) => CHORDS[name].map((n, i) => [n, bar * 4 + b + (s % 2 ? (CHORDS[name].length - i) : i) * 0.03, len, vel * 0.55]));
});
// Guitar riff in E minor pentatonic (E2 = 40).
const RIFF = [
  [52, 0, 0.45], [55, 0.5, 0.45], [57, 1, 0.45], [59, 1.5, 0.9], [57, 2.5, 0.45], [55, 3, 0.95],
  [52, 4, 0.45], [55, 4.5, 0.45], [57, 5, 0.45], [62, 5.5, 0.9], [59, 6.5, 0.45], [57, 7, 0.95],
  [52, 8, 0.45], [55, 8.5, 0.45], [57, 9, 0.45], [59, 9.5, 0.9], [62, 10.5, 0.45], [64, 11, 0.95],
  [64, 12, 1.8, 1.1],
];

// How each loop is played: pluckHz = how bright the pluck is (fingers dark, pick bright),
// fade = how fast a note dies (dB per second), body = a little sine fundamental for weight.
// samples = the bank of recorded notes it plays when it has them (#172).
export const LOOPS = [
  { id: 'bass-fingers', instrument: 'bass', label: 'Bass groove, fingers', notes: FINGERS, samples: 'fingers', pluckHz: 700, fade: 10, body: 0.35 },
  { id: 'bass-pick', instrument: 'bass', label: 'Bass eighths, pick', notes: PICKED, samples: 'pick', pluckHz: 2600, fade: 12, body: 0.25 },
  { id: 'bass-slap', instrument: 'bass', label: 'Bass slap (synthesized)', notes: SLAP, pluckHz: 5000, fade: 16, body: 0.3 },
  { id: 'guitar-chords', instrument: 'guitar', label: 'Guitar chords', notes: CHORD_NOTES, pluckHz: 3500, fade: 7, body: 0 },
  { id: 'guitar-riff', instrument: 'guitar', label: 'Guitar riff', notes: RIFF, pluckHz: 3000, fade: 6, body: 0 },
];

export const loopsFor = (instrument) => LOOPS.filter((l) => l.instrument === instrument);

// Small seeded noise source (same loop every time).
function noise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

// One plucked note added into `out` at `start` (samples).
function pluck(out, start, f0, seconds, sr, { pluckHz, fade, body, velocity, seed }) {
  const rand = noise(seed);
  // The averaging filter adds half a sample of delay, so the loop is half a sample shorter.
  const period = Math.max(2, Math.round(sr / f0 - 0.5));
  const a = Math.exp((-2 * Math.PI * pluckHz) / sr);
  const buf = new Float32Array(period);
  let lp = 0;
  for (let i = 0; i < period * 3; i++) {
    lp = (1 - a) * rand() + a * lp;
    buf[i % period] = lp;
  }
  // Brighter pluck (higher pluckHz) keeps more highs in the string too.
  const bright = Math.min(0.5, 0.25 + pluckHz / 20000);
  const length = Math.min(out.length - start, Math.round(seconds * sr));
  const mute = Math.round(0.012 * sr); // the player stops the string
  const fall = 10 ** (-fade / 20 / sr);
  let gain = velocity * 3;
  let prev = 0;
  for (let i = 0; i < length; i++) {
    const j = i % period;
    const v = buf[j];
    const env = i > length - mute ? (length - i) / mute : 1;
    const sine = body ? body * Math.sin((2 * Math.PI * f0 * i) / sr) * Math.min(1, i / (0.004 * sr)) : 0;
    // The sine dies with the string.
    out[start + i] += (v + sine / 2) * gain * env;
    gain *= fall;
    // Averaging filter: the string loses its highs with every round trip.
    buf[j] = 0.9995 * (bright * v + (1 - bright) * prev);
    prev = v;
  }
}

// Recorded notes (#172). Cubic (Catmull-Rom) read between two samples.
function readAt(x, t) {
  const i = Math.floor(t);
  const f = t - i;
  const a = x[i - 1] ?? 0;
  const b = x[i] ?? 0;
  const c = x[i + 1] ?? 0;
  const d = x[i + 2] ?? 0;
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

const MUTE_SECONDS = 0.015; // the player stops the string
const TAIL_SECONDS = 0.03; // a take that is shorter than the note fades out at its end

// Which take of a note plays: they go round in turn, so repeated notes differ
// like a player's do; a take too short for this note gives way to the longest.
export function pickTake(takes, turn, samplesNeeded) {
  const take = takes[turn % takes.length];
  if (take.length >= samplesNeeded) return take;
  return takes.reduce((a, b) => (b.length > a.length ? b : a));
}

// One recorded note added into `out` at `start` (samples). The nearest recorded
// pitch is played faster or slower when the bank has no take of this note.
function playRecorded(out, start, note, seconds, sr, bank, velocity, turn) {
  const have = Object.keys(bank.notes).map(Number);
  const nearest = have.reduce((a, b) => (Math.abs(b - note) < Math.abs(a - note) ? b : a));
  const step = (bank.sampleRate / sr) * 2 ** ((note - nearest) / 12); // take samples per output sample
  const pre = bank.pre / step; // the take starts a little before its attack
  const from = Math.round(start - pre);
  const length = Math.round(seconds * sr + pre);
  const take = pickTake(bank.notes[nearest], turn, length * step);
  const end = Math.min(length, Math.floor((take.length - 2) / step), out.length - from);
  const mute = Math.round(MUTE_SECONDS * sr);
  const tail = Math.round(TAIL_SECONDS * sr);
  const cut = end < length; // the take ran out (or the loop did) before the note ended
  for (let i = Math.max(0, -from); i < end; i++) {
    const left = end - i;
    const env = cut ? Math.min(1, left / tail) : Math.min(1, left / mute);
    out[from + i] += readAt(take, i * step) * velocity * env;
  }
}

// The loop as mono samples at sampleRate and bpm, peaks at about -6 dBFS.
// banks: recorded notes from js/bass-samples.js (optional).
export function renderLoop(id, sampleRate, bpm = DEFAULT_BPM, banks = null) {
  const loop = LOOPS.find((l) => l.id === id) ?? LOOPS[0];
  const BEAT = 60 / bpm;
  const out = new Float32Array(Math.round(loopSeconds(bpm) * sampleRate));
  const bank = loop.samples ? banks?.[loop.samples] : null;
  const turns = new Map(); // note -> how many times it has played
  loop.notes.forEach(([note, beat, beats, velocity = 1], i) => {
    const start = Math.round(beat * BEAT * sampleRate);
    if (start >= out.length) return;
    if (bank) {
      const turn = turns.get(note) ?? 0;
      turns.set(note, turn + 1);
      playRecorded(out, start, note, beats * BEAT, sampleRate, bank, velocity, turn);
      return;
    }
    pluck(out, start, midiHz(note), beats * BEAT, sampleRate, {
      pluckHz: loop.pluckHz * (velocity > 1 ? 1.6 : 1),
      fade: loop.fade,
      body: loop.body,
      velocity,
      seed: i + 1,
    });
  });
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return out;
}

// Which takes the recorded loops need, for scripts/bass-samples.mjs: per bank and
// note, how long each play lasts at the slowest tempo (seconds), in loop order.
export function recordedNeeds(slowestBpm) {
  const needs = {};
  for (const loop of LOOPS.filter((l) => l.samples)) {
    const bank = (needs[loop.samples] ??= {});
    for (const [note, , beats] of loop.notes) (bank[note] ??= []).push((beats * 60) / slowestBpm);
  }
  return needs;
}
