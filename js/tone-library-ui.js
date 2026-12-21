// The Tones section: researched tones from data/tone-library.json. A list to
// search and filter, and one tone's page in its place: settings, tweaks, tips,
// sources, comparing, and the pedal report. The logic is in tone-browse.js and
// tone-reports.js; js/tone-library.js and TONE_RULES.md have the tones' own rules.

import { KINDS } from './tone-library.js';
import {
  VERSIONS, filterTones, playerMenu, effectMenu, playersOf, toneVersion, versionRecipe, versionOf, compareTones, withToneParam,
} from './tone-browse.js';
import {
  VERDICTS, ISSUES, REPORT_NOTES_LENGTH, loadReports, saveReports, reportFor, isCurrent, toneRev, cleanReport,
  playedSlots, changedSettings, reportText, allReportsText,
} from './tone-reports.js';
import { formatValue } from './generator.js';
import { encodeRecipe } from './share-link.js';

const NEW_SETLIST = 'new';

// options: getPedal(), getEffectsById(), library (the data file or null), storage() -> localStorage or null,
// getRecipe() -> the recipe on the card, openRecipe(recipe, tone, { view }) puts one there,
// copy(text) -> Promise<boolean>, getPreview() -> preview-ui.js API, getSetlists() -> setlist-ui.js API,
// saveFavourite(recipe, name) -> status line, keepStorage() asks the browser to keep what is saved,
// switchPedal() changes to the library's pedal.
// Returns { pedalChanged(), playChanged(), open(id, { onCard }) }.
export function initToneLibrary(options) {
  const $ = (id) => document.getElementById(id);
  const {
    getPedal, getEffectsById, library, storage, getRecipe, openRecipe, copy, getPreview, getSetlists,
  } = options;
  const tones = library?.tones ?? [];
  let reports = {};
  let openTone = null;       // the tone whose page is showing
  let version = 'base';      // which version of it
  let shown = tones;         // the list as filtered; the page's Previous and Next follow it
  let listScroll = 0;
  let page = {};             // elements of the open page that change while it is open

  const nameOf = (id) => getEffectsById().get(id)?.name ?? id;
  const played = (tone) => tone.status === 'TESTED' || isCurrent(reportFor(reports, tone.id), tone);
  const onCard = () => (openTone && getRecipe()?.tone === openTone.id ? getRecipe() : null);
  const recipe = () => versionRecipe(openTone, version, getEffectsById(), getPedal());
  const say = (text) => { page.status.textContent = text; };

  // --- The list ---

  function filter() {
    return {
      text: $('tl-search').value,
      kind: document.querySelector('input[name="tl-kind"]:checked').value,
      player: $('tl-player').value,
      effect: $('tl-effect').value,
      played: $('tl-played').value,
    };
  }

  function renderList() {
    const f = filter();
    shown = filterTones(tones, f, getEffectsById(), played);
    const filtered = Object.values(f).some(Boolean);
    $('tl-count').textContent = shown.length === tones.length ? countOf(tones.length, 'tone')
      : shown.length ? `${shown.length} of ${countOf(tones.length, 'tone')}` : 'No tones match.';
    $('tl-clear').hidden = !filtered;
    $('tl-list').replaceChildren(...shown.map(row));
    $('tl-make-set').textContent = shown.length === 1 ? 'Make a setlist of this tone' : `Make a setlist of these ${shown.length} tones`;
    $('tl-make-set').disabled = !shown.length;
    $('tl-set-status').textContent = '';
    const count = tones.length ? Object.values(reports).filter((r) => r.verdict).length : 0;
    $('tl-reports').hidden = !count;
    $('tl-reports-count').textContent = `${countOf(count, 'pedal report')} saved in this browser. Paste them to Claude to improve the tones.`;
  }

  function row(tone) {
    const button = el('button', 'tl-row');
    button.type = 'button';
    button.dataset.tone = tone.id;
    button.append(
      el('span', 'tl-row-name', tone.name), statusChip(tone),
      el('span', 'tl-row-goal', tone.goal),
      el('span', 'tl-row-meta', playersOf(tone).join(', ')),
    );
    button.addEventListener('click', () => {
      listScroll = scroller().scrollTop;
      show(tone);
    });
    const li = el('li');
    li.append(button);
    return li;
  }

  // What is known from a real pedal: the player's own report first, else the library's status.
  function statusChip(tone) {
    const report = reportFor(reports, tone.id);
    if (report && isCurrent(report, tone)) return chip(VERDICTS[report.verdict], report.verdict);
    if (report) return chip('Changed since you played it', 'changed');
    return tone.status === 'TESTED' ? chip('Tested on a pedal', 'good') : chip('Untested', 'untested');
  }

  function fillMenus() {
    $('tl-player').replaceChildren(new Option('Any', ''), ...playerMenu(tones).map((p) => new Option(p.player, p.player)));
    $('tl-effect').replaceChildren(new Option('Any', ''), ...effectMenu(tones, getEffectsById()).map((e) => new Option(`${e.name} (${e.count})`, e.id)));
    for (const [value, label] of Object.entries(KINDS)) {
      const n = tones.filter((t) => t.kind === value).length;
      const input = document.querySelector(`input[name="tl-kind"][value="${value}"]`);
      input.disabled = !n;
      input.parentElement.title = n ? `${n} ${label.toLowerCase()}` : 'None yet';
    }
  }

  // --- One tone's page ---

  // The side panel scrolls on wide screens, the page itself on phones.
  function scroller() {
    const side = $('panel-tones').parentElement;
    return getComputedStyle(side).overflowY === 'auto' ? side : document.scrollingElement;
  }

  function show(tone) {
    openTone = tone;
    const card = onCard();
    version = (card && versionOf(tone, card)) ?? 'base';
    render();
    $('tl-browse').hidden = true;
    $('tl-tone').hidden = false;
    const box = scroller();
    if (box === document.scrollingElement) $('tl-tone').scrollIntoView({ block: 'start' });
    else box.scrollTop = 0;
    page.title.focus({ preventScroll: true });
  }

  function back() {
    const id = openTone?.id;
    openTone = null;
    renderList();
    $('tl-tone').hidden = true;
    $('tl-browse').hidden = false;
    scroller().scrollTop = listScroll;
    $('tl-list').querySelector(`[data-tone="${id}"]`)?.focus({ preventScroll: true });
  }

  function render() {
    const tone = openTone;
    page = {};
    page.title = el('h2', 'tl-name', tone.name);
    page.title.id = 'tl-name';
    page.title.tabIndex = -1;
    page.chip = el('p', 'tl-chip');
    page.status = el('p', 'status');
    page.status.setAttribute('role', 'status');
    page.settings = el('ol', 'tl-settings');
    page.tweak = el('p', 'note');
    page.report = el('section', 'tl-report');

    $('tl-tone').replaceChildren(
      navRow(tone), page.title, page.chip, el('p', 'tl-goal', tone.goal),
      actions(), page.status,
      section('Settings', versionSwitch(tone), page.tweak, page.settings, el('p', 'note', tone.note)),
      section('How to play it', list('ul', tone.play.map((t) => el('li', '', t)))),
      section('On your bass', el('p', '', tone.myBass)),
      page.report,
      fold('Compare with another tone', compareBox(tone)),
      fold('Songs to listen to', list('ul', tone.references.map((r) => el('li', '', `${r.song}, ${r.artist} (${r.year}): ${r.player}`)))),
      fold(`What the research says (${tone.claims.length})`, legend(), list('ul', tone.claims.map((c) => claimItem(c, tone)), 'tl-claims')),
      fold(`Sources (${tone.sources.length})`, list('ol', tone.sources.map(sourceItem))),
      fold(`PROCESS OVERFLOW risk: ${tone.overflow.risk}`, el('p', '', `${tone.overflow.note} The risk level is a guess: Zoom doesn't publish the limits.`)),
    );
    renderVersion();
    renderReport();
    playChanged();
  }

  function navRow(tone) {
    const nav = el('div', 'tl-nav');
    const at = shown.indexOf(tone);
    const step = (by, text, label) => {
      const to = shown[at + by];
      const b = button(text, () => show(to), 'tl-step');
      b.disabled = at === -1 || !to;
      b.setAttribute('aria-label', to ? `${label}: ${to.name}` : label);
      return b;
    };
    nav.append(button('‹ All tones', back), step(-1, '‹', 'Previous tone'), step(1, '›', 'Next tone'));
    return nav;
  }

  function actions() {
    const box = el('div', 'tl-actions');
    page.listen = button('▶ Listen', listen, 'primary');
    page.listen.title = 'Hear a rough sketch of this tone in the browser';
    const open = button('Open', () => openRecipe(recipe(), openTone));
    open.title = 'Put it on the recipe card, to edit it or send it to the pedal';
    const setlist = el('select');
    setlist.setAttribute('aria-label', 'Add to a setlist');
    const fill = () => setlist.replaceChildren(
      new Option('Add to setlist…', ''),
      ...(getSetlists()?.names() ?? []).map((s) => new Option(s.name, s.id)),
      new Option('New setlist', NEW_SETLIST),
    );
    fill();
    setlist.addEventListener('focus', fill);
    setlist.addEventListener('change', () => {
      if (!setlist.value) return;
      say(getSetlists().addRecipe(setlist.value === NEW_SETLIST ? '' : setlist.value, recipe(), versionName()));
      fill();
    });
    box.append(page.listen, open,
      button('Save as favourite', () => say(options.saveFavourite(recipe(), versionName()))),
      setlist, button('Copy link', share));
    return box;
  }

  function versionName() {
    return version === 'base' ? openTone.name : `${openTone.name} (${version === 'tooMuddy' ? 'less mud' : 'fuller'})`;
  }

  function listen() {
    const preview = getPreview();
    if (preview.playing() && onCard()) {
      preview.stop();
      return;
    }
    // Knob changes made on the card stay: Listen plays them.
    if (!onCard()) openRecipe(recipe(), openTone, { view: false });
    preview.play();
  }

  function playChanged() {
    if (!openTone || !page.listen) return;
    page.listen.textContent = getPreview()?.playing() && onCard() ? '■ Stop' : '▶ Listen';
  }

  async function share() {
    const url = `${location.origin}${location.pathname}${withToneParam(location.search, openTone.id)}#${encodeRecipe(recipe(), getEffectsById(), getPedal())}`;
    say(await copy(url) ? 'Link copied. It opens this page.' : 'Copy failed. The browser did not allow clipboard access.');
  }

  // --- Versions: as researched, or with one of the tweaks ---

  function versionSwitch(tone) {
    const box = el('div', 'segmented tl-versions');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', 'If it needs a change');
    for (const [id, label] of Object.entries({ base: VERSIONS.base, tooMuddy: 'Fix mud', tooThin: 'Fix thin' })) {
      const input = el('input');
      input.type = 'radio';
      input.name = 'tl-version';
      input.value = id;
      input.checked = id === version;
      input.addEventListener('change', () => {
        const card = onCard();
        const follow = card && versionOf(tone, card) !== null;
        version = id;
        renderVersion();
        renderReport();
        if (follow) openRecipe(recipe(), tone, { view: false });
        say(follow ? 'Changed on the recipe card too.'
          : card ? 'The recipe card keeps your own changes. Press Open to replace them.' : '');
      });
      const wrap = el('label');
      wrap.append(input, ` ${label}`);
      box.append(wrap);
    }
    return box;
  }

  function renderVersion() {
    const tone = openTone;
    const byId = getEffectsById();
    const tweak = version === 'base' ? null : tone[version];
    page.tweak.textContent = tweak ? tweak.text : 'If it sounds too muddy or too thin on your pedal, try a fix: each one turns a single knob.';
    page.settings.replaceChildren(...toneVersion(tone, version).slots.map((slot, i) => {
      const effect = byId.get(slot.effect);
      const li = el('li');
      const knobs = el('dl', 'tl-knobs');
      for (const p of effect.params) {
        const changed = tweak && tweak.slot === i + 1 && tweak.knob === p.name;
        const pair = el('div', changed ? 'changed' : '');
        const value = el('dd', '', formatValue(p, slot.values[p.name]));
        if (changed) value.append(el('span', 'tl-was', ` was ${formatValue(p, tone.slots[i].values[p.name])}`));
        pair.append(el('dt', '', p.name), value);
        knobs.append(pair);
      }
      li.append(el('h4', '', `${i + 1}  ${effect.name}`), knobs, el('p', 'tl-why', slot.why));
      return li;
    }));
  }

  // --- Compare ---

  function compareBox(tone) {
    const box = el('div', 'tl-compare');
    const others = tones.filter((t) => t !== tone);
    const select = el('select');
    select.setAttribute('aria-label', 'Tone to compare with');
    select.append(new Option('Pick a tone…', ''), ...others.map((t) => new Option(t.name, t.id)));
    const result = el('div');
    select.addEventListener('change', () => {
      const other = tones.find((t) => t.id === select.value);
      result.replaceChildren(...(other ? comparison(tone, other) : []));
    });
    box.append(select, result);
    return box;
  }

  function comparison(tone, other) {
    const byId = getEffectsById();
    const diff = compareTones(toneVersion(tone, version), other);
    const parts = [el('p', '', `${other.name}: ${other.goal}`)];
    for (const { effect, knobs } of diff.shared) {
      parts.push(el('h4', '', `Both use ${nameOf(effect)}`));
      if (!knobs.length) {
        parts.push(el('p', 'note', 'With the same settings.'));
        continue;
      }
      const table = el('table');
      const head = el('tr');
      head.append(...['Knob', versionName(), other.name].map((t) => el('th', '', t)));
      table.append(head, ...knobs.map(({ knob, a, b }) => {
        const p = byId.get(effect).params.find((x) => x.name === knob);
        const tr = el('tr');
        tr.append(el('th', '', knob), el('td', '', formatValue(p, a)), el('td', '', formatValue(p, b)));
        return tr;
      }));
      parts.push(table);
    }
    if (!diff.shared.length) parts.push(el('p', 'note', 'They have no effects in common.'));
    const only = (t, ids) => ids.length && parts.push(el('p', '', `Only in ${t.name}: ${ids.map(nameOf).join(', ')}`));
    only(tone, diff.onlyA);
    only(other, diff.onlyB);

    const status = el('p', 'note', 'Hear both on the same loop, at matched loudness.');
    const hear = button('▶ Listen to both', async () => {
      const preview = getPreview();
      if (!onCard()) openRecipe(recipe(), tone, { view: false });
      await preview.compareWith(versionRecipe(other, 'base', byId, getPedal()));
      swap.hidden = false;
      heard();
    });
    const swap = button('Switch', () => {
      getPreview().switchSide();
      heard();
    });
    swap.hidden = true;
    const heard = () => {
      const side = getPreview().side();
      const [now, next] = side === 'A' ? [other, tone] : [tone, other];
      status.textContent = side ? `Now hearing ${now.name}.` : 'Press Listen to both again.';
      swap.textContent = `Switch to ${next.name}`;
    };
    const row = el('div', 'tl-actions');
    row.append(hear, swap);
    parts.push(row, status);
    return parts;
  }

  // --- The pedal report ---

  function renderReport() {
    const tone = openTone;
    const saved = reportFor(reports, tone.id);
    page.chip.replaceChildren(statusChip(tone), ` ${tone.status === 'TESTED' ? '' : 'Built from research. '}${
      saved && isCurrent(saved, tone) ? `You played it on ${dateOf(saved.at)}.`
        : saved ? `You played an earlier version on ${dateOf(saved.at)}.` : 'Try it on your pedal, then report below.'}`);

    const form = el('form', 'tl-form');
    const verdicts = el('fieldset');
    verdicts.append(el('legend', '', 'On the real pedal it'));
    const options2 = el('div', 'tl-choices');
    for (const [id, label] of Object.entries(VERDICTS)) options2.append(choice('radio', 'tl-verdict', id, label, saved?.verdict === id, true));
    verdicts.append(options2);
    const issues = el('fieldset');
    issues.append(el('legend', '', 'What you heard (optional)'));
    const issueBox = el('div', 'tl-choices');
    for (const [id, label] of Object.entries(ISSUES)) issueBox.append(choice('checkbox', 'tl-issue', id, label, saved?.issues.includes(id)));
    issues.append(issueBox);
    const notes = el('textarea');
    notes.rows = 3;
    notes.maxLength = REPORT_NOTES_LENGTH;
    notes.value = saved?.notes ?? '';
    notes.placeholder = 'Optional: which bass and pickup, amp or headphones, what you changed on the pedal';
    const notesLabel = el('label', '', 'Notes');
    notesLabel.append(notes);

    const what = el('p', 'note');
    const save = el('button', 'primary', saved ? 'Update report' : 'Save report');
    save.type = 'submit';
    const status = el('p', 'status');
    status.setAttribute('role', 'status');
    const row = el('div', 'tl-actions');
    row.append(save);
    if (saved) {
      row.append(button('Copy report', async () => {
        status.textContent = await copy(textOf(saved, tone)) ? 'Report copied. Paste it to Claude.' : 'Copy failed. The browser did not allow clipboard access.';
      }), button('Remove report', () => {
        store({ ...reports, [tone.id]: { tone: tone.id, at: new Date().toISOString(), verdict: null } });
        renderReport();
        page.report.querySelector('.status').textContent = 'Report removed.';
      }));
    }
    form.append(verdicts, issues, notesLabel, what, row, status);

    // The settings that count as played: the card's when this tone is on it, knob
    // changes included; otherwise the version picked above.
    const playedNow = () => (onCard() ? playedSlots(onCard()) : structuredClone(toneVersion(tone, version).slots.map(({ effect, values }) => ({ effect, values }))));
    const describe = () => {
      const lines = changedSettings(toneVersion(tone, version).slots, playedNow(), nameOf);
      const base = version === 'base' ? 'the settings above' : `the settings above (${VERSIONS[version].toLowerCase()} fix)`;
      what.textContent = lines.length ? `Saved with ${base} and your changes on the recipe card: ${lines.join('; ')}.` : `Saved with ${base}. Knobs you turn on the recipe card are saved too.`;
    };
    describe();
    form.addEventListener('focusin', describe);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const verdict = form.querySelector('[name="tl-verdict"]:checked')?.value;
      if (!verdict) return;
      const report = cleanReport({
        tone: tone.id, name: tone.name, at: new Date().toISOString(), verdict, version, notes: notes.value, rev: toneRev(tone),
        issues: [...form.querySelectorAll('[name="tl-issue"]:checked')].map((i) => i.value), slots: playedNow(),
      });
      const ok = store({ ...reports, [tone.id]: report });
      options.keepStorage();
      renderReport();
      page.report.querySelector('.status').textContent = ok
        ? 'Saved in this browser. Copy the report and paste it to Claude to improve the tone.'
        : 'The browser could not save it. Copy the report now, before you close the page.';
      const at = tones.indexOf(tone);
      const next = [...tones.slice(at + 1), ...tones.slice(0, at)].find((t) => !played(t));
      if (next) page.report.querySelector('.tl-actions').append(button(`Next to try: ${next.name}`, () => show(next)));
    });
    page.report.replaceChildren(el('h3', '', 'Pedal report'), form);
  }

  const textOf = (report, tone) => reportText(report, { tone, nameOf, pedalName: getPedal().name });

  function store(next) {
    reports = next;
    return storage() !== null && saveReports(storage(), reports, getPedal().id);
  }

  // --- Wiring ---

  // Only the library's own pedal has researched tones; others get a way to switch.
  function pedalChanged() {
    const mine = getPedal().id === library?.pedal && tones.length > 0;
    $('tl-other').hidden = mine;
    $('tl-switch').hidden = !tones.length;
    if (!tones.length) $('tl-other').querySelector('.note').textContent = 'The tones could not be loaded. Reload the page to try again.';
    openTone = null;
    $('tl-tone').hidden = true;
    $('tl-browse').hidden = !mine;
    if (!mine) return;
    reports = storage() ? loadReports(storage(), getPedal().id) : {};
    fillMenus();
    renderList();
  }

  // Shows a tone's page; onCard: true also puts it on the recipe card. False if there is no such tone.
  function open(id, { onCard: put = false } = {}) {
    const tone = tones.find((t) => t.id === id);
    if (!tone || getPedal().id !== library.pedal) return false;
    if (put) openRecipe(versionRecipe(tone, 'base', getEffectsById(), getPedal()), tone, { view: false });
    show(tone);
    return true;
  }

  $('tl-search').addEventListener('input', renderList);
  for (const input of document.querySelectorAll('#tl-player, #tl-effect, #tl-played, input[name="tl-kind"]')) input.addEventListener('change', renderList);
  $('tl-clear').addEventListener('click', () => {
    $('tl-search').value = '';
    for (const id of ['tl-player', 'tl-effect', 'tl-played']) $(id).value = '';
    document.querySelector('input[name="tl-kind"][value=""]').checked = true;
    renderList();
    $('tl-search').focus();
  });
  $('tl-make-set').addEventListener('click', () => {
    const entries = shown.map((t) => ({ recipe: versionRecipe(t, 'base', getEffectsById(), getPedal()), name: t.name }));
    const name = $('tl-played').value === 'no' ? 'Tones to try' : 'Tones';
    $('tl-set-status').textContent = `${getSetlists().addSet(name, entries)} It is in Saved.`;
  });
  $('tl-switch').addEventListener('click', options.switchPedal);
  $('tl-copy-reports').addEventListener('click', async () => {
    const ok = await copy(allReportsText(reports, tones, { nameOf, pedalName: getPedal().name }));
    $('tl-reports-status').textContent = ok ? 'Reports copied. Paste them to Claude.' : 'Copy failed. The browser did not allow clipboard access.';
  });

  pedalChanged();
  return { pedalChanged, playChanged, open };
}

