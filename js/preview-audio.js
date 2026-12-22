// "Listen" (#94): builds the recipe's chain out of Web Audio nodes and plays
// a loop, an audio file or live input through it. The plans come from
// js/preview-plan.js; this file only wires nodes. A rough sketch of the
// sound, not Zoom's: see the GUESS notes in preview-plan.js.

import { shaperCurve, reverbImpulse, WORKLET_KINDS } from './preview-plan.js';
import { toneStackFilter } from './preview-tonestack.js';
import { cabinetImpulse } from './preview-cabinet.js';

// The pitch-shift library works on blocks of sound. Its default (120 ms) is too short
// for a bass: low notes came out up to a semitone off. Twice that keeps them within
// about 30 cents, and the block length is also the delay.
export const STRETCH_BLOCK = { blockMs: 240, intervalMs: 40 };
export const STRETCH_LATENCY = STRETCH_BLOCK.blockMs / 1000;
const STRETCH_URL = new URL('../vendor/signalsmith-stretch/SignalsmithStretch.mjs', import.meta.url).href;
const STRETCH_TIMEOUT = 8000; // ms to load it before the delay-line shifter takes over
let stretchLib = null;
// Fetched only when a recipe first needs it; a failed download is tried again next time.
function loadStretch() {
  stretchLib ??= import(STRETCH_URL).then((m) => {
    m.default.moduleUrl = STRETCH_URL; // load the worklet from the same file (no blob)
    return m.default;
  }).catch((err) => { stretchLib = null; throw err; });
  return stretchLib;
}

// Load the sample-by-sample effects (octaver, gate, swell, synth, single-note pitch shifter) into the
// audio context. Returns false if the browser can't; those effects then pass through.
export async function loadWorklet(ctx) {
  try {
    await ctx.audioWorklet.addModule(new URL('./preview-worklet.js', import.meta.url));
    return true;
  } catch {
    return false;
  }
}

// What each sample-by-sample effect gets from its plan (the block wrapper
// does wet, dry and output level).
function dspParams(p) {
  switch (p.kind) {
    case 'octave': return { sub1: p.sub1, sub2: p.sub2, toneHz: p.toneHz, style: p.style, minHz: p.minHz, mod: p.mod, loDb: p.loDb, hiDb: p.hiDb, dry: p.innerDry ?? 0 };
    case 'vibe': return { speedHz: p.speedHz, depth: p.depth, chorus: p.chorus };
    case 'gate': return { thresholdDb: p.thresholdDb, releaseMs: p.releaseMs };
    case 'swell': return { attackMs: p.attackMs, curve: p.curve };
    case 'comp': return {
      thresholdDb: p.threshold, ratio: p.ratio, kneeDb: p.knee, attackMs: p.attack * 1000, releaseMs: p.release * 1000,
      style: p.style ?? 'peak', splitHz: p.splitHz ?? 0, lowThresholdDb: p.lowThreshold, highThresholdDb: p.highThreshold,
      makeupDb: p.makeupDb ?? 0,
    };
    case 'synth': return { wave: p.wave, octave: p.octave, baseHz: p.baseHz, rangeHz: p.rangeHz, reso: p.reso, wet: 1, dry: 0 };
    case 'envfilter': return {
      source: p.source, type: p.type, poles: p.poles, base: p.base, octaves: p.octaves, down: p.down, sense: p.sense,
      attackMs: p.attackMs, releaseMs: p.releaseMs, wave: p.wave, steps: p.steps, rate: p.rate, glideMs: p.glideMs, q: p.q, formant: p.formant,
    };
    default: return {};
  }
}

const VOICED_POST = 0.35;
const SMOOTH = 0.02; // seconds: knob turns glide instead of clicking
const finite = (v, fallback) => (Number.isFinite(v) ? v : fallback);
// After the clipper: unity for a clean signal (the soft curve doubles small
// signals), turned down as the gain goes up so a drive is not much louder than clean.
const postGain = (preGain) => 0.5 / (1 + 0.3 * Math.log2(Math.max(1, preGain)));

// Curves are the same for every effect of a kind, so make each once.
const curves = new Map();
const curveOf = (type) => curves.get(type) ?? curves.set(type, shaperCurve(type)).get(type);

