// "Match from audio": measures a clip and turns the measurements into a tone
// profile (js/tone-profile.js). Pure functions, no DOM and no Web Audio, so they
// can be tested with node --test on synthetic signals. The page decodes the file
// with Web Audio and passes the samples in; nothing leaves the browser.
//
// What it measures (all rough, and only meaningful on a single instrument):
//   brightness   spectral centroid, and low / mid / high band balance
//   drive        waveform crest factor (clipping flattens peaks) and upper harmonics
//   compression  loudness range of the playing (compressed = narrow)
//   modulation   periodic loudness wobble (tremolo) or tone wobble (chorus, phaser)
//   delay        quieter repeats at a fixed time after each note
//   reverb       how slowly the sound dies away after a note is cut short
//   octave       notes lower than the instrument can play (an octave pedal)
//   stereo width side vs. middle energy (chorus and reverb widen the sound)
// The reference numbers and score formulas are guesses, checked only on synthetic
// plucked strings (Karplus-Strong, tests/helpers/audio-synth.js), not on a standard.

export const MAX_SECONDS = 60;

// Neutral band balance (dB of band minus dB of the mid band) of a plain DI
// instrument, and the bands themselves. GUESS: rough typical values, to tune
// with real recordings.
const INSTRUMENTS = {
  bass: { bands: { low: [30, 250], mid: [250, 1200], high: [1200, 6000] }, ref: { low: 6, high: -14 }, lowestHz: 28, centroidRef: 450 },
  guitar: { bands: { low: [70, 400], mid: [400, 2000], high: [2000, 8000] }, ref: { low: 2, high: -10 }, lowestHz: 75, centroidRef: 1100 },
};

// --- Small DSP helpers ---

// In-place iterative radix-2 FFT. re and im have a power-of-two length.
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const db = (power) => 10 * Math.log10(power + 1e-20);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const clampTilt = (x) => Math.min(1, Math.max(-1, x));

function percentile(values, p) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))];
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
}

// Moving average with a window of 2 * half + 1 points (shorter at the ends).
function smooth(values, half) {
  const out = new Float64Array(values.length);
  let sum = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < values.length; i++) {
    while (hi < Math.min(values.length - 1, i + half)) sum += values[++hi];
    while (lo < i - half) sum -= values[lo++];
    out[i] = sum / (hi - lo + 1);
  }
  return out;
}

// Normalised autocorrelation of a zero-mean series at lags minLag..maxLag.
// Returns { lag, r } of the highest peak (a local maximum), or r = 0.
function bestPeriod(series, minLag, maxLag) {
  const n = series.length;
  const m = mean(series);
  const x = series.map((v) => v - m);
  let energy = 0;
  for (const v of x) energy += v * v;
  if (energy <= 0 || n < 2 * minLag) return { lag: 0, r: 0 };
  const r = [];
  for (let lag = 0; lag <= Math.min(maxLag + 1, n - 1); lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i] * x[i + lag];
    // Unbiased, so long lags aren't penalised for having fewer pairs.
    r.push((s / (n - lag)) / (energy / n));
  }
  let best = { lag: 0, r: 0 };
  for (let lag = Math.max(1, minLag); lag < r.length - 1; lag++) {
    if (lag > maxLag) break;
    if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1] && r[lag] > best.r) best = { lag, r: r[lag] };
  }
  return best;
}

// --- Input ---

// Mixes channels to mono (and side, for stereo) over start..end seconds.
// channels: array of Float32Array (one per channel).
export function prepare(channels, sampleRate, start = 0, end = Infinity) {
  const from = Math.max(0, Math.floor(start * sampleRate));
  const to = Math.min(channels[0].length, Math.floor(Math.min(end, start + MAX_SECONDS) * sampleRate));
  const length = Math.max(0, to - from);
  const mono = new Float32Array(length);
  const side = channels.length > 1 ? new Float32Array(length) : null;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[from + i];
    mono[i] = sum / channels.length;
    if (side) side[i] = (channels[0][from + i] - channels[1][from + i]) / 2;
  }
  return { mono, side, sampleRate };
}

