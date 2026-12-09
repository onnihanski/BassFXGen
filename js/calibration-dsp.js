// Test signals and measurements for the calibration page (calibrate.html).
// Pure: arrays in, numbers out, no Web Audio and no DOM, so node --test can
// check that each measurement finds what a known signal holds.
//
// Every test ("probe") has a stimulus that the page plays into the pedal and
// an analysis of what comes back. The recording handed to an analysis is
// already lined up with the stimulus (same start, same length).

import { fft } from './audio-analysis.js';
import { createRng } from './random.js';

// --- Small helpers -------------------------------------------------------------

export const dbToGain = (db) => 10 ** (db / 20);
export const gainToDb = (gain) => 20 * Math.log10(Math.max(gain, 1e-12));
const powerToDb = (power) => 10 * Math.log10(Math.max(power, 1e-24));
const round1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const round3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

export function nextPow2(n) {
  let size = 1;
  while (size < n) size *= 2;
  return size;
}

function percentile(values, p) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
}

// RMS level in dBFS of x[from..to) (a full-scale sine is -3 dB).
export function rmsDb(x, from = 0, to = x.length) {
  let sum = 0;
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(x.length, Math.floor(to));
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return powerToDb(sum / Math.max(1, b - a));
}

export function peakOf(x) {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  return peak;
}

// Amplitude of one frequency in x[from..to), Hann-windowed (a sine of
// amplitude A gives A, whatever its phase).
export function toneAmplitude(x, from, to, hz, sampleRate) {
  const n = Math.max(1, Math.floor(to) - Math.floor(from));
  const w = (2 * Math.PI * hz) / sampleRate;
  let re = 0;
  let im = 0;
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    const v = x[Math.floor(from) + i] * win;
    re += v * Math.cos(w * i);
    im -= v * Math.sin(w * i);
    wsum += win;
  }
  return (2 * Math.hypot(re, im)) / wsum;
}

// Envelope in dB: RMS of frames of frameSec seconds.
export function envelopeDb(x, sampleRate, frameSec, from = 0, to = x.length) {
  const size = Math.max(1, Math.round(frameSec * sampleRate));
  const out = [];
  for (let at = from; at + size <= to; at += size) out.push(rmsDb(x, at, at + size));
  return out;
}

// --- Stimuli ---------------------------------------------------------------------

// A sine of peak level levelDb (dBFS), with short fades so it does not click.
export function sine(hz, seconds, levelDb, sampleRate, fadeSec = 0.01) {
  const n = Math.round(seconds * sampleRate);
  const amp = dbToGain(levelDb);
  const fade = Math.max(1, Math.round(fadeSec * sampleRate));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const edge = Math.min(1, i / fade, (n - 1 - i) / fade);
    out[i] = amp * edge * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  }
  return out;
}

// Exponential sine sweep (Farina) from f1 to f2 Hz.
export function logSweep(f1, f2, seconds, levelDb, sampleRate) {
  const n = Math.round(seconds * sampleRate);
  const k = Math.log(f2 / f1);
  const amp = dbToGain(levelDb);
  const fade = Math.round(0.02 * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const phase = ((2 * Math.PI * f1 * seconds) / k) * (Math.exp((t * k) / seconds) - 1);
    const edge = Math.min(1, i / fade, (n - 1 - i) / fade);
    out[i] = amp * edge * Math.sin(phase);
  }
  return out;
}

// White noise burst with a Hann shape, seeded so every run plays the same burst.
export function noiseBurst(seconds, levelDb, sampleRate, seed = 7) {
  const rng = createRng(seed);
  const n = Math.max(2, Math.round(seconds * sampleRate));
  const amp = dbToGain(levelDb);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    out[i] = amp * win * (rng.next() * 2 - 1);
  }
  return out;
}