// --- Small helpers ---

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(text, onClick, className = '') {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function list(tag, items, className = '') {
  const node = el(tag, className);
  node.append(...items);
  return node;
}

function section(title, ...content) {
  const node = el('section');
  node.append(el('h3', '', title), ...content);
  return node;
}

function fold(title, ...content) {
  const node = el('details', 'tl-fold');
  node.append(el('summary', '', title), ...content);
  return node;
}

function chip(text, kind) {
  const node = el('span', 'tl-status', text);
  node.dataset.kind = kind;
  return node;
}

function choice(type, name, value, label, checked = false, required = false) {
  const input = el('input');
  Object.assign(input, { type, name, value, checked: Boolean(checked), required });
  const wrap = el('label');
  wrap.append(input, ` ${label}`);
  return wrap;
}

function countOf(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function dateOf(iso) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
}

function outside(href, text) {
  const a = el('a', '', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

function legend() {
  return el('p', 'note', 'Confirmed: the linked sources say so. Disputed: they disagree. My guess: no source, a judgement by Claude, who researched the tones.');
}

const LABEL_TEXT = { CONFIRMED: 'Confirmed', DISPUTED: 'Disputed', 'MY GUESS': 'My guess' };

// Each claim's numbers link straight to the sources that back it.
function claimItem(claim, tone) {
  const li = el('li');
  const label = el('span', 'tl-claim', LABEL_TEXT[claim.label] ?? claim.label);
  label.dataset.label = claim.label;
  li.append(label, ` ${claim.text}`);
  for (const n of claim.sources ?? []) {
    const source = tone.sources.find((s) => s.n === n);
    const a = outside(source.url, `[${n}]`);
    a.title = source.title;
    a.setAttribute('aria-label', `Source ${n}: ${source.title}`);
    li.append(' ', a);
  }
  return li;
}

// Source numbers are 1, 2, 3 … in order, so the list numbers match the claims.
function sourceItem(source) {
  const li = el('li');
  li.append(outside(source.url, source.title), el('span', 'tl-type', ` ${source.type}`));
  return li;
}
