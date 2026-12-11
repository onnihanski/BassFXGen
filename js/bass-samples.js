// "Listen" (#172): recorded bass notes for the built-in bass loops. The notes
// are real DI recordings from Karoryfer's Black And Blue Basses (CC0): fingers
// on the neck pickup, pick on the bridge pickup. scripts/bass-samples.mjs cuts
// the notes the loops play into data/bass-samples/ (one WAV per technique and
// an index). js/preview-loops.js plays them; without them it falls back to its
// plucked-string model.
//
// parseWav, writeWav and banksFrom are pure (node --test checks them);
// loadBassBanks fetches the files in the page.

const INDEX_URL = new URL('../data/bass-samples/index.json', import.meta.url);

// A PCM WAV file (16, 24 or 32-bit integer, or 32-bit float) as mono samples.
// Stereo is mixed down. Throws on anything else.
export function parseWav(bytes) {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const view = new DataView(buf);
  const tag = (at) => String.fromCharCode(...new Uint8Array(buf, at, 4));
  if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let fmt = null;
  let pos = 12;
  while (pos + 8 <= buf.byteLength) {
    const id = tag(pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
      if (fmt.format === 0xfffe && size >= 26) fmt.format = view.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
    } else if (id === 'data' && fmt) {
      const { format, channels, bits } = fmt;
      const width = bits / 8;
      const frames = Math.floor(Math.min(size, buf.byteLength - body) / (width * channels));
      const read = format === 3 && bits === 32 ? (at) => view.getFloat32(at, true)
        : format === 1 && bits === 16 ? (at) => view.getInt16(at, true) / 32768
        : format === 1 && bits === 24 ? (at) => ((view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16)) / 8388608)
        : format === 1 && bits === 32 ? (at) => view.getInt32(at, true) / 2147483648
        : null;
      if (!read) throw new Error(`Unsupported WAV: format ${format}, ${bits}-bit`);
      const data = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += read(body + (i * channels + c) * width);
        data[i] = sum / channels;
      }
      return { sampleRate: fmt.sampleRate, data };
    }
    pos = body + size + (size % 2);
  }
  throw new Error('WAV file has no audio');
}

// Mono samples as a 16-bit PCM WAV file (Uint8Array).
export function writeWav(data, sampleRate) {
  const bytes = new Uint8Array(44 + data.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + data.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) {
    const v = Math.max(-1, Math.min(1, data[i]));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return bytes;
}

// The index and each bank's parsed file -> banks for renderLoop:
// { fingers: { sampleRate, pre, notes: { 28: [Float32Array, ...] } }, ... }
// Each Float32Array is one take of the note, starting `pre` samples before its attack.
export function banksFrom(index, files) {
  const banks = {};
  for (const [name, bank] of Object.entries(index.banks)) {
    const wav = files[name];
    if (!wav) continue;
    const notes = {};
    for (const { midi, takes } of bank.notes) {
      notes[midi] = takes.map(([start, length]) => wav.data.subarray(start, start + length));
    }
    banks[name] = { sampleRate: wav.sampleRate, pre: bank.pre, notes };
  }
  return banks;
}

// In the page: fetch and parse the notes once. Resolves to null when they
// can't be had (offline before the first visit, say); the loops then use the
// plucked-string model.
let loading = null;
export function loadBassBanks(fetchFn = globalThis.fetch) {
  loading ??= (async () => {
    try {
      const index = await (await fetchFn(INDEX_URL)).json();
      const files = {};
      await Promise.all(Object.entries(index.banks).map(async ([name, bank]) => {
        const res = await fetchFn(new URL(bank.file, INDEX_URL));
        if (!res.ok) throw new Error(`${bank.file}: ${res.status}`);
        files[name] = parseWav(await res.arrayBuffer());
      }));
      return banksFrom(index, files);
    } catch {
      return null;
    }
  })();
  return loading;
}