// --- Analysis ---

// Measures a clip. input: { mono, side?, sampleRate } (see prepare).
// options.instrument: 'bass' (default) or 'guitar'.
// Returns the raw features; profileFromFeatures turns them into a profile.
export function analyseAudio(input, options = {}) {
  const { mono, side, sampleRate: sr } = input;
  const inst = INSTRUMENTS[options.instrument] ?? INSTRUMENTS.bass;
  const size = 2 ** Math.round(Math.log2(sr * 0.09)); // ~90 ms: enough for 25 Hz notes
  const hop = size / 4;
  const frameSec = hop / sr;
  const features = { seconds: mono.length / sr, instrument: options.instrument === 'guitar' ? 'guitar' : 'bass' };
  if (mono.length < size * 2) return { ...features, tooShort: true };

  // Fine loudness envelope: ~6 ms steps, each the power over ~40 ms (longer than
  // one cycle of the lowest notes, so the wave itself doesn't ripple through).
  const envHop = Math.max(1, Math.round(sr * 0.006));
  const envSec = envHop / sr;
  const envWin = Math.round(sr * 0.04);
  const env = [];
  const squares = new Float64Array(mono.length + 1);
  for (let i = 0; i < mono.length; i++) squares[i + 1] = squares[i] + mono[i] * mono[i];
  for (let i = 0; i < mono.length; i += envHop) {
    const a = Math.max(0, i - envWin / 2);
    const b = Math.min(mono.length, i + envWin / 2);
    env.push((squares[b] - squares[a]) / Math.max(1, b - a));
  }
  const rawPeakDb = Math.max(...env.map(db));
  if (rawPeakDb < -70) return { ...features, silent: true };
  // Anything 60 dB below the peak counts as silence, so gaps don't look like huge drops.
  const envDb = env.map((p) => Math.max(db(p), rawPeakDb - 60));
  const peakDb = rawPeakDb;

  // Spectral frames.
  const window = new Float64Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const binHz = sr / size;
  const frames = [];
  const avgPower = new Float64Array(size / 2);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let prevLogMag = null;
  for (let start = 0; start + size <= mono.length; start += hop) {
    let energy = 0;
    let peak = 0;
    for (let i = 0; i < size; i++) {
      const v = mono[start + i];
      energy += v * v;
      peak = Math.max(peak, Math.abs(v));
      re[i] = v * window[i];
      im[i] = 0;
    }
    const rms = Math.sqrt(energy / size);
    fft(re, im);
    const power = new Float64Array(size / 2);
    let total = 0;
    let weighted = 0;
    for (let k = 1; k < size / 2; k++) {
      power[k] = re[k] * re[k] + im[k] * im[k];
      total += power[k];
      weighted += power[k] * k * binHz;
    }
    // Spectral flux on a log scale, for note onsets.
    const logMag = power.map((p) => Math.log10(p + 1e-12));
    let flux = 0;
    if (prevLogMag) for (let k = 1; k < size / 2; k++) flux += Math.max(0, logMag[k] - prevLogMag[k]);
    prevLogMag = logMag;
    frames.push({ start, rmsDb: 20 * Math.log10(rms + 1e-10), crest: rms > 0 ? peak / rms : 0, power, total, centroid: total > 0 ? weighted / total : 0, flux });
  }
  const loudest = Math.max(...frames.map((f) => f.rmsDb));
  const active = frames.filter((f) => f.rmsDb > loudest - 30 && f.rmsDb > -60);
  features.activeSeconds = active.length * frameSec;

  // Brightness and band balance.
  for (const f of active) for (let k = 0; k < avgPower.length; k++) avgPower[k] += f.power[k];
  const band = ([lo, hi]) => {
    let s = 0;
    for (let k = Math.ceil(lo / binHz); k <= Math.min(avgPower.length - 1, Math.floor(hi / binHz)); k++) s += avgPower[k];
    return db(s);
  };
  const bands = { low: band(inst.bands.low), mid: band(inst.bands.mid), high: band(inst.bands.high) };
  features.bandsDb = { low: bands.low - bands.mid, high: bands.high - bands.mid };
  features.centroidHz = mean(active.map((f) => f.centroid));

  // Drive: clipped waveforms have flat tops (low crest factor) and strong upper harmonics.
  features.crest = percentile(active.map((f) => f.crest), 50);
  let upper = 0;
  let all = 0;
  const upperFrom = inst.bands.mid[1];
  for (let k = 1; k < avgPower.length; k++) {
    all += avgPower[k];
    if (k * binHz >= upperFrom) upper += avgPower[k];
  }
  features.upperDb = db(upper) - db(all);

  // Compression: loudness range while playing.
  const activeDb = active.map((f) => f.rmsDb);
  features.loudnessRangeDb = percentile(activeDb, 95) - percentile(activeDb, 10);

  // Note onsets from spectral flux peaks. Each keeps its loudness and spectrum,
  // so echoes (quieter copies of an earlier note) can be told apart.
  const fluxes = frames.map((f) => f.flux);
  const fluxMean = mean(fluxes);
  const fluxThreshold = fluxMean + Math.sqrt(mean(fluxes.map((v) => (v - fluxMean) ** 2)));
  const specTo = Math.min(size / 2, Math.ceil(2000 / binHz));
  const onsets = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const f = frames[i];
    if (f.flux > fluxThreshold && f.flux >= fluxes[i - 1] && f.flux > fluxes[i + 1] && f.rmsDb > loudest - 35) {
      const t = (f.start + size / 2) / sr;
      if (onsets.length && t - onsets.at(-1).t <= 0.06) continue;
      let levelDb = -Infinity;
      const spec = new Float64Array(specTo);
      for (let k = i; k < Math.min(frames.length, i + 3); k++) {
        levelDb = Math.max(levelDb, frames[k].rmsDb);
        for (let b = 1; b < specTo; b++) spec[b] += Math.sqrt(frames[k].power[b]);
      }
      onsets.push({ t, levelDb, spec });
    }
  }
  features.onsets = onsets.length;
  const gaps = onsets.slice(1).map((o, i) => o.t - onsets[i].t);
  features.notesPerSecond = gaps.length ? 1 / percentile(gaps, 50) : 0;

  Object.assign(features, measureDelay(onsets));
  Object.assign(features, measureReverb(envDb, envSec, peakDb, onsets));
  Object.assign(features, measureTremolo(envDb, envSec, onsets, peakDb, features.notesPerSecond));
  Object.assign(features, measureToneWobble(frames, frameSec, size / 2 / sr, loudest, onsets, features.notesPerSecond));
  Object.assign(features, measurePitch(frames, mono, size, sr, loudest, inst));

  if (side) {
    let s = 0;
    let m = 0;
    for (let i = 0; i < mono.length; i++) {
      s += side[i] * side[i];
      m += mono[i] * mono[i];
    }
    features.stereoWidth = m > 0 ? Math.sqrt(s / m) : 0;
  } else {
    features.stereoWidth = 0;
  }
  return features;
}