// Join pieces (Float32Arrays or numbers of seconds of silence) into one signal.
export function concat(pieces, sampleRate) {
  const arrays = pieces.map((p) => (typeof p === 'number' ? new Float32Array(Math.round(p * sampleRate)) : p));
  const out = new Float32Array(arrays.reduce((sum, a) => sum + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

// --- Lining up the recording ------------------------------------------------------

// Where reference starts inside recorded: the lag (in samples, 0..maxLag) with the
// largest cross-correlation. confidence = peak / mean |correlation| (above ~8 is a
// clear hit). Uses FFTs, so long signals are fine.
export function findLag(recorded, reference, maxLag = recorded.length) {
  const size = nextPow2(recorded.length + reference.length);
  const ar = new Float64Array(size);
  const ai = new Float64Array(size);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  ar.set(recorded);
  br.set(reference);
  fft(ar, ai);
  fft(br, bi);
  // recorded * conj(reference), then the inverse FFT via the conjugate trick.
  for (let i = 0; i < size; i++) {
    const re = ar[i] * br[i] + ai[i] * bi[i];
    const im = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = re;
    ai[i] = -im;
  }
  fft(ar, ai);
  let best = 0;
  let bestValue = -Infinity;
  let sum = 0;
  const last = Math.min(maxLag, recorded.length - 1);
  for (let lag = 0; lag <= last; lag++) {
    const v = Math.abs(ar[lag]);
    sum += v;
    if (v > bestValue) {
      bestValue = v;
      best = lag;
    }
  }
  const mean = sum / (last + 1);
  return { lag: best, confidence: mean > 0 ? bestValue / mean : 0, inverted: ar[best] < 0 };
}

// --- Frequency response (sweep deconvolution) -------------------------------------

// Third-octave band centres used in every response measurement.
export const BANDS_HZ = [31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];

// The impulse response from a sweep and its recording: H = Y X* / (|X|^2 + eps).
// Harmonic distortion lands before time 0 (the end of the circular buffer) and is
// cut away by the window: [-preSec, +windowSec] around time 0.
export function impulseResponse(recorded, stimulus, sampleRate, windowSec = 0.3, preSec = 0.005) {
  const size = nextPow2(Math.max(recorded.length, stimulus.length) * 2);
  const yr = new Float64Array(size);
  const yi = new Float64Array(size);
  const xr = new Float64Array(size);
  const xi = new Float64Array(size);
  yr.set(recorded);
  xr.set(stimulus);
  fft(yr, yi);
  fft(xr, xi);
  let maxPower = 0;
  for (let i = 0; i < size; i++) maxPower = Math.max(maxPower, xr[i] * xr[i] + xi[i] * xi[i]);
  const eps = maxPower * 1e-6;
  for (let i = 0; i < size; i++) {
    const p = xr[i] * xr[i] + xi[i] * xi[i];
    const re = (yr[i] * xr[i] + yi[i] * xi[i]) / (p + eps);
    const im = (yi[i] * xr[i] - yr[i] * xi[i]) / (p + eps);
    yr[i] = re;
    yi[i] = -im; // conjugate for the inverse transform
  }
  fft(yr, yi);
  const pre = Math.round(preSec * sampleRate);
  const post = Math.round(windowSec * sampleRate);
  const ir = new Float64Array(pre + post);
  for (let i = 0; i < pre + post; i++) {
    const index = (i - pre + size) % size;
    // Half-Hann fades at both ends so the cut does not ring.
    const fadeIn = i < pre ? 0.5 - 0.5 * Math.cos((Math.PI * i) / pre) : 1;
    const tail = Math.round(post * 0.2);
    const fromEnd = pre + post - 1 - i;
    const fadeOut = fromEnd < tail ? 0.5 - 0.5 * Math.cos((Math.PI * fromEnd) / tail) : 1;
    ir[i] = (yr[index] / size) * fadeIn * fadeOut;
  }
  return ir;
}

// Magnitude of an impulse response in the third-octave bands, in dB (0 = unity).
// Bands outside [loHz, hiHz] (where the sweep had no energy) are null.
export function bandLevels(ir, sampleRate, loHz = 20, hiHz = sampleRate * 0.45) {
  const size = nextPow2(Math.max(ir.length, Math.round(sampleRate / 4)));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(ir);
  fft(re, im);
  const binHz = sampleRate / size;
  return BANDS_HZ.map((centre) => {
    const lo = centre / 2 ** (1 / 6);
    const hi = centre * 2 ** (1 / 6);
    if (lo < loHz || hi > hiHz) return null;
    let sum = 0;
    let count = 0;
    for (let k = Math.max(1, Math.floor(lo / binHz)); k <= Math.ceil(hi / binHz); k++) {
      const f = k * binHz;
      if (f < lo || f > hi) continue;
      sum += re[k] * re[k] + im[k] * im[k];
      count += 1;
    }
    if (count === 0) {
      // Very low bands with a short FFT: use the nearest bin.
      const k = Math.max(1, Math.round(centre / binHz));
      sum = re[k] * re[k] + im[k] * im[k];
      count = 1;
    }
    return round1(powerToDb(sum / count));
  });
}

// --- Harmonics and pitch -------------------------------------------------------

// Total harmonic distortion (%) of a steady tone at hz in x[from..to), plus the
// 2nd and 3rd harmonic in dB below the fundamental.
export function harmonicDistortion(x, from, to, hz, sampleRate, maxHarmonic = 10) {
  const fundamental = toneAmplitude(x, from, to, hz, sampleRate);
  let sum = 0;
  const levels = [];
  for (let h = 2; h <= maxHarmonic && h * hz < sampleRate * 0.45; h++) {
    const a = toneAmplitude(x, from, to, h * hz, sampleRate);
    levels[h] = a;
    sum += a * a;
  }
  return {
    fundamentalDb: round1(gainToDb(fundamental)),
    thdPct: round1((100 * Math.sqrt(sum)) / Math.max(fundamental, 1e-12)),
    h2Db: round1(gainToDb((levels[2] ?? 0) / Math.max(fundamental, 1e-12))),
    h3Db: round1(gainToDb((levels[3] ?? 0) / Math.max(fundamental, 1e-12))),
  };
}

// The strongest spectral peaks of x[from..to): [{ hz, db }] with db relative to the
// strongest, loudest first. Parabolic interpolation gives sub-bin frequencies.
export function spectralPeaks(x, from, to, sampleRate, { count = 4, floorDb = -40, minHz = 20 } = {}) {
  const n = Math.floor(to) - Math.floor(from);
  const size = nextPow2(Math.max(n * 4, 1 << 15));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < n; i++) re[i] = x[Math.floor(from) + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  const mag = new Float64Array(size / 2);
  for (let k = 0; k < size / 2; k++) mag[k] = powerToDb(re[k] * re[k] + im[k] * im[k]);
  const binHz = sampleRate / size;
  let top = -Infinity;
  for (let k = Math.ceil(minHz / binHz); k < mag.length; k++) top = Math.max(top, mag[k]);
  const peaks = [];
  // A peak must be the loudest point within ±minGap bins, so the skirts of one
  // windowed tone are not counted as more peaks.
  const minGap = Math.max(2, Math.round(8 / binHz));
  for (let k = Math.max(2, Math.ceil(minHz / binHz)); k < size / 2 - 1; k++) {
    if (mag[k] < top + floorDb || mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
    let isMax = true;
    for (let j = Math.max(1, k - minGap); j <= Math.min(size / 2 - 1, k + minGap); j++) {
      if (mag[j] > mag[k]) { isMax = false; break; }
    }
    if (!isMax) continue;
    const a = mag[k - 1];
    const b = mag[k];
    const c = mag[k + 1];
    const shift = (0.5 * (a - c)) / (a - 2 * b + c || 1);
    peaks.push({ hz: (k + shift) * binHz, db: b - 0.25 * (a - c) * shift });
  }
  peaks.sort((p, q) => q.db - p.db);
  return peaks.slice(0, count).map((p) => ({ hz: round1(p.hz), db: round1(p.db - peaks[0].db) }));
}

// --- Decay and echoes -------------------------------------------------------------

// How a burst dies away. x: recording that holds noiseSec of silence (to measure
// the noise floor), then the burst at burstAt seconds, then the tail.
// Returns { rt60 (s, from the Schroeder curve), echoMs, echoRatioDb, wetDb, endDb,
// selfOscillates }. echoMs is the first distinct repeat (null if none); echoRatioDb the
// level of the 2nd repeat against the 1st (feedback); wetDb the energy after the first
// 30 ms against the first 30 ms.
export function decayMeasures(x, sampleRate, { burstAt, noiseSec }) {
  const frameSec = 0.005;
  const frame = Math.round(frameSec * sampleRate);
  const noiseDb = rmsDb(x, 0, Math.round(noiseSec * sampleRate) - frame);
  const onset = Math.round(burstAt * sampleRate);
  const env = envelopeDb(x, sampleRate, frameSec, onset);
  const directDb = env.slice(0, Math.round(0.05 / frameSec)).reduce((m, v) => Math.max(m, v), -Infinity);
  const endDb = rmsDb(x, x.length - Math.round(0.2 * sampleRate)) - directDb;
  const selfOscillates = endDb > -20;

  const directAt = env.indexOf(directDb) * frameSec;

  // Schroeder backwards integration up to the last frame clearly above the noise
  // (gaps between echoes stay in), with the noise power taken off.
  let stop = 0;
  for (let i = env.length - 1; i >= 0; i--) {
    if (env[i] >= noiseDb + 6) { stop = i + 1; break; }
  }
  const noisePower = 10 ** (noiseDb / 10);
  const energy = new Float64Array(stop + 1);
  for (let i = stop - 1; i >= 0; i--) energy[i] = energy[i + 1] + Math.max(0, 10 ** (env[i] / 10) - noisePower);
  const edc = Array.from(energy.subarray(0, stop), (e) => powerToDb(e) - powerToDb(energy[0]));
  const timeAt = (db) => {
    const i = edc.findIndex((v) => v <= db);
    return i === -1 ? null : i * frameSec;
  };
  let rt60 = null;
  for (const [hiDb, loDb] of [[-5, -35], [-5, -25], [-5, -15]]) {
    const t1 = timeAt(hiDb);
    const t2 = timeAt(loDb);
    if (t1 !== null && t2 !== null && t2 > t1) {
      rt60 = (60 * (t2 - t1)) / (hiDb - loDb);
      break;
    }
  }
  if (selfOscillates) rt60 = null;

  // Distinct repeats: local maxima well above the frames just before them.
  const echoes = [];
  const skip = Math.round((directAt + 0.03) / frameSec);
  const reach = 4;
  for (let i = skip; i < env.length - reach; i++) {
    const v = env[i];
    if (v < noiseDb + 12 || v < directDb - 50) continue;
    let isPeak = true;
    for (let j = i - reach; j <= i + reach; j++) if (j !== i && env[j] > v) isPeak = false;
    let before = Infinity;
    for (let j = Math.max(0, i - 3 * reach); j < i - 1; j++) before = Math.min(before, env[j]);
    if (isPeak && v - before > 6) echoes.push({ at: i * frameSec - directAt, db: v });
  }
  const cut = Math.round((directAt + 0.03) / frameSec);
  let dryEnergy = 0;
  let wetEnergy = 0;
  env.forEach((v, i) => {
    const p = Math.max(0, 10 ** (v / 10) - noisePower);
    if (i < cut) dryEnergy += p;
    else if (i < stop) wetEnergy += p;
  });
  return {
    rt60: round3(rt60),
    echoMs: echoes.length ? Math.round(echoes[0].at * 1000) : null,
    echoRatioDb: echoes.length > 1 ? round1(echoes[1].db - echoes[0].db) : null,
    wetDb: wetEnergy > 0 ? round1(powerToDb(wetEnergy) - powerToDb(dryEnergy)) : null,
    endDb: round1(endDb),
    noiseDb: round1(noiseDb),
    selfOscillates,
  };
}

// --- Modulation ----------------------------------------------------------------

// The strongest repeat rate (Hz) of a series sampled every dt seconds, between
// minHz and maxHz, by autocorrelation. null if nothing repeats clearly.
export function repeatRate(series, dt, minHz = 0.2, maxHz = 15) {
  const mean = series.reduce((s, v) => s + v, 0) / series.length;
  const d = series.map((v) => v - mean);
  const energy = d.reduce((s, v) => s + v * v, 0);
  if (energy < 1e-9) return null;
  const minLag = Math.max(1, Math.floor(1 / (maxHz * dt)));
  const maxLag = Math.min(d.length - 2, Math.ceil(1 / (minHz * dt)));
  const corr = [];
  for (let lag = 0; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < d.length; i++) s += d[i] * d[i + lag];
    corr[lag] = s / energy;
  }
  // The first clear peak after the correlation has dipped below zero.
  let dipped = false;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] < 0) dipped = true;
    if (dipped && corr[lag] > 0.3 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      const a = corr[lag - 1];
      const b = corr[lag];
      const c = corr[lag + 1];
      const shift = (0.5 * (a - c)) / (a - 2 * b + c || 1);
      return 1 / ((lag + shift) * dt);
    }
  }
  return null;
}

