// The calibration page (calibrate.html): connects the pedal and the sound card,
// runs the plan and shows the results. The measuring itself is in
// calibration-run.js, calibration.js and calibration-dsp.js.

import {
  buildPlan, estimateSeconds, emptyResults, parseResults, isEffectDone, headline, RUN_PARTS,
} from './calibration.js';
import { BANDS_HZ, PROBES, probeSeconds, rmsDb, peakOf } from './calibration-dsp.js';
import { runCalibration, describeStep } from './calibration-run.js';
import { createSimulatedRig } from './calibration-sim.js';
import { audioSupported, canChooseOutput, listAudioDevices, openAudio, createPedalRig } from './calibration-rig.js';
import { connectPedal, readCurrentPatch, downloadAllPatches, sendMessages, midiSupported, formatLogLine } from './midi.js';
import { parseCurrentPatchDump, parsePTCF, patchToRecipe, makeBackup } from './zoom-patch.js';
import { recipeToMessages, checkPatchName } from './zoom-sysex.js';
import { DEFAULT_PEDAL } from './pedals.js';

// The results of the latest run; Listen (js/preview-ui.js) reads them from here too.
const AUTOSAVE_KEY = 'bassfxgen.calibration';
const LISTEN_KEY = 'bassfxgen.listenCalibration'; // 'on' = Listen uses the results
const $ = (id) => document.getElementById(id);
const els = {
  modeHint: $('mode-hint'),
  resumeRow: $('resume-row'),
  resumeText: $('resume-text'),
  resumeSaved: $('resume-saved'),
  discardSaved: $('discard-saved'),
  connect: $('cal-connect'),
  device: $('cal-device'),
  backup: $('cal-backup'),
  restore: $('cal-restore'),
  confirm: $('cal-confirm'),
  midiStatus: $('cal-midi-status'),
  input: $('cal-input'),
  output: $('cal-output'),
  outputRow: $('cal-output-row'),
  devices: $('cal-devices'),
  level: $('cal-level'),
  levelOut: $('cal-level-out'),
  check: $('cal-check'),
  meter: $('cal-meter-bar'),
  audioStatus: $('cal-audio-status'),
  part: $('cal-part'),
  categories: $('cal-categories'),
  points: $('cal-points'),
  load: $('cal-load'),
  estimate: $('cal-estimate'),
  start: $('cal-start'),
  pause: $('cal-pause'),
  stop: $('cal-stop'),
  progress: $('cal-progress'),
  runStatus: $('cal-run-status'),
  chart: $('cal-chart'),
  chartCaption: $('cal-chart-caption'),
  log: $('cal-log'),
  copyLog: $('cal-copy-log'),
  download: $('cal-download'),
  listen: $('cal-listen'),
  table: $('cal-table').querySelector('tbody'),
};

const state = {
  mode: 'sim',
  effects: [],
  effectsById: new Map(),
  midiMap: null,
  connection: null,
  firmware: null,
  original: null, // { recipe, notes } of the patch selected when the pedal was connected
  audio: null,
  rig: null,
  results: null,
  running: false,
  paused: null, // a { promise, resolve } while paused
  stopRequested: false,
  chartSeries: null,
};

const logLines = [];
function log(direction, bytes, note) {
  logLines.push(formatLogLine(direction, bytes, note));
  if (logLines.length > 3000) logLines.splice(0, logLines.length - 3000);
  els.log.textContent = logLines.slice(-300).join('\n');
}
const note = (text) => log('info', null, text);

