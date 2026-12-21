// "Setlists" section in the Saved tab (#126): gig setlists in song order,
// with a song title and a note per song. The logic is in setlist.js.

import {
  makeSetlist, itemFromFavourite, itemFromRecipe, songTitle, renameSetlist, addItems, removeItem,
  moveItem, updateItem, addSetlist, replaceSetlist, removeSetlist, loadSetlists, saveSetlists,
  itemsForLink, setPatchNumbers, patchRange, SONG_LENGTH, SETLIST_NOTE_LENGTH, MAX_ITEMS,
} from './setlist.js';
import { patchLabel } from './cue-sheet.js';
import { favouriteToRecipe } from './favourites.js';
import { recordDeletion } from './deletions.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, label, onClick, className = '') {
  const b = el('button', className, text);
  b.type = 'button';
  if (label) {
    b.setAttribute('aria-label', label);
    b.dataset.verb = label.split(':')[0];
  }
  b.addEventListener('click', onClick);
  return b;
}

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function countSongs(n) {
  return `${n} ${n === 1 ? 'song' : 'songs'}`;
}

// options: getPedal(), getEffectsById(), getFavourites(),
// openRecipe(recipe, name, title), share(favourites, name, statusEl) -> Promise,
// copyCueSheet(setlist, statusEl), saveCueImage(setlist) -> Promise<status line>,
// getPedalUi() -> pedal-ui.js API (setlistPlan, loadSetlist) or null
export function initSetlists(options) {
  const els = {
    form: document.getElementById('gig-new'),
    name: document.getElementById('gig-name'),
    list: document.getElementById('gig-list'),
    empty: document.getElementById('gig-empty'),
    status: document.getElementById('gig-status'),
  };
  let setlists = [];
  let openId = null;         // the setlist whose editor is open
  let confirmDeleteId = null;
  let confirmLoad = null;     // { id, numbers } while "Load into pedal" waits for a yes
  let loading = false;

  function commit(list, message) {
    setlists = list;
    const store = storage();
    const ok = store !== null && saveSetlists(store, setlists, options.getPedal());
    els.status.textContent = ok
      ? message
      : 'Could not save in the browser (localStorage is not available). The change is lost when the page is closed.';
  }

  function change(setlist, message = '', { redraw = true } = {}) {
    commit(replaceSetlist(setlists, setlist), message);
    if (redraw) render();
  }

  function current(id) {
    return setlists.find((s) => s.id === id);
  }

  function renderItem(setlist, it, index) {
    const li = el('li', 'gig-item');
    const head = el('div', 'gig-item-head');
    const number = el('span', 'gig-num', String(index + 1));
    const song = el('input');
    song.type = 'text';
    song.maxLength = SONG_LENGTH;
    song.value = it.song;
    song.placeholder = it.name;
    song.setAttribute('aria-label', `Song ${index + 1} title`);
    song.addEventListener('change', () => {
      const next = updateItem(current(setlist.id), it.id, { song: song.value });
      change(next, 'Song title saved.', { redraw: false });
      // Not redrawn (that would move the keyboard focus): just fix the button labels.
      const title = songTitle(next.items.find((x) => x.id === it.id));
      for (const b of li.querySelectorAll('.fav-actions button')) {
        b.setAttribute('aria-label', `${b.dataset.verb}: ${title}`);
      }
    });
    head.append(number, song);

    const where = patchLabel(it) ? `${patchLabel(it)} on the pedal · ` : '';
    const meta = el('p', 'fav-meta', `${where}Patch: ${it.name} · ${it.recipe.slots.map((s) => s.name).join(' → ')}`);

    const note = el('textarea', 'gig-note');
    note.rows = 2;
    note.maxLength = SETLIST_NOTE_LENGTH;
    note.value = it.note;
    note.placeholder = 'Note for this song, e.g. octave only in the chorus';
    note.setAttribute('aria-label', `Note for song ${index + 1}`);
    note.addEventListener('change', () => {
      change(updateItem(current(setlist.id), it.id, { note: note.value }), 'Note saved.', { redraw: false });
    });

    const title = songTitle(it);
    const actions = el('div', 'fav-actions');
    actions.append(
      button('Open', `Open: ${title}`, () => options.openRecipe(favouriteToRecipe(it), it.name, songTitle(current(setlist.id).items.find((x) => x.id === it.id) ?? it))),
      button('Up', `Move up: ${title}`, () => move(setlist, index, index - 1)),
      button('Down', `Move down: ${title}`, () => move(setlist, index, index + 1)),
      button('Remove', `Remove from setlist: ${title}`, () => {
        change(removeItem(current(setlist.id), it.id), `"${title}" removed from the setlist.`);
      }),
    );
    actions.children[1].disabled = index === 0;
    actions.children[2].disabled = index === setlist.items.length - 1;
    li.append(head, meta, note, actions);
    return li;
  }

  function move(setlist, from, to) {
    change(moveItem(current(setlist.id), from, to), `Moved to place ${to + 1}.`);
    // Keep the keyboard on the moved song's buttons.
    const row = els.list.querySelectorAll('.gig[open] .gig-item')[to];
    row?.querySelector(to < from ? 'button:nth-child(2)' : 'button:nth-child(3)')?.focus();
  }

  function renderAddRow(setlist) {
    const row = el('div', 'gig-add');
    const favourites = options.getFavourites();
    const select = el('select');
    select.setAttribute('aria-label', 'Favourite to add');
    for (const fav of favourites) select.append(new Option(fav.name, fav.id));
    const add = button('Add song', '', () => {
      const fav = favourites.find((f) => f.id === select.value);
      if (!fav) return;
      if (setlist.items.length >= MAX_ITEMS) {
        els.status.textContent = `A setlist holds at most ${MAX_ITEMS} songs.`;
        return;
      }
      change(addItems(current(setlist.id), [itemFromFavourite(fav)]), `"${fav.name}" added.`);
    });
    if (!favourites.length) {
      select.append(new Option('No favourites yet'));
      select.disabled = true;
      add.disabled = true;
    }
    const label = el('label', '', 'From favourites ');
    label.append(select);
    row.append(label, add);
    return row;
  }

  function renderSetlist(setlist) {
    const box = el('details', 'gig');
    box.open = setlist.id === openId;
    box.addEventListener('toggle', () => {
      if (box.open) openId = setlist.id;
      else if (openId === setlist.id) openId = null;
    });
    const summary = el('summary');
    summary.append(el('span', 'fav-name', setlist.name), el('span', 'fav-meta', ` ${countSongs(setlist.items.length)}`));
    box.append(summary);

    const nameRow = el('label', 'gig-rename', 'Setlist name ');
    const name = el('input');
    name.type = 'text';
    name.maxLength = 60;
    name.value = setlist.name;
    name.addEventListener('change', () => {
      change(renameSetlist(current(setlist.id), name.value), 'Setlist name saved.');
    });
    nameRow.append(name);

    const items = el('ol', 'gig-items');
    items.append(...setlist.items.map((it, i) => renderItem(setlist, it, i)));
    if (!setlist.items.length) box.append(el('p', 'fav-empty', 'No songs yet: add favourites below.'));

    const actions = el('div', 'fav-actions gig-actions');
    const share = button('Copy share link', '', async () => {
      if (!setlist.items.length) return;
      await options.share(itemsForLink(current(setlist.id)), setlist.name, els.status);
    });
    share.disabled = !setlist.items.length;
    const confirming = setlist.id === confirmDeleteId;
    const del = button(confirming ? 'Confirm delete' : 'Delete setlist', '', () => {
      if (confirming) {
        confirmDeleteId = null;
        if (openId === setlist.id) openId = null;
        commit(removeSetlist(setlists, setlist.id), `Setlist "${setlist.name}" deleted.`);
        if (storage()) recordDeletion(storage(), options.getPedal().id, 'setlist', setlist.id);
        render();
      } else {
        confirmDeleteId = setlist.id;
        render();
        els.list.querySelector('.gig .danger')?.focus();
      }
    }, confirming ? 'danger' : '');
    const copy = button('Copy cue sheet', '', () => options.copyCueSheet(current(setlist.id), els.status));
    const image = button('Save cue sheet image', '', async () => {
      els.status.textContent = 'Making the cue sheet image…';
      try {
        els.status.textContent = await options.saveCueImage(current(setlist.id));
      } catch (error) {
        els.status.textContent = `Could not make the image: ${error.message}.`;
      }
    });
    copy.disabled = image.disabled = !setlist.items.length;
    actions.append(copy, image, share, del);

    box.append(nameRow, items, renderAddRow(setlist), actions);
    if (options.getPedal().midiPath) box.append(renderLoad(setlist));
    return box;
  }

  // "Load into pedal" (#128): asks once, showing the patches it will use.
  function renderLoad(setlist) {
    const row = el('div', 'gig-load');
    const waiting = confirmLoad?.id === setlist.id;
    if (waiting) {
      row.append(el('p', 'gig-load-ask',
        `Write ${countSongs(setlist.items.length)} to ${patchRange(confirmLoad.numbers)}, in song order? ` +
        'They are empty now; nothing else on the pedal is changed.'));
      const yes = button(`Write to ${patchRange(confirmLoad.numbers)}`, '', () => load(setlist), 'danger');
      const no = button('Cancel', '', () => {
        confirmLoad = null;
        render();
      });
      yes.disabled = loading;
      row.append(yes, no);
      return row;
    }
    const start = button('Load into pedal', '', () => {
      const pedalUi = options.getPedalUi();
      const plan = pedalUi ? pedalUi.setlistPlan(setlist.items.length) : { error: 'The pedal section is not ready.' };
      if (plan.error) {
        els.status.textContent = plan.error;
        return;
      }
      confirmLoad = { id: setlist.id, numbers: plan.numbers };
      render();
      els.list.querySelector('.gig-load .danger')?.focus();
    });
    start.disabled = loading || !setlist.items.length;
    const loaded = setlist.items.filter((it) => patchLabel(it)).map((it) => it.patch);
    row.append(start, el('span', 'fav-meta', loaded.length
      ? ` Last loaded to ${patchRange(loaded)}. Loading again uses new empty patches.`
      : ' Writes the songs into empty patches in a row, after a backup in Pedal (MIDI).'));
    return row;
  }

  async function load(setlist) {
    const pedalUi = options.getPedalUi();
    if (!pedalUi || loading) return;
    loading = true;
    confirmLoad = null;
    render();
    const result = await pedalUi.loadSetlist(current(setlist.id), (text) => { els.status.textContent = text; });
    loading = false;
    const written = result.numbers.filter(Boolean);
    if (written.length) change(setPatchNumbers(current(setlist.id), result.numbers), '');
    else render();
    els.status.textContent = result.error
      ? `${written.length ? `Wrote ${countSongs(written.length)} to ${patchRange(written)}, then stopped: ` : 'Nothing was written: '}${result.error}. Copy the MIDI log in Pedal (MIDI) and share it.`
      : `Loaded ${countSongs(written.length)} into ${patchRange(written)}, and read each one back unchanged. Step through them with the pedal's footswitches.`;
  }

  function render() {
    els.list.replaceChildren(...setlists.map(renderSetlist));
    els.empty.hidden = setlists.length > 0;
  }

  function create(event) {
    event.preventDefault();
    const items = options.getFavourites().slice(0, MAX_ITEMS).map((fav) => itemFromFavourite(fav));
    const setlist = makeSetlist(els.name.value, items);
    openId = setlist.id;
    confirmDeleteId = null;
    els.name.value = '';
    commit(addSetlist(setlists, setlist), items.length
      ? `Setlist "${setlist.name}" made with ${countSongs(items.length)}. Put them in order and add titles and notes.`
      : `Setlist "${setlist.name}" made. Add songs from your favourites.`);
    render();
  }

  function pedalChanged() {
    const store = storage();
    const result = store
      ? loadSetlists(store, options.getEffectsById(), options.getPedal())
      : { setlists: [], skipped: 0, ok: false };
    setlists = result.setlists;
    openId = null;
    confirmDeleteId = null;
    render();
    els.status.textContent = !result.ok
      ? 'Could not read saved setlists from the browser.'
      : result.skipped ? `Left out ${result.skipped} songs whose data is no longer valid.` : '';
  }

  // A setlist opened from a share link: { name, patches: [{ name, recipe }] }.
  function saveShared(shared) {
    const items = shared.patches.map((p) => {
      const it = itemFromRecipe(p.recipe, p.name);
      return it;
    });
    const setlist = makeSetlist(shared.name || 'Shared setlist', items);
    openId = setlist.id;
    commit(addSetlist(setlists, setlist), `Saved as setlist "${setlist.name}" (${countSongs(items.length)}).`);
    render();
    return setlist;
  }

  // A recipe from elsewhere (the tone page) at the end of a setlist, or in a new
  // one when id is empty. Returns the line to show.
  function addRecipe(id, recipe, name) {
    const item = itemFromRecipe(recipe, name);
    const setlist = current(id);
    if (!setlist) {
      const made = makeSetlist('', [item]);
      commit(addSetlist(setlists, made), `Setlist "${made.name}" made with "${item.name}".`);
    } else if (setlist.items.length >= MAX_ITEMS) {
      return `"${setlist.name}" is full: a setlist holds at most ${MAX_ITEMS} songs.`;
    } else {
      commit(replaceSetlist(setlists, addItems(setlist, [item])), `"${item.name}" added to "${setlist.name}".`);
    }
    render();
    return els.status.textContent;
  }

  // Several recipes, [{ recipe, name }], as a new setlist. Returns the line to show.
  function addSet(name, entries) {
    const items = entries.slice(0, MAX_ITEMS).map((e) => itemFromRecipe(e.recipe, e.name));
    const setlist = makeSetlist(name, items);
    openId = setlist.id;
    commit(addSetlist(setlists, setlist), `Setlist "${setlist.name}" made with ${countSongs(items.length)}${entries.length > items.length ? ` (the most a setlist holds, of ${entries.length})` : ''}.`);
    render();
    return els.status.textContent;
  }

  els.form.addEventListener('submit', create);
  return {
    pedalChanged, favouritesChanged: render, saveShared, addRecipe, addSet,
    names: () => setlists.map(({ id, name }) => ({ id, name })),
  };
}
