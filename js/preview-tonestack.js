// "Listen" (#94): the passive bass/middle/treble circuit that most valve guitar
// amps use (the "FMV" tone stack), so the amp's knobs interact like on a real
// amp instead of acting as three separate EQ bands. Pure, tested.
//
// The transfer function is the standard analysis of this circuit (D. T. Yeh and
// J. O. Smith, "Discretization of the '59 Fender Bassman Tone Stack", DAFx 2006).
// Part values are the usual published ones for each amp family. Which Zoom amp
// gets which circuit is a GUESS from the amp's name.

// R in ohms, C in farads.
export const CIRCUITS = {
  bassman: { R1: 250e3, R2: 1e6, R3: 25e3, R4: 56e3, C1: 250e-12, C2: 20e-9, C3: 20e-9 },
  twin: { R1: 250e3, R2: 250e3, R3: 10e3, R4: 100e3, C1: 120e-12, C2: 100e-9, C3: 47e-9 },
  princeton: { R1: 250e3, R2: 250e3, R3: 4.8e3, R4: 100e3, C1: 250e-12, C2: 100e-9, C3: 47e-9 },
  marshall: { R1: 220e3, R2: 1e6, R3: 22e3, R4: 33e3, C1: 470e-12, C2: 22e-9, C3: 22e-9 },
  mesa: { R1: 250e3, R2: 250e3, R3: 25e3, R4: 100e3, C1: 250e-12, C2: 100e-9, C3: 47e-9 },
};

// Zoom amp name -> circuit family (GUESS from the names; others get none and keep plain EQ).
export function circuitFor(name) {
  if (/B-MAN|MASTER/.test(name)) return 'bassman';
  if (/TWIN/.test(name)) return 'twin';
  if (/DELUXE/.test(name)) return 'princeton';
  if (/MARK|RECTI/.test(name)) return 'mesa';
  if (/^MS |UK 30|XTACY|HW 100|ORG120|DZ HERB|MATCH30|KRAMPUS|REDLOOM|VELVET|MUDDY|7 HEAVEN|POLLEX/.test(name)) return 'marshall';
  return null;
}

// Analog transfer function H(s) = (b0 + b1 s + b2 s^2 + b3 s^3) / (a0 + ... a3 s^3)
// for knob positions t (treble), m (middle), l (bass), each 0..1.
export function analogCoefficients(circuit, t, m, l) {
  const { R1, R2, R3, R4, C1, C2, C3 } = circuit;
  const b1 = t * C1 * R1 + m * C3 * R3 + l * (C1 * R2 + C2 * R2) + (C1 * R3 + C2 * R3);
  const b2 = t * (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4)
    - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
    + m * (C1 * C3 * R1 * R3 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
    + l * (C1 * C2 * R1 * R2 + C1 * C2 * R2 * R4 + C1 * C3 * R2 * R4)
    + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3)
    + (C1 * C2 * R1 * R3 + C1 * C2 * R3 * R4 + C1 * C3 * R3 * R4);
  const b3 = l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4)
    - m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4)
    + m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4)
    + t * C1 * C2 * C3 * R1 * R3 * R4
    - t * m * C1 * C2 * C3 * R1 * R3 * R4
    + t * l * C1 * C2 * C3 * R1 * R2 * R4;
  const a1 = (C1 * R1 + C1 * R3 + C2 * R3 + C2 * R4 + C3 * R4) + m * C3 * R3 + l * (C1 * R2 + C2 * R2);
  const a2 = m * (C1 * C3 * R1 * R3 - C2 * C3 * R3 * R4 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
    + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3)
    - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
    + l * (C1 * C2 * R2 * R4 + C1 * C2 * R1 * R2 + C1 * C3 * R2 * R4 + C2 * C3 * R2 * R4)
    + (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4 + C1 * C2 * R3 * R4 + C1 * C2 * R1 * R3 + C1 * C3 * R3 * R4 + C2 * C3 * R3 * R4);
  const a3 = l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4)
    - m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4)
    + m * (C1 * C2 * C3 * R3 * R3 * R4 + C1 * C2 * C3 * R1 * R3 * R3 - C1 * C2 * C3 * R1 * R3 * R4)
    + l * C1 * C2 * C3 * R1 * R2 * R4
    + C1 * C2 * C3 * R1 * R3 * R4;
  return { b: [0, b1, b2, b3], a: [1, a1, a2, a3] };
}

// Multiply two polynomials in z^-1 (coefficient arrays, lowest power first).
const mul = (p, q) => {
  const out = new Array(p.length + q.length - 1).fill(0);
  p.forEach((x, i) => q.forEach((y, j) => { out[i + j] += x * y; }));
  return out;
};
const pow = (p, n) => (n === 0 ? [1] : mul(p, pow(p, n - 1)));

// Bilinear transform s = c (1 - z^-1) / (1 + z^-1), c = 2 fs: analog -> digital.
// Returns { feedforward, feedback } for an IIRFilterNode (feedback[0] = 1).
export function bilinear({ b, a }, sampleRate) {
  const c = 2 * sampleRate;
  const n = Math.max(b.length, a.length) - 1;
  const term = (k) => mul(pow([1, -1], k), pow([1, 1], n - k)).map((x) => x * c ** k);
  const sum = (coefs) => coefs.reduce((acc, coef, k) => {
    const t = term(k);
    return acc.map((x, i) => x + coef * (t[i] ?? 0));
  }, new Array(n + 1).fill(0));
  const ff = sum(b);
  const fb = sum(a);
  return { feedforward: ff.map((x) => x / fb[0]), feedback: fb.map((x) => x / fb[0]) };
}

// |H| of a digital filter at hz.
export function magnitude({ feedforward, feedback }, hz, sampleRate) {
  const w = (2 * Math.PI * hz) / sampleRate;
  const at = (coefs) => coefs.reduce(([re, im], c, k) => [re + c * Math.cos(-w * k), im + c * Math.sin(-w * k)], [0, 0]);
  const [nr, ni] = at(feedforward);
  const [dr, di] = at(feedback);
  return Math.hypot(nr, ni) / Math.hypot(dr, di);
}

// Knobs 0..1 -> digital filter. The bass pot is a log-taper pot (Yeh: exp(3.4 (x - 1))).
// The circuit loses a lot of level, so it is lifted until its loudest frequency is at
// unity with every knob at noon; turning knobs still changes the loudness, as on the amp.
const GRID = Array.from({ length: 40 }, (_, i) => 30 * 2 ** (i / 4)); // 30 Hz .. ~25 kHz
export function toneStackFilter(name, { treble = 0.5, middle = 0.5, bass = 0.5 }, sampleRate) {
  const circuit = CIRCUITS[name];
  const make = (t, m, l) => bilinear(analogCoefficients(circuit, t, m, Math.exp(3.4 * (l - 1))), sampleRate);
  const noon = make(0.5, 0.5, 0.5);
  const ref = Math.max(...GRID.filter((hz) => hz < sampleRate / 2).map((hz) => magnitude(noon, hz, sampleRate)));
  const f = make(treble, middle, bass);
  return { feedforward: f.feedforward.map((x) => x / ref), feedback: f.feedback };
}
