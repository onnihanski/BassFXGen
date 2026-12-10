// The real rig for the calibration page: Web Audio plays the test sounds into the
// pedal and records what comes back; Web MIDI picks the effect and turns the knobs.
// Browser only. Same interface as createSimulatedRig() in calibration-sim.js.
//
// NOT YET TRIED ON A REAL PEDAL. What it relies on:
// - Changing a slot's effect ID makes the pedal load that effect with its own
//   default values and answer with the whole patch (64 12): seen on a B2 FOUR.
// - Effect ID 0 empties a slot (seen), and parameter 0 switches a slot on and off.
// - The B2 FOUR's USB audio records after the effects and the DI MODEL but before
//   the master EQ and volume (manual p. 6). Sound sent to it over USB is added
//   after the effects, so the test sound must go in through the INPUT jack.

import { findLag, syncSignal, rmsDb } from './calibration-dsp.js';
import {
  editEnable, paramEdit, rawValue, isCurrentPatchDump, PARAM_ON_OFF, PARAM_EFFECT_ID, FIRST_KNOB,
} from './zoom-sysex.js';
import { parseCurrentPatchDump, parsePTCF, valueFromRaw } from './zoom-patch.js';
import { sendMessages } from './midi.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const audioSupported = () => typeof AudioContext !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
export const canChooseOutput = () => typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

// Ask for the microphone once so device names show up, then list them.
export async function listAudioDevices() {
  const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
  probe.getTracks().forEach((t) => t.stop());
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: devices.filter((d) => d.kind === 'audioinput'),
    outputs: devices.filter((d) => d.kind === 'audiooutput'),
  };
}

// Open the audio side: an AudioContext (on the chosen output, where the browser
// lets a page choose) and the chosen input, unprocessed.
export async function openAudio({ inputId, outputId }) {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  if (outputId && canChooseOutput()) await ctx.setSinkId(outputId);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: inputId ? { exact: inputId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
    },
  });
  await ctx.audioWorklet.addModule(new URL('./calibration-recorder-worklet.js', import.meta.url));
  const source = ctx.createMediaStreamSource(stream);
  const recorder = new AudioWorkletNode(ctx, 'calibration-recorder', { numberOfOutputs: 1, outputChannelCount: [1] });
  const silent = ctx.createGain();
  silent.gain.value = 0;
  source.connect(recorder).connect(silent).connect(ctx.destination);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  await ctx.resume();

  let nextId = 1;
  const waiting = new Map();
  recorder.port.onmessage = (event) => {
    const resolve = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    resolve?.(event.data.samples);
  };
  const capture = (startFrame, length) => new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    recorder.port.postMessage({ id, startFrame, length });
  });
  let playing = null;

  return {
    sampleRate: ctx.sampleRate,
    inputLabel: stream.getAudioTracks()[0]?.label ?? '',
    // Play signal and record it plus extraSeconds. Returns the recording.
    async playAndRecord(signal, extraSeconds = 0.6) {
      const buffer = ctx.createBuffer(1, signal.length, ctx.sampleRate);
      buffer.copyToChannel(signal, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(out);
      const startTime = ctx.currentTime + 0.12;
      const startFrame = Math.round(startTime * ctx.sampleRate);
      const recorded = capture(startFrame, signal.length + Math.round(extraSeconds * ctx.sampleRate));
      playing = source;
      source.start(startTime);
      const samples = await recorded;
      playing = null;
      return samples;
    },
    // Record the input for seconds, from now.
    record(seconds) {
      return capture(null, Math.round(seconds * ctx.sampleRate));
    },
    // Silence at once (the Stop button).
    stopSound() {
      try { playing?.stop(); } catch { /* already stopped */ }
    },
    async close() {
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
    },
  };
}

