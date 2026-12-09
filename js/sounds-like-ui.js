// "Sounds like" section of the page (js/sounds-like.js has the logic, the presets
// are in data/sounds-like.json). Pick a classic pedal or amp, see how close the
// preset gets, open it on the recipe card or copy a share link to it.

import { groupPresets, presetToRecipe, MATCH_LABELS, MATCH_HINTS } from './sounds-like.js';
import { encodeRecipe } from './share-link.js';

// options: getPedal(), getEffectsById(), getPresets() -> presets of the current pedal,
// groups: group order (data/sounds-like.json), openRecipe(recipe, preset) puts it on
// the recipe card, copy(text) -> Promise<boolean> copies to the clipboard.
export function initSoundsLike({ getPedal, getEffectsById, getPresets, groups, openRecipe, copy }) {
  const $ = (id) => document.getElementById(id);
  const els = {
    section: $('sounds-like'),
    select: $('sl-select'),
    name: $('sl-name'),
    inspired: $('sl-inspired'),
    match: $('sl-match'),
    chain: $('sl-chain'),
    note: $('sl-note'),
    open: $('sl-open'),
    share: $('sl-share'),
    status: $('sl-status'),
  };

  const current = () => getPresets().find((p) => p.id === els.select.value) ?? null;

  function fill() {
    const presets = getPresets();
    els.section.hidden = !presets.length;
    if (!presets.length) return;
    const keep = els.select.value;
    els.select.replaceChildren(...groupPresets(presets, groups).map(({ group, presets: list }) => {
      const optgroup = document.createElement('optgroup');
      optgroup.label = group;
      optgroup.append(...list.map((p) => new Option(`${p.name} (${shortName(p.inspiredBy)})`, p.id)));
      return optgroup;
    }));
    // The same preset id on the other pedal stays picked.
    if (presets.some((p) => p.id === keep)) els.select.value = keep;
    show();
  }

  function show() {
    const preset = current();
    if (!preset) return;
    const byId = getEffectsById();
    // The menu cuts long names on phones, so the card names the preset in full.
    els.name.textContent = preset.name;
    els.select.title = els.select.selectedOptions[0]?.textContent ?? '';
    els.inspired.textContent = `Inspired by ${preset.inspiredBy}`;
    els.match.textContent = MATCH_LABELS[preset.match];
    els.match.dataset.match = preset.match;
    els.match.title = MATCH_HINTS[preset.match];
    els.chain.replaceChildren(...preset.slots.map((slot) => {
      const li = document.createElement('li');
      const effect = byId.get(slot.effect);
      li.textContent = effect?.name ?? slot.effect;
      li.title = effect?.category ?? '';
      return li;
    }));
    els.note.textContent = preset.note;
    els.status.textContent = '';
  }

  function recipe() {
    return presetToRecipe(current(), getEffectsById(), getPedal());
  }

  els.select.addEventListener('change', show);
  els.open.addEventListener('click', () => {
    const preset = current();
    if (!preset) return;
    openRecipe(recipe(), preset);
    els.status.textContent = '';
  });
  els.share.addEventListener('click', async () => {
    if (!current()) return;
    const url = `${location.origin}${location.pathname}${location.search}#${encodeRecipe(recipe(), getEffectsById(), getPedal())}`;
    els.status.textContent = await copy(url)
      ? 'Link copied. It opens this preset as a recipe.'
      : 'Copy failed. The browser did not allow clipboard access.';
  });

  fill();
  return { pedalChanged: fill };
}

// "Ibanez TS808 Tube Screamer" stays; a long "the ... (Zoom: ...)" is cut at the bracket
// so the dropdown stays narrow.
function shortName(inspiredBy) {
  return inspiredBy.replace(/^the /, '').replace(/\s*\(.*\)$/, '');
}
