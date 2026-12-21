// "Tone library" section of the page: researched tones from data/tone-library.json
// (js/tone-library.js has the logic, TONE_RULES.md the rules they follow).

import { groupTones, toneToRecipe } from './tone-library.js';
import { encodeRecipe } from './share-link.js';

// options: getPedal(), getEffectsById(), library: the data file or null,
// openRecipe(recipe, tone) puts it on the recipe card, copy(text) -> Promise<boolean>.
export function initToneLibrary({ getPedal, getEffectsById, library, openRecipe, copy }) {
  const $ = (id) => document.getElementById(id);
  const select = $('tl-select');
  const tones = library?.tones ?? [];
  const current = () => tones.find((t) => t.id === select.value) ?? null;

  select.replaceChildren(...groupTones(tones).map(({ group, tones: list }) => {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group;
    optgroup.append(...list.map((t) => new Option(t.name, t.id)));
    return optgroup;
  }));

  function show() {
    const tone = current();
    if (!tone) return;
    const byId = getEffectsById();
    const effectName = (slot) => byId.get(slot.effect)?.name ?? slot.effect;
    $('tl-name').textContent = tone.name;
    $('tl-goal').textContent = tone.goal;
    $('tl-status').textContent = tone.status;
    $('tl-status-text').textContent = tone.status === 'TESTED' ? 'Played on a real pedal.' : 'Built from research, not yet played on a pedal.';
    $('tl-chain').replaceChildren(...tone.slots.map((s) => el('li', effectName(s))));
    const tweak = (t) => `${t.text} (${effectName(tone.slots[t.slot - 1])}: ${t.knob} ${t.value})`;
    $('tl-details').replaceChildren(
      el('h3', 'How to play it'), list('ul', tone.play.map((t) => el('li', t))),
      el('h3', 'On your bass'), el('p', tone.myBass),
      el('h3', 'If it needs a change'), list('ul', [el('li', `Too muddy: ${tweak(tone.tooMuddy)}`), el('li', `Too thin: ${tweak(tone.tooThin)}`)]),
      el('h3', 'Why each effect'), list('ol', tone.slots.map((s) => el('li', `${effectName(s)}: ${s.why}`))),
      el('h3', 'Risk of PROCESS OVERFLOW'), el('p', `${tone.overflow.risk} (a guess). ${tone.overflow.note}`),
      el('h3', 'Listen to'), list('ul', tone.references.map((r) => el('li', `${r.song}, ${r.artist} (${r.year}): ${r.player}`))),
      el('h3', 'What the research says'), list('ul', tone.claims.map(claimItem)),
      el('h3', 'Sources'), list('ol', tone.sources.map(sourceItem)),
    );
    $('tl-message').textContent = '';
  }

  // Only the B2 Four has researched tones; the section hides on other pedals.
  function pedalChanged() {
    $('tone-library').hidden = getPedal().id !== library?.pedal || !tones.length;
    if (!$('tone-library').hidden) show();
  }

  const recipe = () => toneToRecipe(current(), getEffectsById(), getPedal());
  select.addEventListener('change', show);
  $('tl-open').addEventListener('click', () => { if (current()) openRecipe(recipe(), current()); });
  $('tl-share').addEventListener('click', async () => {
    if (!current()) return;
    const url = `${location.origin}${location.pathname}${location.search}#${encodeRecipe(recipe(), getEffectsById(), getPedal())}`;
    $('tl-message').textContent = await copy(url)
      ? 'Link copied. It opens this tone as a recipe.'
      : 'Copy failed. The browser did not allow clipboard access.';
  });

  pedalChanged();
  return { pedalChanged };
}

function el(tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function list(tag, items) {
  const node = el(tag);
  node.append(...items);
  return node;
}

function claimItem(claim) {
  const li = el('li');
  const label = el('span', claim.label);
  label.className = 'tl-claim';
  li.append(label, ` ${claim.text}${claim.sources.length ? ` [${claim.sources.join(', ')}]` : ''}`);
  return li;
}

// Source numbers are 1, 2, 3 … in order, so the list numbers match the claims.
function sourceItem(source) {
  const li = el('li');
  const a = el('a', source.title);
  a.href = source.url;
  a.target = '_blank';
  a.rel = 'noopener';
  li.append(a);
  return li;
}
