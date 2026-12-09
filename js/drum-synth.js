// "Listen" drums (#109): a small drum kit made with oscillators and noise,
// and grooves written as step grids, so no samples, recordings or licences
// are needed. Pure: returns plain Float32Arrays; js/preview-audio.js plays them.
// It sounds like a drum machine sketch, not a drummer: the point is time and feel.

import { loopSeconds } from './preview-loops.js';

// Seeded noise in [-1, 1), the same every time.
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

// One drum hit as samples. Kinds: kick, snare, rim, hat, open, pedal, ride, click, accent.
export function renderHit(kind, sr) {
  const len = (s) => new Float32Array(Math.round(s * sr));
  const rand = noise(kind.length * 7919 + kind.charCodeAt(0));
  const decay = (i, seconds) => Math.exp(-i / (seconds * sr));
  // Bright noise: the difference of two samples drops the lows (a simple high-pass).
  const hiss = (out, seconds, gain) => {
    let prev = 0;
    for (let i = 0; i < out.length; i++) {
      const n = rand();
      out[i] += (n - prev) * 0.5 * gain * decay(i, seconds);
      prev = n;
    }
    return out;
  };
  const tone = (out, hz, seconds, gain) => {
    for (let i = 0; i < out.length; i++) out[i] += Math.sin((2 * Math.PI * hz * i) / sr) * gain * decay(i, seconds);
    return out;
  };
  switch (kind) {
    case 'kick': {
      const out = len(0.45);
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        // Pitch falls from 140 Hz to 48 Hz in the first ~60 ms.
        const hz = 48 + 92 * Math.exp(-i / (0.025 * sr));
        phase += (2 * Math.PI * hz) / sr;
        out[i] = Math.sin(phase) * decay(i, 0.16);
      }
      for (let i = 0; i < Math.round(0.003 * sr); i++) out[i] += rand() * 0.3;
      return out;
    }
    case 'snare': {
      const out = len(0.3);
      tone(out, 185, 0.05, 0.6);
      // Body noise: low-passed a little, so it isn't only hiss.
      let lp = 0;
      for (let i = 0; i < out.length; i++) {
        lp = 0.6 * lp + 0.4 * rand();
        out[i] += lp * 0.9 * decay(i, 0.09);
      }
      return out;
    }
    case 'rim': return tone(len(0.06), 1700, 0.012, 0.7);
    case 'hat': return hiss(len(0.08), 0.018, 0.8);
    case 'open': return hiss(len(0.35), 0.11, 0.7);
    case 'pedal': return hiss(len(0.06), 0.012, 0.5);
    case 'ride': {
      const out = len(0.9);
      hiss(out, 0.35, 0.25);
      for (const hz of [3150, 4270, 5390]) tone(out, hz, 0.4, 0.12);
      return out;
    }
    case 'click': return tone(len(0.03), 1000, 0.01, 0.9);
    case 'accent': return tone(len(0.03), 1500, 0.01, 1);
    default: throw new RangeError(`unknown drum: ${kind}`);
  }
}

// Rows: K kick, S snare, R rim, H closed hat, O open hat, P pedal hat, Y ride, C click.
// Each step: X loud, x normal, g ghost (soft), . rest. A bar is 4 beats; 16 steps
// = sixteenths, 12 steps = triplet eighths (shuffle and swing feel).
// Grooves are written for these loops, not copied from the pedal's patterns.
const ROW_KINDS = { K: 'kick', S: 'snare', R: 'rim', H: 'hat', O: 'open', P: 'pedal', Y: 'ride', C: 'click' };
const VELOCITY = { X: 1, x: 0.75, g: 0.28 };

