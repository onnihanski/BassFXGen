// Takes (#115): record what Listen plays, or your own input with the drums,
// and save it as a WAV file. Pure: WAV encoding, joining recorded chunks and
// take names. The capture runs in js/take-recorder-worklet.js.

export const MAX_TAKE_SECONDS = 300;

// Joins chunks ([[ch0, ch1], ...], each a Float32Array per channel) into one
// Float32Array per channel. skip: samples to drop from the start (latency).
export function joinChunks(chunks, channels = 2, skip = 0) {
  const total = chunks.reduce((n, c) => n + c[0].length, 0);
  const length = Math.max(0, total - skip);
  const out = Array.from({ length: channels }, () => new Float32Array(length));
  let pos = -skip;
  for (const chunk of chunks) {
    const n = chunk[0].length;
    for (let c = 0; c < channels; c++) {
      const src = chunk[Math.min(c, chunk.length - 1)];
      const from = Math.max(0, -pos);
      if (from < n) out[c].set(src.subarray(from), pos + from);
    }
    pos += n;
  }
  return out;
}

// 16-bit PCM WAV (RIFF) of the channels, as an ArrayBuffer.
export function encodeWav(channels, sampleRate) {
  const numChannels = channels.length;
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);            // fmt chunk size
  view.setUint16(20, 1, true);             // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff), true);
      offset += 2;
    }
  }
  return buffer;
}

// File name like "bassfxgen-take-2026-12-09-2104-funk-104bpm.wav" (local time).
export function takeFileName(date, { label = '', bpm = null } = {}) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  const slug = label.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  return ['bassfxgen-take', stamp, slug, bpm ? `${bpm}bpm` : ''].filter(Boolean).join('-') + '.wav';
}

// "1:05" for 65 seconds.
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// --- Latency offset (#117) ---
// In "input + drums" takes the input (ch 0) and the drums (ch 1) are recorded
// side by side. You hear the drums late (output latency) and your playing
// reaches the browser late (pedal + input latency), so the input is shifted
// earlier by the round trip, then mixed with the drums. Dual mono out.
export function alignAndMix(input, drums, lagSamples, { inputGain = 1, drumGain = 1 } = {}) {
  const lag = Math.max(0, Math.round(lagSamples));
  const length = Math.max(0, Math.min(input.length - lag, drums.length));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = input[i + lag] * inputGain + drums[i] * drumGain;
  return [out, out.slice()];
}

// Loopback measurement: the played sync signal and the input recorded side
// by side; the round trip is where the sync shows up in the input minus where
// it shows up in the reference channel. findLag: calibration-dsp.js's.
export function roundTrip(inputCh, referenceCh, sync, sampleRate, findLag) {
  const maxLag = Math.min(inputCh.length - 1, Math.round(0.8 * sampleRate));
  const ref = findLag(referenceCh, sync, maxLag);
  const got = findLag(inputCh, sync, maxLag);
  const samples = got.lag - ref.lag;
  // How much the input at that point looks like the burst (1 = same shape):
  // a loud unrelated sound can also give a clear correlation peak.
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < sync.length && got.lag + i < inputCh.length; i++) {
    const x = inputCh[got.lag + i];
    xy += x * sync[i];
    xx += x * x;
    yy += sync[i] * sync[i];
  }
  const match = xx > 0 && yy > 0 ? Math.abs(xy) / Math.sqrt(xx * yy) : 0;
  return { samples, ms: (samples / sampleRate) * 1000, confidence: got.confidence, match };
}

// Which offset to use: one typed or measured here, else the calibration
// page's latency, else the browser's own estimate. Returns { ms, from }.
export function chooseOffset({ manualMs = null, calibrationMs = null, estimateMs = null } = {}) {
  if (Number.isFinite(manualMs) && manualMs >= 0) return { ms: manualMs, from: 'set here' };
  if (Number.isFinite(calibrationMs) && calibrationMs >= 0) return { ms: calibrationMs, from: 'calibration page' };
  if (Number.isFinite(estimateMs) && estimateMs >= 0) return { ms: estimateMs, from: 'browser estimate' };
  return { ms: 0, from: 'none' };
}