// --- Mode and layout ------------------------------------------------------------

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  for (const el of document.querySelectorAll('.cal-num[data-real]')) el.textContent = el.dataset[mode];
  els.modeHint.textContent = mode === 'sim'
    ? 'A pretend pedal with made-up effects, to try the whole run without hardware. Its numbers say nothing about the B2 Four.'
    : 'Measures your B2 Four. You need the pedal on USB and a cable into its INPUT jack; step 5 says how long the run takes.';
  state.rig = null;
  // Results of the other mode don't belong here (download them first if you want them).
  if (state.results && state.results.simulated !== (mode === 'sim') && !state.running) {
    state.results = null;
    state.chartSeries = null;
    renderTable();
    els.runStatus.textContent = '';
    els.chartCaption.textContent = '';
    els.chart.getContext('2d').clearRect(0, 0, els.chart.width, els.chart.height);
    els.progress.value = 0;
  }
  els.audioStatus.textContent = '';
  showMeter(-60);
  updateEstimate();
  updateButtons();
}

function updateButtons() {
  const busy = state.running;
  const connected = Boolean(state.connection?.pedal);
  els.connect.disabled = busy || !midiSupported();
  els.backup.disabled = busy || !connected;
  els.restore.disabled = busy || !connected || !state.original;
  els.devices.disabled = busy || !audioSupported();
  els.check.disabled = busy || (state.mode === 'real' && !readyForReal());
  els.start.disabled = busy || selectedEffects().length === 0 || (state.mode === 'real' && !readyForReal());
  els.pause.disabled = !busy;
  els.stop.disabled = !busy;
  els.download.disabled = busy || !state.results || Object.keys(state.results.effects).length === 0;
  els.points.disabled = busy;
  els.part.disabled = busy;
  els.load.disabled = busy;
  els.level.disabled = busy;
  for (const box of els.categories.querySelectorAll('input')) box.disabled = busy;
}

function readyForReal() {
  return Boolean(state.connection?.pedal) && els.confirm.checked && audioSupported();
}

// --- What to measure ------------------------------------------------------------

function buildCategoryBoxes() {
  const counts = new Map();
  for (const e of state.effects) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  for (const category of DEFAULT_PEDAL.categoryOrder) {
    if (!counts.has(category)) continue;
    const label = document.createElement('label');
    label.className = 'option';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = category;
    // PEDAL effects follow an expression pedal, which the run does not move.
    box.checked = category !== 'PEDAL';
    box.addEventListener('change', () => { els.part.value = 'custom'; updateEstimate(); });
    label.append(box, ` ${category} (${counts.get(category)})`);
    els.categories.append(label);
  }
}

// The run choice: one of the four parts (it ticks that part's effect types) or custom.
function fillParts() {
  const effectsOf = (part) => state.effects.filter((e) => part.categories.includes(e.category));
  const options = RUN_PARTS.map((part, i) => {
    const plan = buildPlan(effectsOf(part), { points: Number(els.points.value) });
    const todo = plan.filter((entry) => !state.results || !isEffectDone(state.results, entry));
    const minutes = Math.round(estimateSeconds(plan, probeSeconds, state.effectsById) / 60);
    const status = todo.length === 0 ? 'done' : todo.length < plan.length ? `${plan.length - todo.length} of ${plan.length} done` : `about ${minutes} min`;
    return new Option(`${part.label} (${status})`, String(i));
  });
  const keep = els.part.value;
  els.part.replaceChildren(...options, new Option('Custom: choose effect types below', 'custom'));
  if (keep && [...els.part.options].some((o) => o.value === keep)) els.part.value = keep;
  else {
    // The first part that isn't finished.
    const next = RUN_PARTS.findIndex((part) => buildPlan(effectsOf(part)).some((entry) => !state.results || !isEffectDone(state.results, entry)));
    els.part.value = String(next === -1 ? 0 : next);
  }
}

// After a part is finished or results are loaded: move to the next unfinished part
// (unless effect types were chosen by hand).
function pickNextPart() {
  if (els.part.value === 'custom') return;
  els.part.replaceChildren();
  fillParts();
  applyPart();
}

function applyPart() {
  const part = RUN_PARTS[Number(els.part.value)];
  if (!part) return;
  for (const box of els.categories.querySelectorAll('input')) box.checked = part.categories.includes(box.value);
}