export const GROOVES = [
  { id: 'eight', label: 'Rock 8ths', rows: {
    K: 'X.......X.x.....', S: '....X.......X...', H: 'x.x.x.x.x.x.x.x.' } },
  { id: 'sixteen', label: 'Funk 16ths', rows: {
    K: 'X.....x...X..x..', S: '....X..g.g..X..g', H: 'xgxgxgxgxgxgxgxg' } },
  { id: 'four', label: 'Four on the floor', rows: {
    K: 'X...X...X...X...', S: '....X.......X...', H: 'x...x...x...x...', O: '..x...x...x...x.' } },
  { id: 'punk', label: 'Punk', rows: {
    K: 'X.x...x.X.x...x.', S: '....X.......X...', H: 'x.x.x.x.x.x.x.x.' } },
  { id: 'metal', label: 'Metal double kick', rows: {
    K: 'xxxxxxxxxxxxxxxx', S: '....X.......X...', Y: 'x...x...x...x...' } },
  { id: 'onedrop', label: 'One drop', rows: {
    K: '........X.......', R: '........X.......', H: 'x.x.x.x.x.x.x.x.' } },
  { id: 'shuffle', label: 'Shuffle', rows: {
    K: 'X.....x.....', S: '...X.....X..', H: 'x.xx.xx.xx.x' } },
  { id: 'swing', label: 'Swing', rows: {
    K: 'g..g..g..g..', P: '...x.....x..', Y: 'x..x.xx..x.x' } },
  { id: 'click', label: 'Click only', rows: { C: 'X...x...x...x...' } },
];

// Pedal rhythm pattern (Operation Manual names) -> the nearest groove here.
// Waltzes and 5/4 fall back to a 4/4 groove, because the loops are in 4/4.
const BY_RHYTHM = [
  ['sixteen', ['16BEATS1', '16BEATS2', '16BEATS3', 'FUNK1', 'FUNK2', 'FUNKROCK', 'JAZZFUNK', 'R&B1', 'R&B2',
    '70S SOUL', '90S SOUL', 'HIPHOP', 'FUSION', 'BREAKS1', 'BREAKS2', 'BREAKS3', '2ND LINE']],
  ['four', ['DISCO', 'POP', 'EUROPOP', 'STEPPERS']],
  ['punk', ['PUNK', 'FASTPUNK', 'SKA']],
  ['metal', ['HEAVYMTL', 'MTLCORE']],
  ['onedrop', ['ONEDROP', 'ROCKERS']],
  ['shuffle', ['SHUFFLE1', 'SHUFFLE2', 'BLUES1', 'BLUES2', '12/8 GRV', 'ROCKABLY']],
  ['swing', ['SWING1', 'SWING2', 'JAZZ1', 'JAZZ2', 'JZWALTZ1', 'JZWALTZ2', 'WALTZ', 'CTWALTZ1', 'CTWALTZ2']],
  ['click', ['METRO', 'METRO3', 'METRO4', 'METRO5']],
];

export function grooveForRhythm(rhythm) {
  return BY_RHYTHM.find(([, names]) => names.includes(rhythm))?.[0] ?? 'eight';
}

// Add `hit` into `out` at `start`, wrapping past the end so a looped buffer
// keeps the tail of the last hit at its start.
function mixIn(out, hit, start, gain) {
  for (let i = 0; i < hit.length; i++) out[(start + i) % out.length] += hit[i] * gain;
}

// The groove as one 4-bar loop (same length as the bass loops at this tempo),
// mono, peaks at about -6 dBFS.
export function renderDrums(grooveId, sr, bpm, bars = 4) {
  const groove = GROOVES.find((g) => g.id === grooveId) ?? GROOVES[0];
  const out = new Float32Array(Math.round((loopSeconds(bpm) * sr * bars) / 4));
  const barSamples = out.length / bars;
  const hits = new Map();
  for (const [row, steps] of Object.entries(groove.rows)) {
    const kind = ROW_KINDS[row];
    if (!hits.has(kind)) hits.set(kind, renderHit(kind, sr));
    for (let bar = 0; bar < bars; bar++) {
      [...steps].forEach((ch, step) => {
        const velocity = VELOCITY[ch];
        if (!velocity) return;
        // The click marks bar 1 of 4 with a higher note.
        const hit = kind === 'click' && ch === 'X' ? hits.get('accent') ?? renderHit('accent', sr) : hits.get(kind);
        mixIn(out, hit, Math.round(bar * barSamples + (step * barSamples) / steps.length), velocity);
      });
    }
  }
  return normalise(out);
}

// One bar of four clicks (the first one higher) before the loop starts.
export function renderCountIn(sr, bpm) {
  const beat = (60 / bpm) * sr;
  const out = new Float32Array(Math.round(4 * beat));
  const click = renderHit('click', sr);
  const accent = renderHit('accent', sr);
  for (let b = 0; b < 4; b++) {
    const hit = b === 0 ? accent : click;
    const start = Math.round(b * beat);
    for (let i = 0; i < hit.length && start + i < out.length; i++) out[start + i] += hit[i];
  }
  return normalise(out);
}

function normalise(out) {
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return out;
}
