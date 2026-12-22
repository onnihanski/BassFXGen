// "Listen" bar on the recipe card (#94): hear the recipe without the pedal.
// Plays a built-in loop, the user's own audio file or live input (an audio
// interface) through a rough Web Audio copy of the chain. Knob turns,
// footswitches and chain edits change the sound while it plays.

import { planChain, chainShape, notSimulated } from './preview-plan.js';
import { loopsFor, renderLoop, DEFAULT_BPM } from './preview-loops.js';
import { loadBassBanks } from './bass-samples.js';
import { clampBpm, tapTempo } from './practice-tempo.js';
import { GROOVES, grooveForRhythm, renderDrums, renderCountIn } from './drum-synth.js';
import { rms, matchGains, recipeLabel, soundKey, blindOrder } from './ab-compare.js';
import { joinChunks, encodeWav, takeFileName, formatDuration, MAX_TAKE_SECONDS, alignAndMix, roundTrip, chooseOffset } from './take-recorder.js';
import { findLag, syncSignal } from './calibration-dsp.js';
import { createEngine, loadWorklet } from './preview-audio.js';
import { calibrateChain } from './preview-calibrated.js';
import { applyTrims } from './preview-trim.js';
import { createLevelMatcher } from './preview-level.js';
import { parseResults } from './calibration.js';