function selectedEffects() {
  const chosen = new Set([...els.categories.querySelectorAll('input:checked')].map((b) => b.value));
  return state.effects.filter((e) => chosen.has(e.category) && (state.mode === 'sim' || !state.midiMap || state.midiMap[e.id]));
}

function currentPlan() {
  return buildPlan(selectedEffects(), { points: Number(els.points.value) });
}

function formatMinutes(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function updateEstimate() {
  if (els.part.options.length) {
    const before = els.part.value;
    fillParts();
    els.part.value = before;
  }
  const plan = currentPlan();
  const todo = plan.filter((entry) => !state.results || !isEffectDone(state.results, entry));
  const steps = todo.reduce((n, e) => n + e.steps.length, 0);
  const done = plan.length - todo.length;
  if (plan.length === 0) {
    els.estimate.textContent = 'Choose at least one effect type.';
  } else if (todo.length === 0) {
    els.estimate.textContent = `All ${plan.length} chosen effects are measured. Choose more types, or download the results.`;
  } else {
    const time = estimateSeconds(todo, probeSeconds, state.effectsById);
    els.estimate.textContent = `${todo.length} effects, ${steps} measurements` +
      (done ? ` (${done} already done)` : '') +
      (state.mode === 'real' ? `, about ${formatMinutes(time)} on the pedal.` : '. The simulation takes a minute or two.');
  }
  updateButtons();
}

// --- Pedal (MIDI) -----------------------------------------------------------------

async function loadMidiMap() {
  if (state.midiMap) return state.midiMap;
  const response = await fetch(DEFAULT_PEDAL.midiPath);
  if (!response.ok) throw new Error(`could not load ${DEFAULT_PEDAL.midiPath}`);
  state.midiMap = (await response.json()).effects;
  return state.midiMap;
}

async function onConnect() {
  els.midiStatus.textContent = 'Connecting…';
  state.connection?.close();
  state.connection = null;
  state.original = null;
  state.rig = null;
  try {
    await loadMidiMap();
    const { connection, identity } = await connectPedal(log);
    if (identity.pedal?.name !== 'B2 FOUR') {
      connection.close();
      throw new Error('The device that answered is not a B2 Four. Calibration works with the B2 Four only for now.');
    }
    state.connection = connection;
    state.firmware = identity.version;
    els.device.textContent = `${identity.pedal.name}, firmware ${identity.version}`;
    // Read the selected patch, so it can be put back at the end.
    const dump = await readCurrentPatch(connection);
    const parsed = dump && parseCurrentPatchDump(dump);
    if (parsed?.checksumOk) {
      state.original = patchToRecipe(parsePTCF(parsed.data), state.effects, state.midiMap, 'b2four');
      els.midiStatus.textContent = `Connected. The selected patch is "${state.original.recipe.patchName}"; ` +
        'the page can put it back after measuring.';
    } else {
      els.midiStatus.textContent = 'Connected, but the selected patch could not be read, so it can\'t be put back automatically. ' +
        'Back up all patches before you start.';
    }
  } catch (err) {
    els.device.textContent = '';
    els.midiStatus.textContent = err.message;
  }
  updateEstimate();
}

function downloadJson(object, fileName) {
  const blob = new Blob([JSON.stringify(object, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function onBackup() {
  const { connection } = state;
  if (!connection?.pedal) return;
  state.running = true;
  updateButtons();
  els.midiStatus.textContent = 'Backing up…';
  try {
    const { info, patches, failed } = await downloadAllPatches(connection, (done, total) => {
      els.midiStatus.textContent = `Backing up… ${done}/${total}`;
    });
    const backup = makeBackup({ pedalName: connection.pedal.name, firmware: state.firmware, patchesPerBank: info.patchesPerBank, patches });
    downloadJson(backup, `b2-four-backup-${backup.createdAt.slice(0, 10)}.json`);
    els.midiStatus.textContent = failed.length === 0
      ? `Saved all ${patches.length} patches to a file.`
      : `Saved ${patches.length} of ${info.patchCount} patches; ${failed.length} could not be read. Copy the log and share it.`;
  } catch (err) {
    els.midiStatus.textContent = `Backup failed: ${err.message}.`;
  }
  state.running = false;
  updateButtons();
}

async function onRestore() {
  const { connection, original } = state;
  if (!connection?.pedal || !original) return;
  state.running = true;
  updateButtons();
  els.midiStatus.textContent = 'Putting the original patch back…';
  try {
    const { recipe } = original;
    const name = recipe.patchName ?? '';
    const nameOk = checkPatchName(name, connection.pedal.nameLength) === null;
    const messages = recipeToMessages(recipe, state.effectsById, state.midiMap, connection.pedal.deviceId, {
      clearSlotsUpTo: connection.pedal.maxEffects,
      ...(nameOk ? { name, nameLength: connection.pedal.nameLength } : {}),
    });
    const result = await sendMessages(connection, messages);
    state.rig = null; // the pedal no longer has the test setup
    els.midiStatus.textContent = result.failed.length
      ? `Some settings were not confirmed: ${result.failed.slice(0, 5).join(', ')}. Check the patch on the pedal.`
      : `"${name}" is back: ${recipe.slots.map((s) => s.name).join(', ') || 'no effects'}. ` +
        (original.notes.length ? `Not exact: ${original.notes.join('; ')}. ` : '') +
        'The patch level is not changed by the page.';
  } catch (err) {
    els.midiStatus.textContent = `Could not put the patch back: ${err.message}. Your backup file has it.`;
  }
  state.running = false;
  updateButtons();
}

// --- Sound devices and the rig ----------------------------------------------------------

async function onDevices() {
  els.audioStatus.textContent = 'Asking for the sound devices…';
  try {
    const { inputs, outputs } = await listAudioDevices();
    fillDeviceSelect(els.input, inputs, /b2|zoom/i, 'Default input');
    if (canChooseOutput()) fillDeviceSelect(els.output, outputs, /headphone|speaker|line|realtek/i, 'System default');
    els.outputRow.hidden = !canChooseOutput();
    els.audioStatus.textContent = canChooseOutput()
      ? 'Choose the pedal as the recording device, and the output that is cabled to the pedal\'s INPUT.'
      : 'Choose the pedal as the recording device. This browser plays through the system\'s default output, so set that to the one cabled to the pedal.';
  } catch (err) {
    els.audioStatus.textContent = `No access to sound devices (${err.name ?? err.message}). Allow the microphone for this page.`;
  }
  state.audio?.close();
  state.audio = null;
  state.rig = null;
}

function fillDeviceSelect(select, devices, prefer, defaultLabel) {
  select.replaceChildren(new Option(defaultLabel, ''));
  for (const d of devices) {
    if (d.deviceId === 'default' || d.deviceId === '') continue;
    select.append(new Option(d.label || `Device ${select.options.length}`, d.deviceId));
  }
  const best = devices.find((d) => prefer.test(d.label) && d.deviceId !== 'default');
  if (best) select.value = best.deviceId;
}

async function ensureRig() {
  if (state.rig) return state.rig;
  if (state.mode === 'sim') {
    const sim = createSimulatedRig({ sampleRate: 48000 });
    // Give the page a moment between measurements, so it stays responsive.
    state.rig = { ...sim, play: async (s) => { await new Promise((r) => setTimeout(r, 0)); return sim.play(s); } };
    return state.rig;
  }
  if (!readyForReal()) throw new Error('Connect the pedal and tick the backup box first.');
  if (!state.audio) {
    state.audio = await openAudio({ inputId: els.input.value || null, outputId: els.output.value || null });
    note(`Audio: ${state.audio.sampleRate} Hz, recording from "${state.audio.inputLabel}"`);
  }
  state.rig = createPedalRig({ connection: state.connection, audio: state.audio, midiMap: state.midiMap });
  return state.rig;
}

const levelDb = () => Number(els.level.value);

async function onCheck() {
  state.running = true;
  updateButtons();
  els.audioStatus.textContent = 'Playing a test sound…';
  try {
    const rig = await ensureRig();
    const first = selectedEffects()[0] ?? state.effects[0];
    await rig.selectEffect(first);
    await rig.setOn(false);
    const floor = await rig.inputLevelDb(0.5);
    const latency = await rig.measureLatency(levelDb());
    const { signal, meta } = PROBES.level.make(rig.sampleRate, levelDb());
    const recording = await rig.play(signal);
    const level = rmsDb(recording, meta.from * rig.sampleRate, meta.to * rig.sampleRate) + 3; // RMS to peak of a sine
    showMeter(level);
    els.audioStatus.textContent = levelAdvice(level, peakOf(recording), floor, latency);
    note(`Check: level ${level.toFixed(1)} dBFS peak, noise ${floor.toFixed(1)} dBFS, latency ${latency.latencyMs.toFixed(1)} ms (confidence ${latency.confidence.toFixed(1)})`);
  } catch (err) {
    els.audioStatus.textContent = `The check failed: ${err.message}`;
  }
  state.running = false;
  updateButtons();
}

function showMeter(levelDbfs) {
  // -60 dBFS to 0 across the bar; the target band is -30 to -12.
  els.meter.style.width = `${Math.max(0, Math.min(100, ((levelDbfs + 60) / 60) * 100))}%`;
}

function levelAdvice(level, peak, floor, latency) {
  const parts = [];
  if (peak > 0.98) parts.push('The recording clips: turn the computer\'s output volume down.');
  else if (level < floor + 20) parts.push('Almost nothing comes back. Check the cable into the pedal\'s INPUT and that the pedal is the recording device.');
  else if (level < -36) parts.push(`Quiet (${level.toFixed(0)} dBFS): turn the computer's output volume up a little.`);
  else if (level > -8) parts.push(`Loud (${level.toFixed(0)} dBFS): turn the computer's output volume down a little.`);
  else parts.push(`Good level: ${level.toFixed(0)} dBFS (aim for −30 to −12).`);
  parts.push(latency.confidence >= 6
    ? `Latency ${latency.latencyMs.toFixed(0)} ms.`
    : 'The latency could not be measured clearly.');
  parts.push(`Noise floor ${floor.toFixed(0)} dBFS.`);
  return parts.join(' ');
}

// --- Running -------------------------------------------------------------------

function newResults(rig) {
  return emptyResults({
    pedal: 'b2four',
    pedalName: state.mode === 'sim' ? 'Simulated pedal' : 'B2 FOUR',
    firmware: state.mode === 'sim' ? null : state.firmware,
    simulated: state.mode === 'sim',
    sampleRate: rig.sampleRate,
    testLevelDb: levelDb(),
    points: Number(els.points.value),
    bandsHz: BANDS_HZ,
  });
}

function autosave() {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(state.results));
  } catch {
    // Too big or storage blocked: the Download button still works.
  }
}

async function onStart() {
  const plan = currentPlan();
  state.running = true;
  state.stopRequested = false;
  state.paused = null;
  updateButtons();
  els.runStatus.textContent = 'Starting…';
  let rig;
  try {
    rig = await ensureRig();
  } catch (err) {
    els.runStatus.textContent = err.message;
    state.running = false;
    updateButtons();
    return;
  }
  if (!state.results || state.results.simulated !== (state.mode === 'sim')) state.results = newResults(rig);
  const results = state.results;
  const total = plan.filter((e) => !isEffectDone(results, e)).reduce((n, e) => n + e.steps.length, 0);
  let done = 0;
  els.progress.max = Math.max(1, total);
  els.progress.value = 0;
  const started = Date.now();
  let outcome;
  try {
    outcome = await runCalibration({
      plan,
      effectsById: state.effectsById,
      rig,
      results,
      levelDb: levelDb(),
      hooks: {
        onReference: () => { els.runStatus.textContent = 'Measuring the reference (effect off)…'; },
        onEffect: (effect, index, count) => {
          autosave();
          renderTable();
          els.runStatus.textContent = `${effect.name} (${index + 1} of ${count})…`;
          state.chartSeries = null;
        },
        onStep: ({ effect, step, stored }) => {
          if (!effect) return;
          done += 1;
          els.progress.value = done;
          const left = ((Date.now() - started) / done) * (total - done);
          els.runStatus.textContent = `${effect.name}: ${describeStep(step)}. ${done} of ${total}` +
            (done > 5 && state.mode === 'real' ? `, about ${formatMinutes(left / 1000)} left.` : '.');
          note(`${effect.name} ${describeStep(step)}: ${summarise(step.probe, stored)}`);
          drawStep(effect, step, stored);
        },
        onWarning: (text) => note(`Warning: ${text}`),
        shouldStop: () => state.stopRequested,
        waitIfPaused: () => state.paused?.promise ?? Promise.resolve(),
      },
    });
  } catch (err) {
    outcome = 'error';
    els.runStatus.textContent = `Stopped: ${err.message}. Your measurements so far are kept; copy the log if this repeats.`;
    note(`Error: ${err.message}`);
  }
  try { await rig.setOn(false); } catch { /* the pedal may be gone */ }
  state.running = false;
  autosave();
  renderTable();
  if (outcome === 'done') {
    const part = RUN_PARTS[Number(els.part.value)];
    els.runStatus.textContent = `${part ? `${part.label.split(':')[0]} done` : 'Done'}: ` +
      `${Object.keys(results.effects).length} effects measured so far. Download the results below` +
      `${part && part !== RUN_PARTS.at(-1) ? ', or start the next part now or another day (the page remembers where you are).' : '.'}`;
    pickNextPart();
  } else if (outcome === 'stopped') {
    els.runStatus.textContent = 'Stopped. Start again to continue where it stopped.';
  }
  if (state.mode === 'real' && state.original) {
    els.midiStatus.textContent = 'Measuring has ended: "Put the original patch back" restores the patch you had selected.';
  }
  updateEstimate();
}

function onPause() {
  if (state.paused) {
    state.paused.resolve();
    state.paused = null;
    els.pause.textContent = 'Pause';
  } else {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    state.paused = { promise, resolve };
    els.pause.textContent = 'Continue';
    els.runStatus.textContent = 'Paused after the current measurement.';
  }
}

function onStop() {
  state.stopRequested = true;
  state.audio?.stopSound();
  if (state.paused) onPause();
  els.runStatus.textContent = 'Stopping…';
}

function summarise(probe, m) {
  const h = headline(probe, m);
  return h.value == null ? 'no clear result' : `${h.label} ${h.value}`;
}

// --- Chart ----------------------------------------------------------------------

function drawStep(effect, step, stored) {
  if (step.kind === 'baseline' && step.probe !== 'response') return;
  const key = `${effect.id}/${step.kind === 'knob' ? step.param : 'defaults'}`;
  if (!state.chartSeries || state.chartSeries.key !== key) state.chartSeries = { key, probe: step.probe, items: [] };
  state.chartSeries.items.push({ value: step.kind === 'knob' ? step.value : 'defaults', metrics: stored });
  const ctx = els.chart.getContext('2d');
  const { width, height } = els.chart;
  ctx.clearRect(0, 0, width, height);
  ctx.font = '12px system-ui, sans-serif';
  const pad = { left: 44, right: 12, top: 12, bottom: 26 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.strokeRect(pad.left, pad.top, plotW, plotH);
  const series = state.chartSeries;
  const knobName = step.kind === 'knob' ? step.param : 'defaults';

  if (series.probe === 'response') {
    // Third-octave bands, log frequency, ±24 dB.
    const x = (i) => pad.left + (i / (BANDS_HZ.length - 1)) * plotW;
    const y = (db) => pad.top + plotH / 2 - (Math.max(-24, Math.min(24, db)) / 24) * (plotH / 2);
    ctx.beginPath();
    ctx.moveTo(pad.left, y(0));
    ctx.lineTo(pad.left + plotW, y(0));
    ctx.stroke();
    for (const [i, hz] of BANDS_HZ.entries()) {
      if (![31.5, 100, 315, 1000, 3150, 10000].includes(hz)) continue;
      ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, x(i) - 10, height - 8);
    }
    ctx.fillText('+24', 8, pad.top + 10);
    ctx.fillText('−24', 8, pad.top + plotH);
    series.items.forEach((item, n) => {
      const bands = item.metrics.bandsDb ?? [];
      ctx.strokeStyle = `hsl(${30 + (n * 300) / Math.max(1, series.items.length)}, 85%, 65%)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let started = false;
      bands.forEach((db, i) => {
        if (db == null) return;
        if (started) ctx.lineTo(x(i), y(db));
        else ctx.moveTo(x(i), y(db));
        started = true;
      });
      ctx.stroke();
    });
    ctx.lineWidth = 1;
    els.chartCaption.textContent = `${effect.name} · ${knobName}: frequency response against the effect switched off, ` +
      `one line per value (${series.items.map((i) => i.value).join(', ')}).`;
    return;
  }

  // Other probes: the headline number for each knob value.
  const points = series.items.map((item) => {
    const h = headline(series.probe, item.metrics);
    return { name: String(item.value), metric: h.label, value: h.value };
  });
  const values = points.map((p) => p.value).filter((v) => typeof v === 'number');
  const lo = Math.min(0, ...values);
  const hi = Math.max(1, ...values);
  const x = (i) => pad.left + ((i + 0.5) / Math.max(1, points.length)) * plotW;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  ctx.fillText(String(Math.round(hi * 10) / 10), 6, pad.top + 10);
  ctx.fillText(String(Math.round(lo * 10) / 10), 6, pad.top + plotH);
  ctx.strokeStyle = '#f58ac4';
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((p, i) => {
    if (typeof p.value !== 'number') return;
    if (i === 0) ctx.moveTo(x(i), y(p.value));
    else ctx.lineTo(x(i), y(p.value));
  });
  ctx.stroke();
  ctx.lineWidth = 1;
  points.forEach((p, i) => {
    ctx.fillStyle = '#f58ac4';
    if (typeof p.value === 'number') ctx.fillRect(x(i) - 3, y(p.value) - 3, 6, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(p.name.slice(0, 10), x(i) - 14, height - 8);
  });
  els.chartCaption.textContent = `${effect.name} · ${knobName}: ${points.at(-1).metric.toLowerCase()}` +
    `${step.kind === 'knob' ? ' for each value' : ''}.`;
}

// --- Results table and files ------------------------------------------------------

function renderTable() {
  const rows = Object.entries(state.results?.effects ?? {}).map(([, entry]) => {
    const tr = document.createElement('tr');
    const count = Object.keys(entry.baseline).length +
      Object.values(entry.knobs).reduce((n, k) => n + k.points.length, 0);
    const cells = [entry.name, entry.category, String(count), entry.warnings.length ? entry.warnings.join(' ') : '–'];
    for (const text of cells) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  });
  els.table.replaceChildren(...rows);
  updateButtons();
}

function onDownload() {
  if (!state.results) return;
  const day = new Date().toISOString().slice(0, 10);
  downloadJson(state.results, `b2-four-calibration-${state.results.simulated ? 'simulated-' : ''}${day}.json`);
}

async function onLoad() {
  const file = els.load.files?.[0];
  if (!file) return;
  try {
    const results = parseResults(await file.text());
    if (results.pedal !== 'b2four') throw new Error('The file is for another pedal.');
    state.results = results;
    setModeRadio(results.simulated ? 'sim' : 'real');
    autosave();
    els.runStatus.textContent = `Loaded ${Object.keys(results.effects).length} measured effects. Start continues with the rest.`;
    pickNextPart();
    renderTable();
    updateEstimate();
  } catch (err) {
    els.runStatus.textContent = err.message;
  }
  els.load.value = '';
}

function setModeRadio(mode) {
  const radio = document.querySelector(`input[name="cal-mode"][value="${mode}"]`);
  if (radio && !radio.checked) radio.checked = true;
  if (state.mode !== mode) setMode(mode);
}

function offerAutosave() {
  let saved = null;
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    saved = text ? parseResults(text) : null;
  } catch {
    saved = null;
  }
  const count = saved ? Object.keys(saved.effects).length : 0;
  if (!saved || count === 0) return;
  els.resumeText.textContent = `An earlier ${saved.simulated ? 'simulated ' : ''}run measured ${count} effects ` +
    `(last change ${saved.updatedAt.slice(0, 16).replace('T', ' ')} UTC).`;
  els.resumeRow.hidden = false;
  els.resumeSaved.onclick = () => {
    state.results = saved;
    setModeRadio(saved.simulated ? 'sim' : 'real');
    els.resumeRow.hidden = true;
    pickNextPart();
    renderTable();
    updateEstimate();
  };
  els.discardSaved.onclick = () => {
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* blocked */ }
    els.resumeRow.hidden = true;
  };
}

function onListenToggle() {
  try {
    localStorage.setItem(LISTEN_KEY, els.listen.checked ? 'on' : 'off');
  } catch {
    els.runStatus.textContent = 'This browser blocks storage, so Listen can\'t use the results.';
  }
  if (els.listen.checked) autosave();
}

async function copyLog() {
  try {
    await navigator.clipboard.writeText(logLines.join('\n'));
    els.runStatus.textContent = 'Log copied to the clipboard.';
  } catch {
    els.runStatus.textContent = 'Copy failed. Select the log text and copy it by hand.';
  }
}

// --- Start-up -------------------------------------------------------------------

async function init() {
  const response = await fetch(DEFAULT_PEDAL.effectsPath);
  state.effects = (await response.json()).effects;
  state.effectsById = new Map(state.effects.map((e) => [e.id, e]));
  buildCategoryBoxes();
  fillParts();
  applyPart();
  els.part.addEventListener('change', () => { applyPart(); updateEstimate(); });
  for (const radio of document.querySelectorAll('input[name="cal-mode"]')) {
    radio.addEventListener('change', () => setMode(radio.value));
  }
  els.connect.addEventListener('click', onConnect);
  els.backup.addEventListener('click', onBackup);
  els.restore.addEventListener('click', onRestore);
  els.confirm.addEventListener('change', () => { state.rig = null; updateButtons(); });
  els.devices.addEventListener('click', onDevices);
  els.input.addEventListener('change', () => { state.audio?.close(); state.audio = null; state.rig = null; });
  els.output.addEventListener('change', () => { state.audio?.close(); state.audio = null; state.rig = null; });
  els.level.addEventListener('input', () => { els.levelOut.textContent = `${els.level.value.replace('-', '−')} dBFS`; });
  els.check.addEventListener('click', onCheck);
  els.points.addEventListener('change', updateEstimate);
  els.load.addEventListener('change', onLoad);
  els.start.addEventListener('click', onStart);
  els.pause.addEventListener('click', onPause);
  els.stop.addEventListener('click', onStop);
  els.download.addEventListener('click', onDownload);
  try { els.listen.checked = localStorage.getItem(LISTEN_KEY) === 'on'; } catch { els.listen.disabled = true; }
  els.listen.addEventListener('change', onListenToggle);
  els.copyLog.addEventListener('click', copyLog);
  if (!midiSupported()) els.midiStatus.textContent = 'This browser has no Web MIDI, so only the simulation can run here.';
  setMode(document.querySelector('input[name="cal-mode"]:checked')?.value ?? 'sim');
  offerAutosave();
}

init().catch((err) => {
  els.runStatus.textContent = `The page could not start: ${err.message}`;
});