// Pitch of a steady tone in frames: zero crossings with linear interpolation.
function framePitches(x, sampleRate, from, to, frameSec, hopSec) {
  const frame = Math.round(frameSec * sampleRate);
  const hop = Math.round(hopSec * sampleRate);
  const out = [];
  for (let at = from; at + frame <= to; at += hop) {
    let first = null;
    let last = null;
    let crossings = 0;
    for (let i = at + 1; i < at + frame; i++) {
      if (x[i - 1] < 0 && x[i] >= 0) {
        const t = i - 1 + -x[i - 1] / (x[i] - x[i - 1]);
        if (first === null) first = t;
        else crossings += 1;
        last = t;
      }
    }
    out.push(crossings > 0 ? (crossings * sampleRate) / (last - first) : NaN);
  }
  return out;
}

// What a modulation effect does to a steady tone of hz in x[from..to):
// loudness wobble (rate, depth p95-p5 in dB) and pitch wobble (rate, depth in cents, ±).
export function modulationMeasures(x, sampleRate, from, to, hz) {
  const dt = 0.01;
  // Envelope frames of four periods smooth out the tone itself.
  const frameSec = Math.max(0.01, 4 / hz);
  const env = [];
  const size = Math.round(frameSec * sampleRate);
  for (let at = from; at + size <= to; at += Math.round(dt * sampleRate)) env.push(rmsDb(x, at, at + size));
  const ampDepthDb = percentile(env, 0.95) - percentile(env, 0.05);
  const pitches = framePitches(x, sampleRate, from, to, Math.max(0.03, 4 / hz), dt)
    .map((f) => 1200 * Math.log2(f / hz))
    .filter(Number.isFinite);
  const pitchDepthCents = pitches.length ? (percentile(pitches, 0.95) - percentile(pitches, 0.05)) / 2 : null;
  return {
    ampDepthDb: round1(ampDepthDb),
    ampRateHz: ampDepthDb > 1 ? round3(repeatRate(env, dt)) : null,
    pitchDepthCents: round1(pitchDepthCents),
    pitchRateHz: pitchDepthCents > 2 ? round3(repeatRate(pitches, dt)) : null,
  };
}