// worklet: loadWorklet() succeeded for this context.
export function createEngine(ctx, { worklet = false } = {}) {
  const now = () => ctx.currentTime;
  const set = (param, value) => {
    param.cancelScheduledValues(now());
    param.setTargetAtTime(value, now(), SMOOTH);
  };
  const gain = (value = 1) => {
    const g = ctx.createGain();
    g.gain.value = value;
    return g;
  };
  const biquad = (type, freq, q = 0.7, dB = 0) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    f.gain.value = dB;
    return f;
  };
  const lfo = (type, rate) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = rate;
    o.start();
    return o;
  };
  // One second of a rising ramp, -1 to 1: played at playbackRate r it repeats r times a second.
  let ramp = null;
  const rampBuffer = () => {
    if (ramp) return ramp;
    ramp = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = ramp.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = -1 + (2 * i) / d.length;
    return ramp;
  };
  // The amp's tone circuit as an IIR filter. IIR filters can't change their
  // coefficients, so a knob turn builds a new one and crossfades to it
  // (at most every 40 ms while a knob is being turned).
  const toneStackSlot = (settings) => {
    const input = gain();
    const output = gain();
    let current = null;
    let key = '';
    let timer = null;
    let pending = null;
    const swap = (s) => {
      const k = `${s.circuit}:${s.treble}:${s.middle}:${s.bass}`;
      if (k === key) return;
      key = k;
      const { feedforward, feedback } = toneStackFilter(s.circuit, s, ctx.sampleRate);
      const filter = ctx.createIIRFilter(feedforward, feedback);
      const fade = gain(current ? 0 : 1);
      input.connect(filter).connect(fade).connect(output);
      if (current) {
        const old = current;
        set(old.fade.gain, 0);
        set(fade.gain, 1);
        setTimeout(() => { old.filter.disconnect(); old.fade.disconnect(); }, 200);
      }
      current = { filter, fade };
    };
    swap(settings);
    return {
      input,
      output,
      update(s) {
        pending = s;
        if (timer) return;
        timer = setTimeout(() => { timer = null; swap(pending); }, 40);
      },
      stop: () => clearTimeout(timer),
    };
  };
  // Cabinet impulse responses, made once per cabinet.
  const cabinets = new Map();
  const cabinetBuffer = (id) => {
    if (!cabinets.has(id)) {
      const h = cabinetImpulse(id, ctx.sampleRate);
      const buf = ctx.createBuffer(1, h.length, ctx.sampleRate);
      buf.copyToChannel(h, 0);
      cabinets.set(id, buf);
    }
    return cabinets.get(id);
  };
  // A list of nodes connected in a row; returns [first, last].
  const series = (nodes) => {
    for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
    return [nodes[0], nodes[nodes.length - 1]];
  };
  const setBands = (filters, bands) => bands.forEach((b, i) => {
    set(filters[i].frequency, Math.min(finite(b.freq, 1000), ctx.sampleRate / 2 - 100));
    set(filters[i].gain, finite(b.gain, 0));
    set(filters[i].Q, finite(b.q, 0.7));
  });

  // --- One builder per plan kind: returns { input, output, update(plan), stop() } ---
  // Playing live input: effects must answer at once (see pitch).
  let live = false;

  const builders = {
    pass() {
      const g = gain();
      return { input: g, output: g, update() {} };
    },

    eq(p) {
      const filters = p.bands.map((b) => biquad(b.type, b.freq, b.q, b.gain));
      if (!filters.length) return builders.pass();
      const [input, output] = series(filters);
      return { input, output, update: (q) => setBands(filters, q.bands) };
    },

    // With AudioWorklet: the sample-by-sample compressor (js/preview-dsp.js, #174).
    // Without: the browser's compressor (look-ahead and its own make-up gain).
    comp(p) {
      if (worklet) {
        const node = new AudioWorkletNode(ctx, 'bfx-dsp', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          // A stereo chain before it is mixed down (the processor reads one channel).
          channelCount: 1,
          channelCountMode: 'explicit',
          processorOptions: { kind: 'comp', params: dspParams(p) },
        });
        const filters = p.bands.map((b) => biquad(b.type, b.freq, b.q, b.gain));
        const [, output] = series([node, ...filters]);
        const update = (q) => {
          node.port.postMessage(dspParams(q));
          setBands(filters, q.bands);
        };
        return { input: node, output, update, stop: () => node.port.close() };
      }
      const comp = ctx.createDynamicsCompressor();
      const filters = p.bands.map((b) => biquad(b.type, b.freq, b.q, b.gain));
      const [, output] = series([comp, ...filters]);
      const update = (q) => {
        set(comp.threshold, q.threshold);
        set(comp.ratio, q.ratio);
        set(comp.knee, q.knee);
        set(comp.attack, q.attack);
        set(comp.release, q.release);
        setBands(filters, q.bands);
      };
      update(p);
      return { input: comp, output, update };
    },

    // Moving filters without AudioWorklet: a plain filter pushed by the playing level or
    // an oscillator, in Hz. With it, js/preview-dsp.js SweepFilter does them (#188).
    envfilter(p) {
      if (worklet) return dsp(p);
      const filter = biquad(p.type, p.base, p.q);
      const amount = gain(0);
      amount.connect(filter.frequency);
      const input = gain();
      input.connect(filter);
      let osc = null;
      if (p.source === 'lfo') {
        osc = lfo(p.wave === 'sine' || p.wave === 'tri' ? 'sine' : 'square', p.rate);
        osc.connect(amount);
      } else {
        const rect = ctx.createWaveShaper();
        rect.curve = curveOf('abs');
        series([input, rect, biquad('lowpass', 10, 0.5), amount]);
      }
      const update = (q) => {
        const top = q.base * 2 ** q.octaves;
        const range = (top - q.base) * (q.down ? -1 : 1);
        set(filter.Q, q.q);
        set(filter.frequency, osc ? (top + q.base) / 2 : q.down ? top : q.base);
        // Played notes average about 0.2 after rectifying (loops peak at 0.5): a GUESS.
        set(amount.gain, osc ? range / 2 : range * Math.min(4, q.sense));
        if (osc) set(osc.frequency, q.wave === 'steps' || q.wave === 'random' ? q.rate / 2 : q.rate);
      };
      update(p);
      return { input, output: filter, update, stop: () => osc?.stop() };
    },

    // Clipping stages in series (a voiced drive has its own, js/preview-voicing.js;
    // others have one), the clean term (Tube Screamer), fixed filters, tone and EQ.
    drive(p) {
      const stageList = Array.isArray(p.stages) ? p.stages : [{ filters: [], gain: p.preGain, curve: p.curve, outScale: 1 }];
      const input = gain();
      const sum = gain();
      const stages = stageList.map((s) => {
        const filters = s.filters.map((f) => biquad(f.type, f.freq, f.q ?? 0.7, f.gain ?? 0));
        const pre = gain(s.gain);
        const shaper = ctx.createWaveShaper();
        shaper.curve = curveOf(s.curve);
        shaper.oversample = '4x';
        const scale = gain(s.outScale ?? 1);
        return { nodes: [...filters, pre, shaper, scale], filters, pre, scale };
      });
      series([input, ...stages.flatMap((s) => s.nodes), sum]);
      const clean = gain(p.unity ?? 0);
      input.connect(clean).connect(sum);
      const dc = biquad('highpass', 25, 0.7);
      const fixed = (p.post ?? []).map((f) => biquad(f.type, f.freq, f.q ?? 0.7, f.gain ?? 0));
      const tone = biquad('lowpass', p.toneHz, 0.7);
      const bands = p.bands.map((b) => biquad(b.type, b.freq, b.q, b.gain));
      // Voiced stages end near the original's output swing (outScale), about 9 dB over
      // the loops: bring that down, and the level match at the pedal's defaults (#168)
      // does the rest (measured on the built-in bass loop).
      const postOf = (q) => (Array.isArray(q.stages) ? VOICED_POST : postGain(q.preGain));
      const post = gain(postOf(p));
      const [, output] = series([sum, dc, ...fixed, tone, ...bands, post]);
      const update = (q) => {
        const next = Array.isArray(q.stages) ? q.stages : [{ filters: [], gain: q.preGain }];
        stages.forEach((s, i) => {
          if (!next[i]) return;
          set(s.pre.gain, next[i].gain);
          if (next[i].filters.length === s.filters.length) setBands(s.filters, next[i].filters);
        });
        set(clean.gain, q.unity ?? 0);
        set(post.gain, postOf(q));
        set(tone.frequency, q.toneHz);
        setBands(bands, q.bands);
      };
      return { input, output, update };
    },

    amp(p) {
      const bands = p.bands.map((b) => biquad(b.type, b.freq, b.q, b.gain));
      const pre = gain(p.preGain);
      const shaper = ctx.createWaveShaper();
      shaper.curve = curveOf(p.curve);
      shaper.oversample = '4x';
      const post = gain(postGain(p.preGain));
      // After the first valve stage, like on the amp: the passive tone circuit.
      const stack = p.toneStack ? toneStackSlot(p.toneStack) : null;
      const hp = biquad('highpass', p.cabHighpass, 0.7);
      const [input] = series([...bands, pre, shaper, post, stack ? stack.input : hp]);
      if (stack) stack.output.connect(hp);
      // The speaker cabinet: a computed impulse response (js/preview-cabinet.js).
      // Preamps have none: two gentle low-passes just take the fizz off.
      let lp1 = null;
      let lp2 = null;
      let output;
      const ownIr = cabOverride instanceof AudioBuffer ? cabOverride : null;
      if (p.cab && cabOverride !== 'none') {
        const conv = ctx.createConvolver();
        // A loaded IR can be at any level, so let the browser even it out.
        conv.normalize = Boolean(ownIr);
        conv.buffer = ownIr ?? cabinetBuffer(p.cab);
        output = hp.connect(conv);
      } else {
        lp1 = biquad('lowpass', p.cabLowpass, 0.7);
        lp2 = biquad('lowpass', p.cabLowpass * 1.4, 0.5);
        output = series([hp, lp1, lp2])[1];
      }
      const update = (q) => {
        if (stack && q.toneStack) stack.update(q.toneStack);
        setBands(bands, q.bands);
        set(pre.gain, q.preGain);
        set(post.gain, postGain(q.preGain));
        set(hp.frequency, q.cabHighpass);
        if (lp1) {
          set(lp1.frequency, q.cabLowpass);
          set(lp2.frequency, q.cabLowpass * 1.4);
        }
      };
      return { input, output, update, stop: () => stack?.stop() };
    },

    // Chorus, flanger and vibrato: two delay lines swung by one LFO in opposite
    // directions, one per side, for some stereo width.
    chorus(p) {
      const input = gain();
      const hp = biquad('highpass', Math.max(10, p.lowCut), 0.7);
      const tone = biquad('lowpass', p.toneHz, 0.7);
      const merger = ctx.createChannelMerger(2);
      const osc = lfo('sine', p.rate);
      const sides = [1, -1].map((sign, ch) => {
        const delay = ctx.createDelay(0.1);
        delay.delayTime.value = p.delayMs / 1000;
        const depth = gain(0);
        osc.connect(depth).connect(delay.delayTime);
        const fb = gain(0);
        hp.connect(delay);
        delay.connect(fb).connect(delay);
        delay.connect(merger, 0, ch);
        return { delay, depth, fb, sign };
      });
      input.connect(hp);
      merger.connect(tone);
      const update = (q) => {
        set(hp.frequency, Math.max(10, q.lowCut));
        set(tone.frequency, q.toneHz);
        set(osc.frequency, q.rate);
        for (const s of sides) {
          set(s.delay.delayTime, q.delayMs / 1000);
          set(s.depth.gain, (s.sign * q.depthMs) / 2000);
          set(s.fb.gain, q.feedback);
        }
      };
      update(p);
      return { input, output: tone, update, stop: () => osc.stop() };
    },

    phaser(p) {
      const stages = Array.from({ length: p.stages }, () => biquad('allpass', p.base, p.q));
      const osc = lfo('sine', p.rate);
      const depth = gain(0);
      osc.connect(depth);
      for (const s of stages) depth.connect(s.frequency);
      const [input, output] = series(stages);
      const update = (q) => {
        const top = q.base * 2 ** q.octaves;
        for (const s of stages) {
          set(s.frequency, (q.base + top) / 2);
          set(s.Q, q.q);
        }
        set(depth.gain, (top - q.base) / 2);
        set(osc.frequency, q.rate);
      };
      update(p);
      return { input, output, update, stop: () => osc.stop() };
    },

    tremolo(p) {
      const amp = gain(1);
      const osc = lfo(p.wave, p.rate);
      const depth = gain(0);
      osc.connect(depth).connect(amp.gain);
      const update = (q) => {
        set(amp.gain, 1 - q.depth / 2);
        set(depth.gain, q.depth / 2);
        set(osc.frequency, q.rate);
      };
      update(p);
      return { input: amp, output: amp, update, stop: () => osc.stop() };
    },

    pan(p) {
      const panner = ctx.createStereoPanner();
      const osc = lfo(p.wave, p.rate);
      const depth = gain(0);
      osc.connect(depth).connect(panner.pan);
      const update = (q) => {
        set(depth.gain, q.depth);
        set(osc.frequency, q.rate);
      };
      update(p);
      return { input: panner, output: panner, update, stop: () => osc.stop() };
    },

    ring(p) {
      const amp = gain(0);
      const osc = lfo('sine', p.freq);
      osc.connect(amp.gain);
      return { input: amp, output: amp, update: (q) => set(osc.frequency, q.freq), stop: () => osc.stop() };
    },

    // Pitch shifter: each voice reads the signal through two delay taps whose
    // delay slides along a ramp and crossfades between them, the classic
    // delay-line pitch shifter. Grainy, but octaves and harmonies come through.
    // The ramp is a looped buffer, not an oscillator: built-in sawtooth waves
    // are scaled down to make room for their ripple, which would detune the shift.
    // Used for a few cents of detune, and for everything when there is no AudioWorklet.
    pitchDelayLine(p) {
      const input = gain();
      const pre = ctx.createDelay(1);
      pre.delayTime.value = p.preDelayMs / 1000;
      const output = biquad('lowpass', p.toneHz ?? 14000, 0.7);
      input.connect(pre);
      const WINDOW = 0.07; // seconds of delay each tap sweeps over
      const voices = p.voices.map(() => {
        const level = gain(0);
        // Two taps half a cycle apart (the second ramp starts halfway): they take turns.
        const taps = [0, 0.5].map((offset) => {
          const delay = ctx.createDelay(1);
          delay.delayTime.value = WINDOW / 2;
          const ramp = ctx.createBufferSource();
          ramp.buffer = rampBuffer();
          ramp.loop = true;
          ramp.playbackRate.value = 0.01;
          const sweep = gain(0);
          ramp.connect(sweep).connect(delay.delayTime);
          const shaper = ctx.createWaveShaper();
          shaper.curve = curveOf('window');
          const fade = gain(0);
          ramp.connect(shaper).connect(fade.gain);
          pre.connect(delay).connect(fade).connect(level);
          ramp.start(0, offset);
          return { ramp, sweep };
        });
        level.connect(output);
        return { level, taps };
      });
      const update = (q) => {
        q.voices.forEach((v, i) => {
          const voice = voices[i];
          const ratio = 2 ** (v.semitones / 12);
          // The ramp slides the delay by WINDOW per cycle: pitch ratio = 1 -/+ WINDOW * rate.
          const rate = Math.max(0.01, Math.abs(1 - ratio) / WINDOW);
          const dir = ratio < 1 ? 1 : -1;
          voice.taps.forEach((t) => {
            set(t.ramp.playbackRate, rate);
            set(t.sweep.gain, (dir * WINDOW) / 2);
          });
          set(voice.level.gain, v.level);
        });
        set(pre.delayTime, q.preDelayMs / 1000);
        set(output.frequency, q.toneHz ?? 14000);
      };
      update(p);
      return {
        input,
        output,
        update,
        stop: () => voices.forEach((v) => v.taps.forEach((t) => t.ramp.stop())),
      };
    },

    // Single notes, cycle by cycle (js/preview-dsp.js MonoShifter).
    pitchMono(p) {
      const node = new AudioWorkletNode(ctx, 'bfx-dsp', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { kind: 'shift', params: { semitones: p.voices[0].semitones, harmony: p.harmony } },
      });
      const tone = biquad('lowpass', p.toneHz, 0.7);
      const output = gain(p.voices[0].level);
      node.connect(tone).connect(output);
      const update = (q) => {
        node.port.postMessage({ semitones: q.voices[0].semitones, harmony: q.harmony });
        set(tone.frequency, q.toneHz);
        set(output.gain, q.voices[0].level);
      };
      return { input: node, output, update, stop: () => node.port.close() };
    },

    // Three shifters (#186, see pitchPlan). The library (vendor/signalsmith-stretch) is
    // STRETCH_LATENCY late, so the block delays its dry sound to match and the engine
    // delays the drums. It is silent until it has loaded; if it can't load, and for live
    // playing, the single-note shifter does the job.
    pitch(p) {
      if (!worklet || !p.shifter || p.shifter === 'delay') return builders.pitchDelayLine(p);
      if (live || p.shifter === 'mono') return builders.pitchMono(p);
      const input = gain();
      const output = gain();
      let last = p;
      let node = null;
      let tone = null;
      let fallback = null;
      let stopped = false;
      const fx = {
        input,
        output,
        latency: STRETCH_LATENCY,
        update(q) {
          last = q;
          if (fallback) return fallback.update(q);
          if (!node) return undefined;
          set(tone.frequency, q.toneHz);
          set(output.gain, q.voices[0].level);
          return node.schedule({ active: true, semitones: q.voices[0].semitones });
        },
        stop() {
          stopped = true;
          fallback?.stop();
          if (node) releaseStretch(node);
        },
      };
      fx.ready = stretchNode().then((n) => {
        if (stopped) { releaseStretch(n); return; }
        node = n;
        tone = biquad('lowpass', last.toneHz, 0.7);
        input.connect(node).connect(tone).connect(output);
        // Wait for the shift to reach the audio thread: an offline render may start at once.
        return fx.update(last);
      }).catch(() => {
        if (stopped) return;
        fallback = builders.pitchMono(last);
        input.connect(fallback.input);
        fallback.output.connect(output);
        fx.latency = 0;
        fx.onLatency?.();
      });
      return fx;
    },

    delay(p) {
      const delay = ctx.createDelay(5);
      delay.delayTime.value = p.timeMs / 1000;
      const damp = biquad('lowpass', p.dampHz, 0.5);
      const fb = gain(p.feedback);
      delay.connect(damp).connect(fb).connect(delay);
      const osc = lfo('sine', Math.max(0.01, p.modRate));
      const wow = gain(0);
      osc.connect(wow).connect(delay.delayTime);
      const update = (q) => {
        set(delay.delayTime, q.timeMs / 1000);
        set(damp.frequency, q.dampHz);
        set(fb.gain, q.feedback);
        set(osc.frequency, Math.max(0.01, q.modRate));
        set(wow.gain, q.modMs / 1000);
      };
      update(p);
      return { input: delay, output: damp, update, stop: () => osc.stop() };
    },

    reverb(p) {
      const pre = ctx.createDelay(1.1);
      pre.delayTime.value = p.preDelayMs / 1000;
      const conv = ctx.createConvolver();
      pre.connect(conv);
      let made = '';
      let timer = null;
      const make = (q) => {
        // Re-make the impulse only when its sound changes (it takes a moment).
        const key = `${q.decay.toFixed(2)}:${Math.round(q.toneHz)}:${q.gated}:${q.style}`;
        if (key === made) return;
        made = key;
        const [l, r] = reverbImpulse(ctx.sampleRate, q);
        const buf = ctx.createBuffer(2, l.length, ctx.sampleRate);
        buf.copyToChannel(l, 0);
        buf.copyToChannel(r, 1);
        conv.buffer = buf;
      };
      make(p);
      const update = (q) => {
        set(pre.delayTime, q.preDelayMs / 1000);
        clearTimeout(timer);
        timer = setTimeout(() => make(q), 150);
      };
      return { input: pre, output: conv, update, stop: () => clearTimeout(timer) };
    },
  };

  // Sample-by-sample effects run in the AudioWorklet (js/preview-worklet.js).
  const dsp = (p) => {
    if (!worklet) return builders.pass();
    const node = new AudioWorkletNode(ctx, 'bfx-dsp', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { kind: p.kind, cutoffHz: p.trackHz, params: dspParams(p) },
    });
    return { input: node, output: node, update: (q) => node.port.postMessage(dspParams(q)), stop: () => node.port.close() };
  };
  for (const kind of WORKLET_KINDS) builders[kind] = dsp;

  // The library's nodes never end by themselves, so a removed one is kept for the
  // next pitch shifter instead of piling up.
  const idleStretch = [];
  function stretchNode() {
    const idle = idleStretch.pop();
    if (idle) return Promise.resolve(idle);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), STRETCH_TIMEOUT); });
    const made = loadStretch().then((create) => create(ctx, {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
    })).then(async (node) => { await node.configure(STRETCH_BLOCK); return node; });
    return Promise.race([made, late]).finally(() => clearTimeout(timer));
  }
  function releaseStretch(node) {
    node.disconnect();
    node.schedule({ active: false });
    node.configure(STRETCH_BLOCK); // forget the sound still inside
    idleStretch.push(node);
  }

  // Every block gets the same wrapper: dry and wet levels, output level, and
  // the footswitch (off = the sound goes straight through).
  function block(entry) {
    const fx = (builders[entry.plan.kind] ?? builders.pass)(entry.plan);
    const input = gain();
    const dry = gain(0);
    const wet = gain(0);
    const out = gain(1);
    // A late effect (the pitch-shift library) gets its dry sound equally late.
    const dryDelay = fx.latency ? ctx.createDelay(1) : null;
    if (dryDelay) {
      dryDelay.delayTime.value = fx.latency;
      input.connect(dryDelay).connect(dry).connect(out);
      fx.onLatency = () => { dryDelay.delayTime.value = fx.latency; alignDrums(); };
    } else {
      input.connect(dry).connect(out);
    }
    input.connect(fx.input);
    fx.output.connect(wet).connect(out);
    const update = (e) => {
      const p = e.plan;
      const on = !e.off;
      set(wet.gain, on ? finite(p.wet, 1) : 0);
      set(dry.gain, on ? finite(p.dry, 0) : 1);
      set(out.gain, on ? finite(p.out, 1) : 1);
      fx.update(p);
    };
    update(entry);
    return {
      input,
      output: out,
      update,
      ready: fx.ready,
      get latency() { return fx.latency ?? 0; },
      stop() {
        fx.stop?.();
        input.disconnect();
        out.disconnect();
      },
    };
  }

  // --- The fixed part: source -> mono input -> chain -> level -> volume -> limiter -> speakers ---
  const inputBus = ctx.createGain();
  // Mono in, like a bass or guitar cable (a stereo file or interface is mixed down).
  inputBus.channelCount = 1;
  inputBus.channelCountMode = 'explicit';
  inputBus.channelInterpretation = 'speakers';
  const chainOut = gain(1);
  const level = gain(1);
  const dryPath = gain(0);
  const volume = gain(0.7);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  chainOut.connect(level).connect(volume);
  volume.connect(limiter).connect(ctx.destination);
  // Drums (#109) skip the chain and the Level knob, and follow the listening volume.
  const drumBus = gain(0.55);
  // Late by as much as the chain, and so is the dry comparison, to keep them together.
  const drumDelay = ctx.createDelay(2);
  const dryPathDelay = ctx.createDelay(2);
  drumDelay.delayTime.value = 0;
  dryPathDelay.delayTime.value = 0;
  drumBus.connect(drumDelay).connect(volume);
  inputBus.connect(dryPathDelay).connect(dryPath).connect(volume);
  function alignDrums() {
    const seconds = Math.min(2, blocks.reduce((sum, b) => sum + b.latency, 0));
    drumDelay.delayTime.value = seconds;
    dryPathDelay.delayTime.value = seconds;
  }
  let drumSources = [];

  let blocks = [];
  let shape = null;
  let lastPlanned = [];
  let lastShape = '';
  // Cabinet for every amp: null = each amp's computed cabinet, 'none' = no
  // cabinet (DI), or an AudioBuffer = the user's own impulse response file.
  let cabOverride = null;
  let dryOnly = false;
  let pending = null;
  let source = null;

  function wire() {
    let from = inputBus;
    for (const b of blocks) {
      from.connect(b.input);
      from = b.output;
    }
    from.connect(chainOut);
  }

  function rebuild(planned) {
    inputBus.disconnect();
    inputBus.connect(dryPathDelay);
    for (const b of blocks) b.stop();
    blocks = planned.map(block);
    wire();
    alignDrums();
  }

  return {
    // planned: from planChain(); newShape: from chainShape(). Same shape = turn
    // the knobs in place; a new shape is rebuilt behind a short fade.
    setChain(planned, newShape) {
      lastPlanned = planned;
      lastShape = newShape;
      if (newShape === shape && !pending) {
        planned.forEach((entry, i) => blocks[i].update(entry));
        return;
      }
      shape = newShape;
      if (pending) { pending.planned = planned; return; }
      pending = { planned };
      set(chainOut.gain, 0);
      setTimeout(() => {
        rebuild(pending.planned);
        pending = null;
        set(chainOut.gain, dryOnly ? 0 : 1);
      }, blocks.length ? 60 : 0);
    },
    // Swap the cabinet of every amp (see cabOverride) and rebuild the chain.
    setCabinet(choice) {
      cabOverride = choice;
      shape = null; // forces a rebuild
      this.setChain(lastPlanned, lastShape);
    },
    // Resolves when the chain is built and its libraries have loaded (for offline renders).
    async ready() {
      while (pending) await new Promise((resolve) => setTimeout(resolve, 5));
      await Promise.all(blocks.map((b) => b.ready));
    },
    // Hear the source without any effects, to compare.
    setDry(on) {
      dryOnly = on;
      set(chainOut.gain, on ? 0 : 1);
      set(dryPath.gain, on ? 1 : 0);
    },
    setVolume(v) { set(volume.gain, v); },
    setLevel(v) { set(level.gain, v); },
    // A looping AudioBuffer or a MediaStream (live input). when: context time
    // to start a buffer at (0 = now), so it can line up with the drums.
    play(input, when = 0) {
      this.stopSource();
      // Live playing can't wait for the pitch-shift library: use the single-note shifter.
      const nowLive = !(input instanceof AudioBuffer);
      if (nowLive !== live) {
        live = nowLive;
        if (lastPlanned.some((e) => e.plan.shifter === 'poly')) {
          shape = null;
          this.setChain(lastPlanned, lastShape);
        }
      }
      if (input instanceof AudioBuffer) {
        const node = ctx.createBufferSource();
        node.buffer = input;
        node.loop = true;
        node.connect(inputBus);
        node.start(when);
        source = node;
      } else {
        source = ctx.createMediaStreamSource(input);
        source.connect(inputBus);
      }
    },
    // Drums: an optional one-shot count-in at `when`, then the looping groove
    // right after it (or at `when` without a count-in).
    playDrums(loop, { countIn = null, when = 0 } = {}) {
      this.stopDrums();
      let at = when || now();
      if (countIn) {
        const one = ctx.createBufferSource();
        one.buffer = countIn;
        one.connect(drumBus);
        one.start(at);
        drumSources.push(one);
        at += countIn.duration;
      }
      if (loop) {
        const node = ctx.createBufferSource();
        node.buffer = loop;
        node.loop = true;
        node.connect(drumBus);
        node.start(at);
        drumSources.push(node);
      }
      return at;
    },
    // Takes (#115): send the final mix ('output') or the drums alone ('drums')
    // into a recorder node too.
    tap(node, what = 'output') {
      (what === 'drums' ? drumDelay : limiter).connect(node);
    },
    untap(node) {
      for (const from of [limiter, drumDelay]) {
        try { from.disconnect(node); } catch { /* wasn't connected */ }
      }
    },
    stopDrums() {
      for (const node of drumSources) {
        try { node.stop(); } catch { /* already stopped */ }
        node.disconnect();
      }
      drumSources = [];
    },
    stopSource() {
      if (!source) return;
      try { source.stop?.(); } catch { /* already stopped */ }
      source.disconnect();
      source = null;
    },
  };
}
