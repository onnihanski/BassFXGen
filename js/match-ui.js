// "Match from audio" section of the page. The user picks an audio file and a
// part of it; the browser decodes it with Web Audio and js/audio-analysis.js
// measures it. Nothing is uploaded: the file never leaves this computer.

import { prepare, analyseAudio, profileFromFeatures, MAX_SECONDS } from './audio-analysis.js';
import { recipeFromProfile } from './tone-profile.js';
import { randomSeed } from './random.js';
import { refineMatch, closeness, MAX_ROUNDS } from './match-refine.js';

const DEFAULT_SECONDS = 30;

// options: getPedal(), getEffects(), getInstalledAddons() -> ids,
// showRecipe(recipe, message) puts a recipe on the card.
export function initMatch({ getPedal, getEffects, getInstalledAddons, showRecipe }) {
  const $ = (id) => document.getElementById(id);
  const els = {
    instrument: $('match-instrument'),
    file: $('match-file'),
    player: $('match-player'),
    range: $('match-range'),
    start: $('match-start'),
    end: $('match-end'),
    startHere: $('match-start-here'),
    endHere: $('match-end-here'),
    run: $('match-run'),
    again: $('match-again'),
    refine: $('match-refine'),
    refined: $('match-refined'),
    status: $('match-status'),
    findings: $('match-findings'),
  };
  let audio = null;     // { channels, sampleRate, duration, name }
  let objectUrl = null;
  let match = null;     // { profile, name, range, seed } of the last measured part
  let measurer = null;  // { pedalId, measure } from js/match-render.js, made on first use
  let busy = false;

  const instrument = () => (getPedal().id === 'g2four' ? 'guitar' : 'bass');
  const say = (text) => { els.status.textContent = text; };

  function updateButtons() {
    els.run.disabled = !audio || busy;
    els.again.hidden = !match;
    els.again.disabled = busy;
    els.refine.hidden = !match;
    els.refine.disabled = busy;
  }

  function clearFindings() {
    match = null;
    els.findings.replaceChildren();
    els.refined.hidden = true;
    updateButtons();
  }

  async function loadFile() {
    const file = els.file.files[0];
    clearFindings();
    audio = null;
    updateButtons();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    els.player.hidden = true;
    els.range.hidden = true;
    if (!file) {
      say('');
      return;
    }
    say(`Reading "${file.name}"…`);
    try {
      const data = await file.arrayBuffer();
      // An offline context decodes without needing a click to start audio.
      const context = new OfflineAudioContext(1, 1, 44100);
      const buffer = await context.decodeAudioData(data);
      const channels = [];
      for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c));
      audio = { channels, sampleRate: buffer.sampleRate, duration: buffer.duration, name: file.name };
    } catch {
      say(`This browser can't read "${file.name}". Try an MP3, WAV, OGG or M4A file.`);
      return;
    }
    objectUrl = URL.createObjectURL(file);
    els.player.src = objectUrl;
    els.player.hidden = false;
    els.range.hidden = false;
    els.start.max = els.end.max = String(Math.floor(audio.duration));
    els.start.value = '0';
    els.end.value = String(Math.round(Math.min(audio.duration, DEFAULT_SECONDS) * 10) / 10);
    say(`${formatTime(audio.duration)} long. Pick the part to match (at most ${MAX_SECONDS} s), then press "Match this part".`);
    updateButtons();
  }

  // The part to measure, or an error message.
  function part() {
    const start = Number(els.start.value);
    const end = Number(els.end.value);
    if (els.start.value === '' || els.end.value === '' || !Number.isFinite(start) || !Number.isFinite(end)) {
      return { error: 'Start and end must be numbers of seconds.' };
    }
    if (start < 0 || end > audio.duration + 0.05) return { error: `The part must be within the file (0–${audio.duration.toFixed(1)} s).` };
    if (end - start < 1) return { error: 'Pick a part at least 1 second long.' };
    if (end - start > MAX_SECONDS) return { error: `Pick a part of at most ${MAX_SECONDS} seconds.` };
    return { start, end };
  }

  async function run() {
    if (!audio || busy) return;
    const range = part();
    if (range.error) {
      say(range.error);
      return;
    }
    busy = true;
    updateButtons();
    say('Listening…');
    // Let the page show the message before the (synchronous) measuring starts.
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      const input = prepare(audio.channels, audio.sampleRate, range.start, range.end);
      const features = analyseAudio(input, { instrument: instrument() });
      const { profile, findings, warnings } = profileFromFeatures(features);
      renderFindings(features, findings, warnings);
      if (!findings.length) {
        match = null;
        say(warnings[0] ?? 'Nothing to match in this part.');
        return;
      }
      match = { profile, name: audio.name, range };
      makeRecipe();
    } finally {
      busy = false;
      updateButtons();
    }
  }

  // The recipe for a profile with this match's seed (the seed picks the pedals).
  function buildRecipe(profile) {
    return recipeFromProfile(getEffects(), profile, match.seed, {
      pedal: getPedal(), installedAddons: getInstalledAddons(),
    });
  }

  function makeRecipe() {
    if (!match) return;
    const pedal = getPedal();
    match.seed = randomSeed();
    els.refined.hidden = true;
    const { slots } = buildRecipe(match.profile);
    const recipe = { pedal: pedal.id, seed: null, slots, matched: match.name };
    say(`Matched ${formatTime(match.range.start)}–${formatTime(match.range.end)}. "Another version" picks other pedals for the same sound; "Refine match" checks this one against the clip.`);
    showRecipe(recipe, `Recipe matched from "${match.name}". It's a rough starting point: adjust by ear.`);
  }

  // Plays the recipe through the Listen preview (offline), compares it with the
  // clip, and moves the knobs closer: up to MAX_ROUNDS rounds, the closest wins.
  async function refine() {
    if (!match || busy) return;
    busy = true;
    updateButtons();
    els.refined.hidden = true;
    say('Refining: playing the recipe through the Listen preview…');
    try {
      const pedal = getPedal();
      if (measurer?.pedalId !== pedal.id) {
        const { createMeasurer } = await import('./match-render.js');
        const effectsById = new Map(getEffects().map((e) => [e.id, e]));
        measurer = { pedalId: pedal.id, measure: createMeasurer({ effectsById, guitar: pedal.id === 'g2four' }) };
      }
      const { best, rounds } = await refineMatch(match.profile, {
        build: buildRecipe,
        measure: measurer.measure,
        onRound: (round, i) => say(`Refining: round ${i + 1} of ${MAX_ROUNDS}, ${closeness(round.distance)} % close…`),
      });
      const first = closeness(rounds[0].distance);
      const last = closeness(best.distance);
      // A gain under one percentage point isn't worth changing the recipe for.
      const improved = best !== rounds[0] && last > first;
      const chosen = improved ? best : rounds[0];
      const recipe = { pedal: pedal.id, seed: null, slots: chosen.recipe.slots, matched: match.name };
      const caveat = 'The preview is a rough sketch of the pedal, so trust your ears on the real thing.';
      els.refined.textContent = improved
        ? `In the Listen preview this recipe is ${last} % close to the clip, up from ${first} % (${rounds.length} rounds). ${caveat}`
        : `In the Listen preview the first recipe was already about the closest (${first} % close to the clip). ${caveat}`;
      els.refined.hidden = false;
      say(improved ? 'Refined. The pedals are the same; knobs moved.' : 'No closer recipe found; the recipe is unchanged.');
      showRecipe(recipe, improved
        ? `Recipe matched from "${match.name}" and refined in the Listen preview (${last} % close).`
        : `Recipe matched from "${match.name}".`);
    } catch (error) {
      say(`Refining didn't work in this browser: ${error.message}`);
    } finally {
      busy = false;
      updateButtons();
    }
  }

  function renderFindings(features, findings, warnings) {
    const items = findings.map((f) => {
      const li = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = f.label;
      const text = document.createElement('span');
      text.textContent = f.text;
      const sure = document.createElement('span');
      sure.className = `confidence ${f.confidence}`;
      sure.textContent = `${f.confidence} confidence`;
      li.append(label, text, sure);
      return li;
    });
    for (const w of warnings) {
      const li = document.createElement('li');
      li.className = 'warning';
      li.textContent = w;
      items.push(li);
    }
    els.findings.replaceChildren(...items);
  }

  els.file.addEventListener('change', loadFile);
  els.run.addEventListener('click', run);
  els.again.addEventListener('click', makeRecipe);
  els.refine.addEventListener('click', refine);
  els.startHere.addEventListener('click', () => {
    els.start.value = String(Math.round(els.player.currentTime * 10) / 10);
    if (Number(els.end.value) <= Number(els.start.value)) {
      els.end.value = String(Math.round(Math.min(audio.duration, els.player.currentTime + DEFAULT_SECONDS) * 10) / 10);
    }
  });
  els.endHere.addEventListener('click', () => {
    els.end.value = String(Math.round(els.player.currentTime * 10) / 10);
  });

  function pedalChanged() {
    els.instrument.textContent = instrument();
    // The measurement depends on the instrument, so measure again for the new pedal.
    if (match) {
      clearFindings();
      say('Pedal changed: press "Match this part" to measure for this pedal.');
    }
  }
  pedalChanged();
  updateButtons();
  return { pedalChanged };
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