// --- Dynamics -----------------------------------------------------------------

// Attack or release time from an envelope (dB per frame) after a level step at
// index 0: the time until the envelope has covered 63% of the way (in dB) from
// its extreme just after the step to where it settles. null if it moves < 1 dB.
export function settleTimeMs(env, frameSec, direction) {
  if (env.length < 4) return null;
  const tailLength = Math.max(1, Math.round(env.length * 0.15));
  const final = env.slice(-tailLength).reduce((s, v) => s + v, 0) / tailLength;
  const early = env.slice(0, Math.max(2, Math.round(env.length * 0.3)));
  const extreme = early.reduce((m, v) => (direction === 'down' ? Math.max(m, v) : Math.min(m, v)), early[0]);
  const start = env.indexOf(extreme);
  if (Math.abs(extreme - final) < 1) return null;
  const target = extreme + 0.63 * (final - extreme);
  for (let i = start; i < env.length; i++) {
    if (direction === 'down' ? env[i] <= target : env[i] >= target) return Math.round(i * frameSec * 1000);
  }
  return null;
}

// --- Probes --------------------------------------------------------------------

// Each probe: make(sampleRate, levelDb) -> { signal, meta } and
// analyse(recording, meta, sampleRate) -> metrics. levelDb is the test level
// (peak dBFS of a loud note). seconds() says how long the probe plays.
const LOW_HZ = 110; // A2: a bass note in the middle of the neck
const MOD_HZ = 220;

