// "Listen" bar on the recipe card (#94): hear the recipe without the pedal.
// Plays a built-in loop, the user's own audio file or live input (an audio
// interface) through a rough Web Audio copy of the chain. Knob turns,
// footswitches and chain edits change the sound while it plays.

import { planChain, chainShape, notSimulated } from './preview-plan.js';
import { loopsFor, renderLoop, DEFAULT_BPM } from './preview-loops.js';
import { clampBpm, tapTempo } from './practice-tempo.js';
import { GROOVES, grooveForRhythm, renderDrums, renderCountIn } from './drum-synth.js';
import { createEngine, loadWorklet } from './preview-audio.js';
import { calibrateChain } from './preview-calibrated.js';
import { parseResults } from './calibration.js';

const SOURCE_KEY = 'bassfxgen.listenSource';
const VOLUME_KEY = 'bassfxgen.listenVolume';
const TEMPO_KEY = 'bassfxgen.listenTempo'; // last tempo, for recipes without a practice tempo
const DRUMS_KEY = 'bassfxgen.listenDrums'; // 'off', 'auto' or a groove id (#109)
const COUNT_IN_KEY = 'bassfxgen.listenCountIn';
const CAB_KEY = 'bassfxgen.listenCab'; // 'auto' or 'none'; a loaded IR file is not kept
// Measurements from calibrate.html (the page keeps its results under this key) and
// whether Listen should use them (set on that page).
const CALIBRATION_KEY = 'bassfxgen.calibration';
const CALIBRATION_ON_KEY = 'bassfxgen.listenCalibration';
const CLIP = 'clip';
const LIVE = 'live';

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode: fine */ }
}