function similarity(a, b) {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

// Echoes: a later onset that sounds like an earlier one (same notes), only quieter,
// at the same time after it again and again. Each such pair votes for its gap.
// Repeating the same note in time looks the same, so this can be fooled.
function measureDelay(onsets) {
  const binMs = 10;
  const votes = new Map();
  for (let i = 0; i < onsets.length; i++) {
    for (let j = i + 1; j < onsets.length; j++) {
      const lag = onsets[j].t - onsets[i].t;
      if (lag > 1.2) break;
      if (lag < 0.07) continue;
      const drop = onsets[i].levelDb - onsets[j].levelDb;
      if (drop < 2 || drop > 18 || similarity(onsets[i].spec, onsets[j].spec) < 0.9) continue;
      const bin = Math.round((lag * 1000) / binMs);
      const list = votes.get(bin) ?? [];
      list.push(drop);
      votes.set(bin, list);
    }
  }
  // Neighbouring bins count together (the onset times are only ~20 ms exact).
  let best = null;
  for (const bin of votes.keys()) {
    const near = [bin - 2, bin - 1, bin, bin + 1, bin + 2].flatMap((b) => votes.get(b) ?? []);
    if (!best || near.length > best.drops.length) best = { bin, drops: near };
  }
  const needed = Math.max(3, onsets.length * 0.25);
  if (!best || best.drops.length < needed) return { delayMs: null, delayVotes: best?.drops.length ?? 0 };
  // Weighted centre of the winning bins.
  let sum = 0;
  let n = 0;
  for (let b = best.bin - 2; b <= best.bin + 2; b++) {
    const c = votes.get(b)?.length ?? 0;
    sum += b * c;
    n += c;
  }
  const second = [-2, -1, 0, 1, 2].flatMap((d) => votes.get(Math.round((2 * sum) / n) + d) ?? []);
  return {
    delayMs: (sum / n) * binMs,
    delayVotes: best.drops.length,
    delayDropDb: percentile(best.drops, 50),
    delaySecondDropDb: second.length ? percentile(second, 50) : null,
  };
}

// Reverb: find places where the sound is cut short (a fast drop) and see whether
// something keeps sounding and slowly dies away. Dry notes fall into silence at
// once; a reverb tail keeps going, losing 60 dB over its decay time.
function measureReverb(envDb, envSec, peakDb, onsets) {
  const level = smooth(envDb, Math.max(1, Math.round(0.012 / envSec)));
  const step = Math.max(1, Math.round(0.06 / envSec));
  const floor = peakDb - 60;
  const tails = [];
  for (let i = 0; i + step < level.length; i++) {
    const before = level[i];
    if (before < peakDb - 25 || before - level[i + step] < 4) continue;
    const t0 = i + step;
    const next = onsets.find((o) => o.t > t0 * envSec);
    const stop = Math.min(level.length - 1, t0 + Math.round(0.45 / envSec), next ? Math.round((next.t - 0.03) / envSec) : Infinity);
    if ((stop - t0) * envSec < 0.12) continue;
    // Least-squares slope of the level after the drop, in dB per second.
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    const n = stop - t0 + 1;
    for (let k = t0; k <= stop; k++) {
      const x = (k - t0) * envSec;
      sx += x;
      sy += level[k];
      sxx += x * x;
      sxy += x * level[k];
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const average = sy / n;
    // A tail fades smoothly. If the level wobbles around the straight line, it's
    // the note going on (tremolo, a new note), not a tail.
    let misfit = 0;
    for (let k = t0; k <= stop; k++) misfit += (level[k] - (average + slope * ((k - t0) * envSec - sx / n))) ** 2;
    const smoothFade = Math.sqrt(misfit / n) < 2;
    tails.push({ wetDb: level[t0] - before, slope, lasting: smoothFade && average > floor + 15 && slope < -3 });
    i = stop; // one measurement per note ending
  }
  if (!tails.length) return { reverbTails: 0 };
  const lasting = tails.filter((t) => t.lasting);
  return {
    reverbTails: tails.length,
    reverbShare: lasting.length / tails.length,
    reverbDecaySec: lasting.length ? Math.min(10, 60 / -percentile(lasting.map((t) => t.slope), 50)) : 0,
    reverbWetDb: lasting.length ? percentile(lasting.map((t) => t.wetDb), 50) : -60,
  };
}

// Within each note, removes the note's own straight-line trend (its fade, or its
// tone getting darker) and the attack, so only wobbles inside notes are left.
// series: values at times i * dt; keep[i] false for silent points.
function withinNotes(series, dt, onsets, keep) {
  const out = new Float64Array(series.length);
  const bounds = [0, ...onsets.map((o) => Math.round(o.t / dt)), series.length];
  const skip = Math.round(0.08 / dt);
  for (let b = 0; b + 1 < bounds.length; b++) {
    const from = Math.min(series.length, bounds[b] + skip);
    const to = Math.min(series.length, bounds[b + 1]);
    const idx = [];
    for (let i = from; i < to; i++) if (keep[i]) idx.push(i);
    if (idx.length < 4) continue;
    const xm = mean(idx);
    const ym = mean(idx.map((i) => series[i]));
    let num = 0;
    let den = 0;
    for (const i of idx) {
      num += (i - xm) * (series[i] - ym);
      den += (i - xm) ** 2;
    }
    const slope = den ? num / den : 0;
    for (const i of idx) out[i] = series[i] - ym - slope * (i - xm);
  }
  return out;
}

// Tremolo: the loudness wobbles at a steady rate inside the notes.
function measureTremolo(envDb, envSec, onsets, peakDb, notesPerSecond) {
  const keep = envDb.map((v) => v > peakDb - 35);
  const wobble = withinNotes(envDb, envSec, onsets, keep);
  const { lag, r } = bestPeriod(Array.from(wobble), Math.round(1 / 12 / envSec), Math.round(1 / 1 / envSec));
  const rateHz = lag ? 1 / (lag * envSec) : 0;
  const on = Array.from(wobble).filter((_, i) => keep[i]);
  // Peak-to-peak wobble in dB (about 2.8 x the RMS for a sine).
  const depthDb = on.length ? 2.8 * Math.sqrt(mean(on.map((v) => v * v))) : 0;
  return { tremoloRateHz: rateHz, tremoloR: r, tremoloDepthDb: depthDb, tremoloLikeNotes: nearNoteRate(rateHz, notesPerSecond) };
}

// Chorus / flanger / phaser: the tone colour (spectral centroid) wobbles at a
// steady rate inside the notes. frameDelay: frame centre offset in seconds.
function measureToneWobble(frames, frameSec, frameDelay, loudest, onsets, notesPerSecond) {
  const keep = frames.map((f) => f.rmsDb > loudest - 25 && f.centroid > 0);
  const octaves = frames.map((f) => (f.centroid > 0 ? Math.log2(f.centroid) : 0));
  const shifted = onsets.map((o) => ({ t: o.t - frameDelay }));
  const wobble = withinNotes(octaves, frameSec, shifted, keep);
  const { lag, r } = bestPeriod(Array.from(wobble), Math.max(2, Math.round(0.12 / frameSec)), Math.round(4 / frameSec));
  const rateHz = lag ? 1 / (lag * frameSec) : 0;
  const on = Array.from(wobble).filter((_, i) => keep[i]);
  const depth = on.length ? 2.8 * Math.sqrt(mean(on.map((v) => v * v))) : 0; // octaves, peak to peak
  return { toneWobbleRateHz: rateHz, toneWobbleR: r, toneWobbleDepth: depth, toneWobbleLikeNotes: nearNoteRate(rateHz, notesPerSecond) };
}

// True if a wobble rate is about the rate of the notes (or a simple multiple of it),
// in which case the rhythm of the playing is the likelier cause.
// Also true if the wobble is too slow to fit 1.5 times into a typical note, since
// then it can't have been measured inside the notes.
function nearNoteRate(rateHz, notesPerSecond) {
  if (!rateHz || !notesPerSecond) return false;
  if (rateHz < 1.5 * notesPerSecond) return true;
  return [1, 2].some((m) => Math.abs(rateHz - notesPerSecond * m) / rateHz < 0.2);
}

// Pitch from the autocorrelation of each loud frame. Notes below the lowest
// note of the instrument suggest an octave-down effect.
function measurePitch(frames, mono, size, sr, loudest, inst) {
  const re = new Float64Array(size * 2);
  const im = new Float64Array(size * 2);
  const minLag = Math.floor(sr / 1000);
  const maxLag = Math.min(size - 1, Math.ceil(sr / 20));
  const pitches = [];
  for (const f of frames) {
    if (f.rmsDb < loudest - 20) continue;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = mono[f.start + i];
    fft(re, im);
    for (let k = 0; k < re.length; k++) {
      re[k] = re[k] * re[k] + im[k] * im[k];
      im[k] = 0;
    }
    fft(re, im); // power spectrum -> autocorrelation (real part, unscaled)
    const r0 = re[0];
    if (r0 <= 0) continue;
    // Normalise for the shrinking overlap, then take the first strong peak
    // (the shortest period), which avoids picking a multiple of the period.
    const acf = (lag) => (re[lag] / r0) * (size / (size - lag));
    let top = 0;
    for (let lag = minLag; lag <= maxLag; lag++) top = Math.max(top, acf(lag));
    if (top < 0.5) continue;
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      const v = acf(lag);
      if (v >= 0.85 * top && v >= acf(lag - 1) && v >= acf(lag + 1)) {
        pitches.push(sr / lag);
        break;
      }
    }
  }
  const low = pitches.filter((p) => p < inst.lowestHz).length;
  return { pitchedFrames: pitches.length, medianPitchHz: percentile(pitches, 50), belowRangeShare: pitches.length ? low / pitches.length : 0 };
}

// --- Features -> profile ---

const level = (x) => (x >= 0.66 ? 'high' : x >= 0.33 ? 'medium' : 'low');

// Turns features into a tone profile and a list of findings to show the user.
// Each finding: { id, label, text, confidence: 'low'|'medium'|'high' }.
// Returns { profile, findings, warnings }.
export function profileFromFeatures(input) {
  let features = input;
  const findings = [];
  const warnings = [];
  const profile = {};
  if (features.tooShort) return { profile, findings, warnings: ['The clip is too short. Pick at least a second of playing.'] };
  if (features.silent) return { profile, findings, warnings: ['The clip is silent, or too quiet to measure.'] };
  const inst = INSTRUMENTS[features.instrument] ?? INSTRUMENTS.bass;

  // Tone balance.
  profile.bass = round2(clampTilt((features.bandsDb.low - inst.ref.low) / 12));
  profile.treble = round2(clampTilt((features.bandsDb.high - inst.ref.high) / 12));
  profile.mid = round2(clampTilt(-(profile.bass + profile.treble) / 3));
  const words = [];
  if (profile.bass > 0.25) words.push('heavy lows');
  else if (profile.bass < -0.25) words.push('light lows');
  if (profile.treble > 0.25) words.push('bright');
  else if (profile.treble < -0.25) words.push('dark');
  findings.push({
    id: 'tone',
    label: 'Tone balance',
    text: `${words.length ? words.join(', ') : 'fairly even'} (centre of the sound at ${Math.round(features.centroidHz)} Hz)`,
    confidence: 'medium',
  });

  // Drive: from the crest factor alone. Upper harmonics would help too, but a
  // bright clean tone has them as well, so they would be easy to misread.
  const drive = round2(clamp01((2.9 - features.crest) / 1.6));
  profile.drive = drive;
  if (drive >= 0.2) profile.driveType = features.crest < 1.3 ? 'fuzz' : drive > 0.65 ? 'distortion' : 'overdrive';
  findings.push({
    id: 'drive',
    label: 'Drive',
    text: drive < 0.2 ? 'clean' : `${profile.driveType} (${Math.round(drive * 100)} %)`,
    confidence: drive < 0.1 || drive > 0.5 ? 'medium' : 'low',
  });

  // Compression.
  const compression = round2(clamp01((15 - features.loudnessRangeDb) / 8));
  profile.compression = compression;
  findings.push({
    id: 'compression',
    label: 'Compression',
    text: `${compression >= 0.6 ? 'strong' : compression >= 0.3 ? 'some' : 'little or none'} (loudness range ${Math.round(features.loudnessRangeDb)} dB)`,
    confidence: features.onsets >= 4 ? 'medium' : 'low',
  });

  // Modulation: tremolo if the loudness wobbles, else chorus-type if the tone does.
  // A chorus or flanger also makes the loudness wobble a little (its sweeping
  // comb filter); a tremolo makes it wobble a lot.
  const wobbles = features.tremoloR > 0.4 && features.tremoloDepthDb > 2 && !features.tremoloLikeNotes;
  const trem = wobbles && features.tremoloDepthDb >= 6;
  const tone = (features.toneWobbleR > 0.4 && features.toneWobbleDepth > 0.05 && !features.toneWobbleLikeNotes) || (wobbles && !trem);
  if (wobbles && !trem && !(features.toneWobbleR > 0.4 && !features.toneWobbleLikeNotes)) {
    features = { ...features, toneWobbleRateHz: features.tremoloRateHz, toneWobbleR: features.tremoloR, toneWobbleDepth: 0.1 };
  }
  if (trem) {
    profile.modulation = { type: 'tremolo', rate: rateFraction(features.tremoloRateHz), depth: round2(clamp01(features.tremoloDepthDb / 15)) };
    findings.push({ id: 'modulation', label: 'Modulation', text: `tremolo at about ${features.tremoloRateHz.toFixed(1)} Hz`, confidence: level(features.tremoloR) });
  } else if (tone) {
    const depth = clamp01(features.toneWobbleDepth / 0.5);
    const type = depth > 0.6 ? 'phaser' : 'chorus';
    profile.modulation = { type, rate: rateFraction(features.toneWobbleRateHz), depth: round2(depth) };
    findings.push({ id: 'modulation', label: 'Modulation', text: `${type}-like sweep at about ${features.toneWobbleRateHz.toFixed(1)} Hz`, confidence: level(features.toneWobbleR - 0.2) });
  } else if (features.stereoWidth > 0.35) {
    profile.modulation = { type: 'chorus', rate: 0.25, depth: 0.4 };
    findings.push({ id: 'modulation', label: 'Modulation', text: 'none heard, but the stereo is wide: maybe a chorus', confidence: 'low' });
  } else {
    findings.push({ id: 'modulation', label: 'Modulation', text: 'none found', confidence: 'medium' });
  }

  // Delay.
  if (features.delayMs) {
    const twice = features.delaySecondDropDb !== null;
    profile.delay = {
      timeMs: Math.round(features.delayMs),
      repeat: round2(twice ? clamp01(10 ** (-(features.delaySecondDropDb - features.delayDropDb) / 20)) : 0.15),
      mix: round2(clamp01(1 - features.delayDropDb / 24)),
    };
    findings.push({
      id: 'delay',
      label: 'Delay',
      text: `repeats about ${Math.round(features.delayMs)} ms apart, ${Math.round(features.delayDropDb)} dB quieter`,
      confidence: twice ? 'high' : 'medium',
    });
  } else {
    findings.push({ id: 'delay', label: 'Delay', text: 'none found', confidence: features.onsets >= 4 ? 'medium' : 'low' });
  }

  // Reverb.
  if (!features.reverbTails) {
    findings.push({ id: 'reverb', label: 'Reverb', text: "can't tell: no notes stop short in this part", confidence: 'low' });
  } else if (features.reverbShare >= 0.5) {
    const decay = clamp01((features.reverbDecaySec - 0.4) / 3);
    profile.reverb = { decay: round2(decay), mix: round2(clamp01((features.reverbWetDb + 24) / 24)) };
    findings.push({
      id: 'reverb',
      label: 'Reverb',
      text: `${decay > 0.55 ? 'long' : 'short'} tail, about ${features.reverbDecaySec.toFixed(1)} s`,
      confidence: features.reverbTails >= 3 ? 'medium' : 'low',
    });
  } else {
    findings.push({ id: 'reverb', label: 'Reverb', text: 'none found (notes stop cleanly)', confidence: features.reverbTails >= 3 ? 'medium' : 'low' });
  }

  // Octave down.
  if (features.pitchedFrames >= 5 && features.belowRangeShare > 0.3) {
    profile.octave = 'down';
    findings.push({ id: 'octave', label: 'Octave', text: `notes below the ${features.instrument}'s range, likely an octave pedal`, confidence: level(features.belowRangeShare) });
  }

  if (features.activeSeconds < 2) warnings.push('Only a little playing was found. A longer part gives a better match.');
  if (features.stereoWidth > 0.5) warnings.push('This sounds like a wide stereo mix. An isolated track works much better.');
  return { profile, findings, warnings };
}

// 0..1 knob position for a wobble rate (about 0.2 Hz to 10 Hz, on a log scale).
function rateFraction(hz) {
  return round2(clamp01(Math.log(hz / 0.2) / Math.log(50)));
}

function round2(x) {
  return Math.round(x * 100) / 100;
}