export const PROBES = {
  level: {
    label: 'Level',
    make(sr, levelDb) {
      return { signal: concat([sine(LOW_HZ, 1.2, levelDb, sr), 0.15], sr), meta: { from: 0.4, to: 1.1 } };
    },
    analyse(x, meta, sr) {
      return { levelDb: round1(rmsDb(x, meta.from * sr, meta.to * sr)) };
    },
  },

  response: {
    label: 'Frequency response',
    make(sr, levelDb) {
      // A sweep 6 dB under the test level: loud enough to be well above the noise,
      // quiet enough that a drive effect is not driven much harder than by a note.
      const sweep = logSweep(20, Math.min(20000, sr * 0.45), 1.5, levelDb - 6, sr);
      return { signal: concat([sweep, 0.4], sr), meta: { sweepLength: sweep.length, levelDb: levelDb - 6 } };
    },
    analyse(x, meta, sr, stimulus) {
      const ir = impulseResponse(x, stimulus.subarray(0, meta.sweepLength), sr);
      return { bandsDb: bandLevels(ir, sr, 20, Math.min(20000, sr * 0.45)) };
    },
  },

  drive: {
    label: 'Drive',
    // Three loudness steps of the same note: 12 dB under, 6 dB under and at the test level.
    steps: [-12, -6, 0],
    make(sr, levelDb) {
      const pieces = this.steps.flatMap((step) => [sine(LOW_HZ, 0.7, levelDb + step, sr), 0.1]);
      return { signal: concat(pieces, sr), meta: { levelDb, step: 0.8, tone: 0.7 } };
    },
    analyse(x, meta, sr) {
      const points = this.steps.map((step, i) => {
        const from = (i * meta.step + 0.25) * sr;
        const to = (i * meta.step + meta.tone - 0.05) * sr;
        const h = harmonicDistortion(x, from, to, LOW_HZ, sr);
        return { inDb: step, levelDb: round1(rmsDb(x, from, to)), thdPct: h.thdPct, h2Db: h.h2Db, h3Db: h.h3Db };
      });
      return { points, thdPct: points.at(-1).thdPct };
    },
  },

  decay: {
    label: 'Decay and echoes',
    // tailSec: how long to listen after the burst (long delays need more).
    make(sr, levelDb, { tailSec = 3 } = {}) {
      const noiseSec = 0.3;
      const burst = noiseBurst(0.02, levelDb, sr);
      return { signal: concat([noiseSec, burst, tailSec], sr), meta: { burstAt: noiseSec, noiseSec } };
    },
    analyse(x, meta, sr) {
      return decayMeasures(x, sr, meta);
    },
  },

  modulation: {
    label: 'Modulation',
    make(sr, levelDb) {
      return { signal: concat([sine(MOD_HZ, 4.0, levelDb - 3, sr), 0.15], sr), meta: { from: 0.4, to: 3.95 } };
    },
    analyse(x, meta, sr) {
      return {
        levelDb: round1(rmsDb(x, meta.from * sr, meta.to * sr)),
        ...modulationMeasures(x, sr, meta.from * sr, meta.to * sr, MOD_HZ),
      };
    },
  },

  dynamics: {
    label: 'Compression',
    // Steady steps from 40 dB under the test level up to it, then a jump
    // up and down to time the attack and release.
    steps: [-40, -32, -24, -18, -12, -6, 0],
    make(sr, levelDb) {
      const stepSec = 0.3;
      const stair = this.steps.map((step) => sine(LOW_HZ, stepSec, levelDb + step, sr, 0.003));
      // The jump keeps the phase running by building it as one signal.
      const jumpSec = [0.4, 0.4, 0.6];
      const n = Math.round((jumpSec[0] + jumpSec[1] + jumpSec[2]) * sr);
      const jump = new Float32Array(n);
      const a1 = Math.round(jumpSec[0] * sr);
      const a2 = a1 + Math.round(jumpSec[1] * sr);
      const lo = dbToGain(levelDb - 24);
      const hi = dbToGain(levelDb);
      for (let i = 0; i < n; i++) {
        const amp = i >= a1 && i < a2 ? hi : lo;
        const edge = Math.min(1, i / 480, (n - 1 - i) / 480);
        jump[i] = amp * edge * Math.sin((2 * Math.PI * LOW_HZ * i) / sr);
      }
      return {
        signal: concat([...stair, 0.1, jump, 0.1], sr),
        meta: { stepSec, jumpAt: this.steps.length * stepSec + 0.1, jumpSec },
      };
    },
    analyse(x, meta, sr) {
      const curve = this.steps.map((step, i) => ({
        inDb: step,
        levelDb: round1(rmsDb(x, (i * meta.stepSec + 0.18) * sr, ((i + 1) * meta.stepSec - 0.02) * sr)),
      }));
      const frameSec = 2 / LOW_HZ; // two periods per frame keeps the tone out of the envelope
      const up = Math.round((meta.jumpAt + meta.jumpSec[0]) * sr);
      const down = up + Math.round(meta.jumpSec[1] * sr);
      const attackEnv = envelopeDb(x, sr, frameSec, up, down);
      const releaseEnv = envelopeDb(x, sr, frameSec, down, down + Math.round((meta.jumpSec[2] - 0.05) * sr));
      // Slope of the top two steps: 1 = no compression, 4 = 4:1.
      const [a, b] = curve.slice(-2);
      const outRise = b.levelDb - a.levelDb;
      return {
        curve,
        ratio: outRise > 0.05 ? round1((b.inDb - a.inDb) / outRise) : null,
        attackMs: settleTimeMs(attackEnv, frameSec, 'down'),
        releaseMs: settleTimeMs(releaseEnv, frameSec, 'up'),
      };
    },
  },

  pitch: {
    label: 'Pitch',
    make(sr, levelDb) {
      return { signal: concat([sine(LOW_HZ, 1.6, levelDb, sr), 0.15], sr), meta: { from: 0.5, to: 1.5, hz: LOW_HZ } };
    },
    analyse(x, meta, sr) {
      const peaks = spectralPeaks(x, meta.from * sr, meta.to * sr, sr);
      // The loudest peak that is not the note played in (the dry signal or its
      // harmonics): the shifted voice, when the effect mixes dry and wet.
      const isDry = (hz) => {
        const h = Math.round(hz / meta.hz);
        return h >= 1 && Math.abs(hz - h * meta.hz) < 0.02 * meta.hz * h;
      };
      const shifted = peaks.find((p) => !isDry(p.hz) && p.db > -30);
      return {
        peaks,
        mainHz: peaks[0]?.hz ?? null,
        shiftedHz: shifted?.hz ?? null,
        shiftedDb: shifted?.db ?? null,
        shiftSemitones: shifted ? round1(12 * Math.log2(shifted.hz / meta.hz)) : 0,
      };
    },
  },
};

export function probeSeconds(kind, sampleRate = 8000, options = {}) {
  return PROBES[kind].make(sampleRate, -24, options).signal.length / sampleRate;
}

// The sync signal for measuring latency: a noise burst is easy to find again.
export function syncSignal(sampleRate, levelDb) {
  return concat([0.05, noiseBurst(0.15, levelDb, sampleRate, 99), 0.6], sampleRate);
}