// getRecipe() -> current recipe or null, getEffectsById() -> Map, getPedal() -> pedal,
// getPractice() -> the recipe's practice hint { bpm, rhythm } (#105, #109), or null.
export function initPreview({ getRecipe, getEffectsById, getPedal, getPractice = () => null }) {
  const $ = (id) => document.getElementById(id);
  const els = {
    play: $('listen-play'),
    source: $('listen-source'),
    dry: $('listen-dry'),
    volume: $('listen-volume'),
    file: $('listen-file'),
    cab: $('listen-cab'),
    ir: $('listen-ir'),
    status: $('listen-status'),
    tempo: $('listen-tempo'),
    tap: $('listen-tap'),
    drums: $('listen-drums'),
    countIn: $('listen-count-in'),
  };
  if (!els.play) return { refresh() {} };
  if (!(window.AudioContext || window.webkitAudioContext)) {
    els.play.disabled = true;
    els.play.title = 'This browser has no Web Audio';
    return { refresh() {} };
  }

  let ctx = null;
  let engine = null;
  let worklet = false;      // the octaver, gate, swell and synth blocks loaded
  let playing = false;
  let instrument = null;
  let clip = null;          // { buffer, name } of the user's own file
  let stream = null;        // live input
  let ownIr = null;         // { buffer, name } of the user's own cabinet impulse response
  const loopCache = new Map(); // `${loop id}@${rate}@${bpm}` -> AudioBuffer
  let hintBpm = null;       // the practice tempo last put in the field
  let startedBpm = null;    // the tempo the loop and drums were started at

  const say = (text) => { els.status.textContent = text; };
  const isGuitar = () => getPedal().id === 'g2four';

  // The calibration results, read once and again when the calibration page
  // (another tab) changes them. Only for the B2 Four, which they were measured on.
  let calibration;
  function calibrationResults() {
    if (calibration === undefined) {
      calibration = null;
      if (load(CALIBRATION_ON_KEY, 'off') === 'on') {
        try {
          const results = parseResults(load(CALIBRATION_KEY, ''));
          if (results.pedal === 'b2four') calibration = results;
        } catch {
          calibration = null;
        }
      }
    }
    return isGuitar() ? null : calibration;
  }
  window.addEventListener('storage', (event) => {
    if (event.key !== CALIBRATION_KEY && event.key !== CALIBRATION_ON_KEY) return;
    calibration = undefined;
    refresh();
  });
  // The recipe's chain as audio blocks, with measured numbers where there are some.
  function planned(recipe) {
    const effectsById = getEffectsById();
    const opts = { guitar: isGuitar() };
    return calibrateChain(planChain(recipe.slots, effectsById, opts), recipe.slots, effectsById, calibrationResults(), opts);
  }

  function fillSources() {
    const now = isGuitar() ? 'guitar' : 'bass';
    if (now === instrument) return false;
    const switched = instrument !== null;
    instrument = now;
    const loops = loopsFor(instrument);
    const options = loops.map((l) => new Option(l.label, l.id));
    options.push(new Option(clip ? `Your file: ${clip.name}` : 'Your own audio file…', CLIP));
    options.push(new Option('Live input (audio interface)', LIVE));
    els.source.replaceChildren(...options);
    const saved = load(SOURCE_KEY, '');
    els.source.value = [...els.source.options].some((o) => o.value === saved && saved !== CLIP) ? saved : loops[0].id;
    return switched;
  }

  function setPlaying(on) {
    playing = on;
    els.play.setAttribute('aria-pressed', String(on));
    els.play.textContent = on ? '■ Stop' : '▶ Listen';
    els.play.classList.toggle('on', on);
  }

  function describe() {
    const recipe = getRecipe();
    if (!recipe) return '';
    const chain = planned(recipe);
    const missing = notSimulated(chain, { noWorklet: !worklet });
    const measured = chain.filter((p) => !p.off && p.calibrated?.length);
    const results = calibrationResults();
    const parts = [measured.length
      ? `A sketch made in your browser, with numbers ${results.simulated ? 'from a SIMULATED calibration' : 'measured on your pedal'} for ` +
        `${measured.map((p) => `${p.name} (${p.calibrated.join(', ')})`).join(', ')}.`
      : 'A rough sketch made in your browser, not the pedal’s real sound.'];
    if (missing.length) {
      parts.push(`Heard dry: ${missing.map((m) => `${m.name} (${m.reason})`).join(', ')}.`);
    }
    return parts.join(' ');
  }

  function levelOf(recipe) {
    const l = Number(recipe?.level);
    return recipe?.level === null || recipe?.level === undefined || recipe?.level === '' || !Number.isFinite(l) ? 1 : Math.min(1.5, l / 80);
  }

  // --- Tempo of the built-in loops (#105) ---
  const bpm = () => clampBpm(Number(els.tempo.value) || DEFAULT_BPM);
  const playingLoop = () => playing && ![CLIP, LIVE].includes(els.source.value);
  // A new recipe with a practice tempo moves the field to it; a hand-set
  // tempo stays until then.
  function followRecipeTempo() {
    const hint = getPractice()?.bpm;
    if (!hint || hint === hintBpm) return false;
    hintBpm = hint;
    if (hint === bpm()) return false;
    els.tempo.value = String(hint);
    return true;
  }
  let retime = null;
  function setTempo(value, { now = false } = {}) {
    els.tempo.value = String(clampBpm(value));
    save(TEMPO_KEY, els.tempo.value);
    clearTimeout(retime);
    // Typing "120" passes 1 and 12 on the way, so wait a moment before re-rendering.
    // The field's change event also fires on blur (e.g. when Stop is pressed): only
    // a new tempo restarts, and only if still playing by then.
    const restart = () => { if (playing && bpm() !== startedBpm) start(); };
    if (playing) retime = setTimeout(restart, now ? 0 : 400);
  }
  els.tempo.value = String(clampBpm(Number(load(TEMPO_KEY, DEFAULT_BPM)) || DEFAULT_BPM));
  els.tempo.addEventListener('input', () => {
    const v = Number(els.tempo.value);
    if (Number.isFinite(v) && v >= 40 && v <= 250) setTempo(v);
  });
  els.tempo.addEventListener('change', () => setTempo(Number(els.tempo.value) || DEFAULT_BPM, { now: true }));
  const taps = [];
  els.tap.addEventListener('click', () => {
    taps.push(performance.now());
    if (taps.length > 8) taps.shift();
    const tapped = tapTempo(taps);
    if (tapped) setTempo(tapped);
  });

  // --- Drums (#109) ---
  const AUTO = 'auto';
  els.drums.replaceChildren(
    new Option('Drums: off', 'off'),
    new Option('Drums: auto', AUTO),
    ...GROOVES.map((g) => new Option(`Drums: ${g.label}`, g.id)),
  );
  const savedDrums = load(DRUMS_KEY, 'off');
  els.drums.value = [...els.drums.options].some((o) => o.value === savedDrums) ? savedDrums : 'off';
  els.countIn.checked = load(COUNT_IN_KEY, 'off') === 'on';
  let autoGroove = 'eight';
  // Auto follows the recipe's pedal rhythm; true when that changed the groove.
  function followRecipeGroove() {
    const rhythm = getPractice()?.rhythm;
    const next = rhythm ? grooveForRhythm(rhythm) : 'eight';
    const label = GROOVES.find((g) => g.id === next).label;
    els.drums.options[1].textContent = `Drums: auto (${label})`;
    const changed = next !== autoGroove;
    autoGroove = next;
    return changed && els.drums.value === AUTO;
  }
  const grooveId = () => (els.drums.value === AUTO ? autoGroove : els.drums.value);
  const drumCache = new Map();
  function cached(key, make) {
    if (!drumCache.has(key)) {
      if (drumCache.size >= 8) drumCache.delete(drumCache.keys().next().value);
      const samples = make();
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      drumCache.set(key, buffer);
    }
    return drumCache.get(key);
  }
  const drumLoop = () => (els.drums.value === 'off' ? null
    : cached(`${grooveId()}@${ctx.sampleRate}@${bpm()}`, () => renderDrums(grooveId(), ctx.sampleRate, bpm())));
  const countInBuffer = () => (els.countIn.checked
    ? cached(`count@${ctx.sampleRate}@${bpm()}`, () => renderCountIn(ctx.sampleRate, bpm())) : null);
  els.drums.addEventListener('change', () => {
    save(DRUMS_KEY, els.drums.value);
    if (playing) start();
  });
  els.countIn.addEventListener('change', () => save(COUNT_IN_KEY, els.countIn.checked ? 'on' : 'off'));

  function refresh() {
    // Another pedal: a bass loop on the guitar pedal (or back) changes to that pedal's loop.
    const switched = fillSources();
    const retimed = followRecipeTempo();
    const regrooved = followRecipeGroove();
    if (((switched || retimed) && playingLoop()) || (regrooved && playing)) start();
    if (!engine) return;
    const recipe = getRecipe();
    const chain = recipe ? planned(recipe) : [];
    engine.setChain(chain, chainShape(chain));
    engine.setLevel(levelOf(recipe));
    if (playing) say(describe());
  }

  async function loopBuffer(id) {
    const tempo = bpm();
    const key = `${id}@${ctx.sampleRate}@${tempo}`;
    if (!loopCache.has(key)) {
      // Keep a few tempos only: a slow loop is several MB.
      if (loopCache.size >= 6) loopCache.delete(loopCache.keys().next().value);
      const samples = renderLoop(id, ctx.sampleRate, tempo);
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      loopCache.set(key, buffer);
    }
    return loopCache.get(key);
  }

  function stopStream() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  // The audio context starts on the first press (browsers want a click first).
  let starting = null;
  function ensureEngine() {
    starting ??= (async () => {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctx({ latencyHint: 'interactive' });
      worklet = await loadWorklet(ctx);
      engine = createEngine(ctx, { worklet });
      engine.setVolume(Number(els.volume.value) / 100);
      engine.setDry(els.dry.checked);
      applyCab();
    })();
    return starting;
  }

  async function start() {
    await ensureEngine();
    await ctx.resume();
    const which = els.source.value;
    let input;
    if (which === CLIP) {
      if (!clip) { els.file.click(); return; }
      input = clip.buffer;
    } else if (which === LIVE) {
      if (!navigator.mediaDevices?.getUserMedia) { say('This browser can’t use live input.'); return; }
      stopStream(); // a restart (new tempo or drums) asks for the input again
      try {
        // Raw sound: no echo cancelling or level riding, which would change the tone.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      } catch (err) {
        say(err?.name === 'NotAllowedError' ? 'Live input was not allowed. Allow the microphone or audio interface for this page and try again.' : `Live input didn't start: ${err?.message ?? err}`);
        return;
      }
      input = stream;
    } else {
      input = await loopBuffer(which);
    }
    try {
      // Loop and drums start together, after the count-in if there is one.
      // Live input can't wait, so it starts now and the clicks only count you in.
      startedBpm = bpm();
      const drums = drumLoop();
      const countIn = playing ? null : countInBuffer();
      const at = drums || countIn ? engine.playDrums(drums, { countIn, when: ctx.currentTime + 0.05 }) : 0;
      engine.play(input, input instanceof AudioBuffer ? at : 0);
    } catch (err) {
      stopStream();
      say(`Couldn't play: ${err?.message ?? err}`);
      return;
    }
    setPlaying(true);
    refresh();
    if (which === LIVE) say(`${describe()} Use headphones, or the speakers will feed back into the input.`);
  }

  function stop() {
    engine?.stopSource();
    engine?.stopDrums();
    stopStream();
    setPlaying(false);
    say('');
  }

  els.play.addEventListener('click', () => (playing ? stop() : start()));

  els.source.addEventListener('change', () => {
    const which = els.source.value;
    if (which !== CLIP) save(SOURCE_KEY, which);
    if (which === CLIP && !clip) { els.file.click(); return; }
    if (playing) { engine.stopSource(); stopStream(); start(); }
  });

  els.file.addEventListener('change', async () => {
    const file = els.file.files?.[0];
    els.file.value = '';
    if (!file) return;
    say(`Opening ${file.name}…`);
    try {
      await ensureEngine();
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      // Same loudness as the built-in loops (peaks at -6 dB), so drives react alike.
      let peak = 0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
      }
      if (peak > 0) {
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const data = buffer.getChannelData(c);
          for (let i = 0; i < data.length; i++) data[i] *= 0.5 / peak;
        }
      }
      clip = { buffer, name: file.name };
      const option = [...els.source.options].find((o) => o.value === CLIP);
      if (option) option.textContent = `Your file: ${file.name}`;
      els.source.value = CLIP;
      say('');
      if (playing) { engine.stopSource(); stopStream(); }
      start();
    } catch {
      say(`Couldn't read ${file.name} as audio. Try an MP3, WAV or OGG file.`);
    }
  });

  // --- Speaker cabinet: built-in, none, or the user's own IR file ---
  function applyCab() {
    if (!engine) return;
    const v = els.cab.value;
    engine.setCabinet(v === 'none' ? 'none' : v === 'file' && ownIr ? ownIr.buffer : null);
  }
  els.cab.value = load(CAB_KEY, 'auto') === 'none' ? 'none' : 'auto';
  els.cab.addEventListener('change', () => {
    if (els.cab.value === 'file' && !ownIr) { els.ir.click(); return; }
    if (els.cab.value !== 'file') save(CAB_KEY, els.cab.value);
    applyCab();
  });
  els.ir.addEventListener('change', async () => {
    const file = els.ir.files?.[0];
    els.ir.value = '';
    if (!file) {
      if (!ownIr) els.cab.value = load(CAB_KEY, 'auto') === 'none' ? 'none' : 'auto';
      return;
    }
    try {
      await ensureEngine();
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
      // An impulse response is short; anything past a second is not a cabinet.
      const length = Math.min(decoded.length, ctx.sampleRate);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      buffer.copyToChannel(decoded.getChannelData(0).subarray(0, length), 0);
      ownIr = { buffer, name: file.name };
      const option = [...els.cab.options].find((o) => o.value === 'file');
      if (option) option.textContent = `Cab: ${file.name}`;
      els.cab.value = 'file';
      applyCab();
      say(`Amps now play through ${file.name}.`);
    } catch {
      els.cab.value = 'auto';
      applyCab();
      say(`Couldn't read ${file.name} as an impulse response. Try a WAV file.`);
    }
  });

  els.dry.addEventListener('change', () => engine?.setDry(els.dry.checked));

  els.volume.value = load(VOLUME_KEY, '70');
  els.volume.addEventListener('input', () => {
    engine?.setVolume(Number(els.volume.value) / 100);
    save(VOLUME_KEY, els.volume.value);
  });

  fillSources();
  return { refresh, stop };
}