const SOURCE_KEY = 'bassfxgen.listenSource';
const VOLUME_KEY = 'bassfxgen.listenVolume';
const TEMPO_KEY = 'bassfxgen.listenTempo'; // last tempo, for recipes without a practice tempo
const DRUMS_KEY = 'bassfxgen.listenDrums'; // 'off', 'auto' or a groove id (#109)
const COUNT_IN_KEY = 'bassfxgen.listenCountIn';
const RECORD_KEY = 'bassfxgen.listenRecord'; // 'output' or 'input' (#115)
const OFFSET_KEY = 'bassfxgen.takeOffsetMs'; // latency offset typed or measured here (#117)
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
// openRecipe(recipe) puts a recipe back on the card (A/B compare, #113).
// onPlayChange(playing) runs when Listen starts or stops.
// Returns { refresh, stop, play, playing, compareWith(recipe) }.
export function initPreview({ getRecipe, getEffectsById, getPedal, getPractice = () => null, openRecipe = () => {}, onPlayChange = () => {} }) {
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
    setA: $('listen-set-a'),
    ab: $('listen-ab'),
    blind: $('listen-blind'),
    pick: $('listen-pick'),
    openA: $('listen-open-a'),
    abNote: $('listen-ab-note'),
    record: $('listen-record'),
    recordWhat: $('listen-record-what'),
    inputDevice: $('listen-input-device'),
    takes: $('listen-takes'),
    offset: $('listen-offset'),
    measure: $('listen-measure'),
    offsetNote: $('listen-offset-note'),
  };
  if (!els.play) return { refresh() {}, stop() {}, play() {}, playing: () => false, compareWith() {} };
  if (!(window.AudioContext || window.webkitAudioContext)) {
    els.play.disabled = true;
    els.play.title = 'This browser has no Web Audio';
    return { refresh() {}, stop() {}, play() {}, playing: () => false, compareWith() {} };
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
  const isGuitar = () => getPedal().instrument === 'guitar';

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
    // Measured on one pedal, so they only stand in for that pedal's guesses.
    return getPedal().calibration && calibration?.pedal === getPedal().id ? calibration : null;
  }
  window.addEventListener('storage', (event) => {
    if (event.key !== CALIBRATION_KEY && event.key !== CALIBRATION_ON_KEY) return;
    calibration = undefined;
    refresh();
  });
  // The recipe's chain as audio blocks, with measured numbers where there are some,
  // each effect level-matched at the pedal's defaults once that is measured (#168).
  const levels = createLevelMatcher({ getPedal, getEffectsById });
  function planned(recipe) {
    const effectsById = getEffectsById();
    const opts = { guitar: isGuitar() };
    const chain = calibrateChain(planChain(recipe.slots, effectsById, opts), recipe.slots, effectsById, calibrationResults(), opts);
    return applyTrims(chain, levels.trims());
  }
  // Measures effects not yet level-matched, then plays the chain again with their trims.
  function matchLevels(recipe) {
    if (!recipe) return;
    levels.measure(recipe.slots).then((added) => { if (added) refresh(); });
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
    onPlayChange(on);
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
    renderAb();
    if (!engine) return;
    const recipe = heardRecipe();
    const chain = recipe ? planned(recipe) : [];
    engine.setChain(chain, chainShape(chain));
    engine.setLevel(levelOf(recipe) * abGain());
    matchLevels(recipe);
    measureLater();
    if (playing) say(describe());
  }

  async function loopBuffer(id) {
    const tempo = bpm();
    const key = `${id}@${ctx.sampleRate}@${tempo}`;
    const banks = await loadBassBanks(); // recorded bass notes (#172), fetched on the first play
    if (!loopCache.has(key)) {
      // Keep a few tempos only: a slow loop is several MB.
      if (loopCache.size >= 6) loopCache.delete(loopCache.keys().next().value);
      const samples = renderLoop(id, ctx.sampleRate, tempo, banks);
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
    if (recording) stopRecording();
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

  // --- A/B compare (#113): A is a kept copy, B is the recipe on the card ---
  let recipeA = null;
  let side = 'B';
  let blindNames = null;    // { 1: 'A' | 'B', 2: ... } while blind
  let picked = null;        // the side picked in blind mode, until A is set again
  let loudness = { key: '', a: 1, b: 1 };
  const heardRecipe = () => (side === 'A' && recipeA ? recipeA : getRecipe());
  const abGain = () => (recipeA ? (side === 'A' ? loudness.a : loudness.b) : 1);
  const nameOf = (s) => {
    if (blindNames && !picked) return blindNames[1] === s ? '1' : '2';
    return s;
  };

  function renderAb() {
    const recipe = getRecipe();
    // A recipe kept for the other pedal can't be heard on this one.
    if (recipeA && recipeA.pedal !== getPedal().id) clearA();
    els.setA.disabled = !recipe?.slots.length;
    els.ab.disabled = !recipeA;
    els.ab.setAttribute('aria-pressed', String(side === 'A'));
    els.ab.textContent = recipeA ? `Hearing ${nameOf(side)}` : 'A/B';
    els.ab.title = recipeA ? 'Switch between A and B' : 'Set A first, then roll or edit to get B';
    els.blind.disabled = !recipeA;
    els.pick.hidden = !(recipeA && blindNames && !picked);
    els.openA.hidden = !recipeA || side !== 'A';
    let note = '';
    if (recipeA && picked) {
      note = `You picked ${picked}: ${picked === 'A' ? recipeLabel(recipeA) : 'the recipe on the card'}.`;
    } else if (recipeA && !blindNames) {
      note = `A: ${recipeLabel(recipeA)}. B: the recipe on the card.`;
    } else if (recipeA) {
      note = 'Blind: listen to 1 and 2, then pick one.';
    }
    if (recipeA && loudness.key && Math.abs(loudness.a - loudness.b) > 0.01 && !(blindNames && !picked)) {
      // A gets turned down when it was the louder one.
      const diff = -20 * Math.log10(loudness.a / loudness.b);
      note += ` Levels matched: A was ${Math.abs(diff).toFixed(1)} dB ${diff > 0 ? 'louder' : 'quieter'}.`;
    }
    els.abNote.textContent = note;
  }

  function clearA() {
    recipeA = null;
    side = 'B';
    blindNames = null;
    picked = null;
    els.blind.checked = false;
    loudness = { key: '', a: 1, b: 1 };
  }

  // Loudness of both sides, rendered offline on the same loop. Runs again
  // (shortly after the last change) when either recipe's sound changes.
  let measureTimer = null;
  let measuring = null;
  function measureLater() {
    if (!recipeA || !ctx) return;
    const key = soundKey(recipeA) + soundKey(getRecipe()) + els.cab.value;
    if (key === loudness.key) return;
    clearTimeout(measureTimer);
    measureTimer = setTimeout(() => measure(key), 500);
  }
  async function loudnessOf(recipe) {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const sr = 24000;
    const loopId = loopsFor(instrument).some((l) => l.id === els.source.value) ? els.source.value : loopsFor(instrument)[0].id;
    const samples = renderLoop(loopId, sr, bpm(), await loadBassBanks());
    const seconds = Math.min(samples.length / sr, 6);
    const off = new OfflineCtx(2, Math.round(seconds * sr), sr);
    const offEngine = createEngine(off, { worklet: await loadWorklet(off) });
    const v = els.cab.value;
    offEngine.setCabinet(v === 'none' ? 'none' : v === 'file' && ownIr ? ownIr.buffer : null);
    await new Promise((r) => setTimeout(r, 0));
    const chain = planned(recipe);
    offEngine.setChain(chain, chainShape(chain));
    await offEngine.ready();
    await new Promise((r) => setTimeout(r, 10));
    offEngine.setLevel(levelOf(recipe));
    const buffer = off.createBuffer(1, samples.length, sr);
    buffer.copyToChannel(samples, 0);
    offEngine.play(buffer);
    const out = await off.startRendering();
    // Skip the first 0.3 s, while gains settle.
    const skip = Math.round(0.3 * sr);
    return rms([...Array(out.numberOfChannels)].map((_, c) => out.getChannelData(c).subarray(skip)));
  }
  async function measure(key) {
    if (measuring) { await measuring; if (key === loudness.key) return; }
    const a = recipeA;
    const b = getRecipe();
    if (!a || !b) return;
    measuring = (async () => {
      try {
        const [ra, rb] = [await loudnessOf(a), await loudnessOf(b)];
        if (a !== recipeA) return;
        loudness = { key, ...matchGains(ra, rb) };
      } catch {
        loudness = { key, a: 1, b: 1 }; // no offline audio: play as is
      }
    })();
    await measuring;
    measuring = null;
    refresh();
  }

  // Keeps a copy of a recipe as A and goes on hearing B, the recipe on the card.
  async function keepA(recipe) {
    recipeA = structuredClone(recipe);
    side = 'B';
    picked = null;
    loudness = { key: '', a: 1, b: 1 };
    if (els.blind.checked) blindNames = blindOrder(Math.random());
    await ensureEngine();
    refresh();
  }
  els.setA.addEventListener('click', async () => {
    const recipe = getRecipe();
    if (!recipe?.slots.length) return;
    await keepA(recipe);
    say('A is kept. Now roll or edit a recipe (B), and press Hearing B / Hearing A to switch.');
  });
  // In blind mode the button flips 1 <-> 2, which are A and B in a hidden order.
  els.ab.addEventListener('click', () => {
    if (!recipeA) return;
    side = side === 'A' ? 'B' : 'A';
    refresh();
    if (!playing) start();
  });
  els.blind.addEventListener('change', () => {
    blindNames = els.blind.checked ? blindOrder(Math.random()) : null;
    picked = null;
    refresh();
  });
  els.pick.addEventListener('click', () => {
    picked = side;
    refresh();
  });
  els.openA.addEventListener('click', () => {
    if (!recipeA) return;
    const a = recipeA;
    clearA();
    openRecipe(structuredClone(a));
  });

  els.volume.value = load(VOLUME_KEY, '70');
  els.volume.addEventListener('input', () => {
    engine?.setVolume(Number(els.volume.value) / 100);
    save(VOLUME_KEY, els.volume.value);
  });

  // --- Takes (#115) ---
  // 'output': record what Listen plays. 'input': record your own input (for
  // example the B2's USB audio) with the drums, hearing the pedal directly.
  let recording = null;     // { node, chunks, what, started, stream, timer }
  let recorderReady = null;
  const takes = [];
  els.recordWhat.value = load(RECORD_KEY, 'output') === 'input' ? 'input' : 'output';
  const showDevices = () => {
    const input = els.recordWhat.value !== 'input';
    els.inputDevice.hidden = input;
    els.offset.closest('label').hidden = input;
    els.measure.hidden = input;
    els.offsetNote.hidden = input;
    showOffset();
  };
  showDevices();
  els.recordWhat.addEventListener('change', () => { save(RECORD_KEY, els.recordWhat.value); showDevices(); });

  async function fillDevices() {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      const keep = els.inputDevice.value;
      els.inputDevice.replaceChildren(...devices.map((d, i) => new Option(d.label || `Input ${i + 1}`, d.deviceId)));
      if ([...els.inputDevice.options].some((o) => o.value === keep)) els.inputDevice.value = keep;
      else {
        // The B2 shows up as an audio input when it's connected by USB.
        const zoom = devices.find((d) => /zoom|b2 ?four|g2 ?four/i.test(d.label));
        if (zoom) els.inputDevice.value = zoom.deviceId;
      }
    } catch { /* no device list: the default input is used */ }
  }
  els.inputDevice.addEventListener('focus', fillDevices);

  function recorderNode() {
    recorderReady ??= ctx.audioWorklet.addModule(new URL('./take-recorder-worklet.js', import.meta.url))
      .then(() => true, () => false);
    return recorderReady.then((ok) => (ok ? new AudioWorkletNode(ctx, 'take-recorder', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
    }) : null));
  }

  async function startRecording() {
    await ensureEngine();
    await ctx.resume();
    const node = await recorderNode();
    if (!node) { say('This browser can’t record here (no AudioWorklet).'); return; }
    // The recorder must run, but nothing should be heard from it.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ctx.destination);
    const what = els.recordWhat.value;
    const take = { node, mute, chunks: [], what, stream: null, source: null, label: recipeLabel(heardRecipe()), bpm: bpm() };
    node.port.onmessage = (event) => {
      if (event.data.chunk) take.chunks.push(event.data.chunk);
      if (event.data.done) finishTake(take);
    };
    if (what === 'input') {
      try {
        take.stream = await navigator.mediaDevices.getUserMedia({ audio: {
          deviceId: els.inputDevice.value ? { exact: els.inputDevice.value } : undefined,
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        } });
      } catch (err) {
        say(err?.name === 'NotAllowedError' ? 'The input was not allowed. Allow the microphone or audio interface for this page and try again.' : `The input didn't start: ${err?.message ?? err}`);
        node.disconnect();
        return;
      }
      fillDevices();
      if (playing) stop();
      // Input on channel 0 and drums on channel 1, side by side, so the input
      // can be moved by the latency offset afterwards (#117).
      take.source = ctx.createMediaStreamSource(take.stream);
      take.merger = ctx.createChannelMerger(2);
      take.inputMono = monoGain();
      take.drumsMono = monoGain();
      take.source.connect(take.inputMono).connect(take.merger, 0, 0);
      take.drumsMono.connect(take.merger, 0, 1);
      take.merger.connect(node);
      engine.tap(take.drumsMono, 'drums');
      take.offset = currentOffset(take.stream);
      // Drums (auto if they're off) and the count-in, without the loop.
      const drums = drumLoop() ?? cached(`${autoGroove}@${ctx.sampleRate}@${bpm()}`, () => renderDrums(autoGroove, ctx.sampleRate, bpm()));
      engine.playDrums(drums, { countIn: countInBuffer(), when: ctx.currentTime + 0.05 });
      say('Recording your input with the drums. Listen through the pedal’s headphones or amp; the browser only plays the drums.');
    } else {
      if (!playing) await start();
      if (!playing) { node.disconnect(); return; }
      engine.tap(node, 'output');
      say('Recording what Listen plays.');
    }
    node.port.postMessage('start');
    take.started = ctx.currentTime;
    take.timer = setTimeout(() => { if (recording === take) stopRecording(); }, MAX_TAKE_SECONDS * 1000);
    recording = take;
    els.record.textContent = '■ Stop recording';
    els.record.setAttribute('aria-pressed', 'true');
  }

  function stopRecording() {
    const take = recording;
    if (!take) return;
    recording = null;
    clearTimeout(take.timer);
    take.node.port.postMessage('stop');
    if (take.what === 'input') {
      engine.stopDrums();
      take.stream?.getTracks().forEach((t) => t.stop());
      take.source?.disconnect();
    }
    els.record.textContent = '● Record';
    els.record.setAttribute('aria-pressed', 'false');
  }

  function monoGain() {
    const g = ctx.createGain();
    g.channelCount = 1;
    g.channelCountMode = 'explicit';
    return g;
  }

  function finishTake(take) {
    engine.untap(take.node);
    if (take.drumsMono) engine.untap(take.drumsMono);
    for (const n of [take.node, take.mute, take.merger, take.inputMono, take.drumsMono]) n?.disconnect();
    let channels = joinChunks(take.chunks, 2);
    if (take.what === 'input') {
      // drumBus runs at 0.55 into the mix; keep that balance in the take.
      channels = alignAndMix(channels[0], channels[1], (take.offset.ms / 1000) * ctx.sampleRate, { drumGain: 0.55 });
    }
    if (!channels[0].length) { say('Nothing was recorded.'); return; }
    const blob = new Blob([encodeWav(channels, ctx.sampleRate)], { type: 'audio/wav' });
    takes.unshift({
      url: URL.createObjectURL(blob),
      name: takeFileName(new Date(), { label: take.label, bpm: take.bpm }),
      seconds: channels[0].length / ctx.sampleRate,
      what: take.what,
    });
    renderTakes();
    say(`Take saved below (${formatDuration(channels[0].length / ctx.sampleRate)}). It's kept until you leave the page: download it to keep it.`);
  }

  function renderTakes() {
    els.takes.replaceChildren(...takes.map((take, i) => {
      const li = document.createElement('li');
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = take.url;
      const name = document.createElement('span');
      name.className = 'take-name';
      name.textContent = `${take.what === 'input' ? 'Input + drums' : 'Listen'} · ${formatDuration(take.seconds)}`;
      name.title = take.name;
      const link = document.createElement('a');
      link.href = take.url;
      link.download = take.name;
      link.textContent = 'Download WAV';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(take.url);
        takes.splice(i, 1);
        renderTakes();
      });
      li.append(name, audio, link, remove);
      return li;
    }));
    els.takes.hidden = takes.length === 0;
  }

  // --- Latency offset for input takes (#117) ---
  function calibrationLatencyMs() {
    try {
      const ms = JSON.parse(load(CALIBRATION_KEY, 'null'))?.setup?.latencyMs;
      return Number.isFinite(ms) ? ms : null;
    } catch {
      return null;
    }
  }
  // The browser's own guess: output latency plus the input track's latency.
  function estimateMs(stream) {
    if (!ctx) return null;
    const out = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const inLatency = stream?.getAudioTracks()[0]?.getSettings?.().latency || 0;
    const ms = (out + inLatency) * 1000;
    return ms > 0 ? ms : null;
  }
  function currentOffset(stream = null) {
    const typed = els.offset.value === '' ? null : Number(els.offset.value);
    return chooseOffset({ manualMs: typed, calibrationMs: calibrationLatencyMs(), estimateMs: estimateMs(stream) });
  }
  function showOffset() {
    const { ms, from } = currentOffset();
    els.offset.placeholder = from === 'none' ? 'auto' : String(Math.round(ms));
    els.offsetNote.textContent = from === 'set here' ? ''
      : from === 'none' ? 'No offset yet: measure it, or type one in ms.'
        : `Auto: ${ms.toFixed(1)} ms from the ${from}.`;
  }
  els.offset.value = load(OFFSET_KEY, '');
  els.offset.addEventListener('input', () => { save(OFFSET_KEY, els.offset.value); showOffset(); });
  showOffset();

  // Loopback: a noise burst out of the computer, into the pedal's INPUT by a
  // cable, back through the selected input. Same idea as the calibration page.
  els.measure.addEventListener('click', async () => {
    if (recording) return;
    await ensureEngine();
    await ctx.resume();
    const node = await recorderNode();
    if (!node) { say('This browser can’t measure here (no AudioWorklet).'); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: els.inputDevice.value ? { exact: els.inputDevice.value } : undefined,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } });
    } catch (err) {
      say(`The input didn't start: ${err?.message ?? err}`);
      return;
    }
    fillDevices();
    if (playing) stop();
    els.measure.disabled = true;
    say('Measuring: a short noise burst plays now…');
    const sync = syncSignal(ctx.sampleRate, -12);
    const buffer = ctx.createBuffer(1, sync.length, ctx.sampleRate);
    buffer.copyToChannel(sync, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const input = ctx.createMediaStreamSource(stream);
    const merger = ctx.createChannelMerger(2);
    const inMono = monoGain();
    const refMono = monoGain();
    const mute = ctx.createGain();
    mute.gain.value = 0;
    input.connect(inMono).connect(merger, 0, 0);
    src.connect(refMono).connect(merger, 0, 1);
    src.connect(ctx.destination);
    merger.connect(node).connect(mute).connect(ctx.destination);
    const chunks = [];
    const done = new Promise((resolve) => {
      node.port.onmessage = (event) => {
        if (event.data.chunk) chunks.push(event.data.chunk);
        if (event.data.done) resolve();
      };
    });
    node.port.postMessage('start');
    src.start(ctx.currentTime + 0.1);
    await new Promise((r) => setTimeout(r, (sync.length / ctx.sampleRate + 0.9) * 1000));
    node.port.postMessage('stop');
    await done;
    stream.getTracks().forEach((t) => t.stop());
    for (const n of [src, input, merger, inMono, refMono, node, mute]) n.disconnect();
    els.measure.disabled = false;
    const [inCh, refCh] = joinChunks(chunks, 2);
    const rt = roundTrip(inCh, refCh, sync, ctx.sampleRate, findLag);
    if (rt.confidence < 6 || rt.match < 0.3 || rt.samples < 0) {
      say('Couldn’t find the burst in the input. Connect the computer’s output to the pedal’s INPUT with a cable, turn the volume up a little and try again.');
      return;
    }
    els.offset.value = String(Math.round(rt.ms));
    save(OFFSET_KEY, els.offset.value);
    showOffset();
    say(`Round trip: ${rt.ms.toFixed(1)} ms. Input takes are moved earlier by that much.`);
  });

  els.record.addEventListener('click', () => (recording ? stopRecording() : startRecording()));

  fillSources();
  return {
    refresh,
    stop,
    play: () => (playing ? undefined : start()),
    playing: () => playing,
    // Another recipe as A against the one on the card. Call it from a click (sound needs one).
    async compareWith(recipe) {
      await keepA(recipe);
      if (!playing) await start();
    },
    // Which side is heard, and switching it (A/B from the tone page).
    side: () => (recipeA ? side : null),
    switchSide: () => els.ab.click(),
  };
}