// The knob values of the effect in pedal slot 0, read from a patch dump.
function defaultsFromDump(dump, effect, spec) {
  const parsed = parseCurrentPatchDump(dump);
  if (!parsed || !parsed.checksumOk) throw new Error('the patch the pedal sent back could not be read');
  const slot = parsePTCF(parsed.data).effects.find((e) => e.slot === 0);
  if (!slot) throw new Error('the patch the pedal sent back has no slot 1');
  const values = {};
  effect.params.forEach((param, i) => {
    const { value } = valueFromRaw(param, spec.params[i], slot.raw[i]);
    values[param.name] = value ?? (param.type === 'list' ? param.values[0] : param.min);
  });
  return values;
}

// connection: a PedalConnection (midi.js); audio: openAudio(); midiMap: the
// "effects" of vendor/msplus-kit/data/b2four/midi.json. Everything goes to pedal slot 0
// (the input end); the other slots are emptied once at the start.
export function createPedalRig({ connection, audio, midiMap, maxEffects = 5, settleMs = 250 }) {
  const device = connection.pedal.deviceId;
  let prepared = false;
  let known = {};
  let on = null;
  let latency = 0;

  async function send(bytes, label) {
    const result = await sendMessages(connection, [{ bytes, label }]);
    if (result.failed.length) throw new Error(`the pedal did not answer: ${result.failed.join(', ')}`);
  }

  return {
    simulated: false,
    sampleRate: audio.sampleRate,

    async selectEffect(effect) {
      const spec = midiMap[effect.id];
      if (!spec) throw new Error(`No MIDI data for ${effect.name}`);
      if (!prepared) {
        await send(editEnable(device), 'Parameter edit enable');
        const clear = [];
        for (let slot = 1; slot < maxEffects; slot++) {
          clear.push({ bytes: paramEdit(device, slot, PARAM_EFFECT_ID, 0), label: `Pedal slot ${slot}: empty`, optional: true });
        }
        await sendMessages(connection, clear);
        prepared = true;
      }
      const dump = await connection.request(
        paramEdit(device, 0, PARAM_EFFECT_ID, Number(spec.zoomId)),
        isCurrentPatchDump,
        `Pedal slot 0: effect ${effect.name}`,
        2000,
      );
      if (!dump) throw new Error(`the pedal did not answer when ${effect.name} was chosen`);
      known = defaultsFromDump(dump, effect, spec);
      on = null;
      await sleep(settleMs);
      return { defaults: { ...known }, zoomId: spec.zoomId };
    },

    async setKnobs(effect, values) {
      const spec = midiMap[effect.id];
      const messages = [];
      effect.params.forEach((param, i) => {
        const value = values[param.name];
        if (value === undefined || value === known[param.name]) return;
        messages.push({
          bytes: paramEdit(device, 0, FIRST_KNOB + i, rawValue(param, spec.params[i], value)),
          label: `${effect.name}: ${param.name} = ${value}`,
        });
      });
      if (messages.length === 0) return;
      await sendMessages(connection, messages);
      known = { ...known, ...values };
      await sleep(settleMs);
    },

    async setOn(next) {
      if (next === on) return;
      await sendMessages(connection, [{ bytes: paramEdit(device, 0, PARAM_ON_OFF, next ? 1 : 0), label: `Effect ${next ? 'on' : 'off'}` }]);
      on = next;
      await sleep(settleMs);
    },

    async measureLatency(levelDb) {
      const sync = syncSignal(audio.sampleRate, levelDb);
      const recorded = await audio.playAndRecord(sync, 0.6);
      const { lag, confidence } = findLag(recorded, sync, Math.round(0.6 * audio.sampleRate));
      latency = lag;
      return { latencyMs: (lag / audio.sampleRate) * 1000, confidence };
    },

    async play(signal) {
      const recorded = await audio.playAndRecord(signal, latency / audio.sampleRate + 0.05);
      return recorded.slice(latency, latency + signal.length);
    },

    async inputLevelDb(seconds = 0.2) {
      return rmsDb(await audio.record(seconds));
    },

    async finish() {},
  };
}
