// "Listen" (#94): speaker cabinets computed in the browser, so no recorded
// impulse responses (and no licences) are needed. Each cabinet is a typical
// speaker curve: a low resonance bump, a presence peak, a steep top roll-off
// and some cone-breakup ripple. Turned into a short minimum-phase impulse
// response for a ConvolverNode. Pure, tested. The curves are GUESSES from
// typical published speaker response charts, not measurements.

// lowHz/lowQ: where the bass rolls off and how much it bumps first; peakHz/peakDb:
// presence peak; highHz: top roll-off; ripple: breakup wobble in dB.
export const CABINETS = {
  '4x12': { label: '4x12', lowHz: 85, lowQ: 1.4, peakHz: 2600, peakDb: 5, highHz: 5200, ripple: 3 },
  '2x12': { label: '2x12', lowHz: 95, lowQ: 1.2, peakHz: 2200, peakDb: 4, highHz: 5800, ripple: 2.5 },
  '1x12': { label: '1x12', lowHz: 110, lowQ: 1.0, peakHz: 2000, peakDb: 4, highHz: 6000, ripple: 2.5 },
  '8x10': { label: '8x10', lowHz: 50, lowQ: 1.3, peakHz: 1800, peakDb: 3, highHz: 4200, ripple: 2 },
  '4x10': { label: '4x10', lowHz: 60, lowQ: 1.1, peakHz: 2400, peakDb: 3, highHz: 5000, ripple: 2 },
  '1x15': { label: '1x15', lowHz: 45, lowQ: 1.0, peakHz: 1200, peakDb: 2, highHz: 2800, ripple: 1.5 },
};

// Zoom amp -> the cabinet it usually stands on (GUESS from the name; null = a
// preamp or DI, heard without a cabinet).
export function cabinetFor(effect, guitar) {
  if (!/AMP/.test(effect.category) || effect.category === 'PREAMP') return null;
  const n = effect.name;
  if (guitar) {
    if (/TWIN|UK 30|MATCH30|B-MAN/.test(n)) return '2x12';
    if (/DELUXE|MARK1/.test(n)) return '1x12';
    return '4x12';
  }
  if (/SVT/.test(n)) return '8x10';
  if (/FLIPTOP|SUN CB/.test(n)) return '1x15';
  return '4x10';
}

// --- A small FFT (radix 2, in place) ---
function fft(re, im, inverse = false) {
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
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// Magnitudes of simple analog filters at frequency f.
const highpass2 = (f, f0, q) => { const x = (f / f0) ** 2; return x / Math.sqrt((1 - x) ** 2 + x / (q * q)); };
const lowpass2 = (f, f0, q) => { const x = (f / f0) ** 2; return 1 / Math.sqrt((1 - x) ** 2 + x / (q * q)); };
const peak = (f, f0, db, width = 0.6) => db * Math.exp(-((Math.log2(f / f0) / width) ** 2));

// The cabinet's response in dB at frequency f (seed: the breakup ripple pattern).
export function cabinetDb(cab, f) {
  if (f <= 0) return -120;
  let db = 20 * Math.log10(highpass2(f, cab.lowHz, cab.lowQ) * lowpass2(f, cab.highHz, 0.9) * lowpass2(f, cab.highHz * 1.15, 0.6));
  db += peak(f, cab.peakHz, cab.peakDb);
  // Cone breakup: a fixed wobble between 1.5 kHz and the top roll-off.
  if (f > 1500) db += cab.ripple * Math.sin(Math.log2(f / 1500) * 9.3) * Math.min(1, (f - 1500) / 1500);
  return Math.max(-120, db);
}

// Minimum-phase impulse response (cepstrum method) for the cabinet, `length` samples long.
export function cabinetImpulse(id, sampleRate, length = 2048) {
  const cab = CABINETS[id];
  const n = 8192;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k <= n / 2; k++) {
    const f = (k * sampleRate) / n;
    const logMag = (cabinetDb(cab, f) / 20) * Math.LN10;
    re[k] = logMag;
    if (k > 0 && k < n / 2) re[n - k] = logMag;
  }
  fft(re, im, true); // real cepstrum
  for (let i = 1; i < n / 2; i++) { re[i] *= 2; im[i] = 0; }
  for (let i = n / 2 + 1; i < n; i++) { re[i] = 0; im[i] = 0; }
  im[0] = 0;
  im[n / 2] = 0;
  fft(re, im); // log spectrum of the minimum-phase version
  for (let k = 0; k < n; k++) {
    const mag = Math.exp(re[k]);
    const [c, s] = [Math.cos(im[k]), Math.sin(im[k])];
    re[k] = mag * c;
    im[k] = mag * s;
  }
  fft(re, im, true);
  const out = new Float32Array(length);
  const fade = Math.round(length / 8);
  for (let i = 0; i < length; i++) out[i] = re[i] * (i > length - fade ? (length - i) / fade : 1);
  return out;
}
