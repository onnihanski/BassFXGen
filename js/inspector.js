// Inspector (#152): the selected pedal's settings under the chain, in big exact
// controls, with tabs for "About this effect" and "Why it works" and a panel that
// explains the knob you last touched. Layout logic is in editor-layout.js.

import { formatValue } from './generator.js';
import { explainEffect, explainKnob, describeValue, SOURCE_LABELS } from './learn.js';
import { inspectorColumns, controlKind, sliderSteps, sliderIndex, sliderValue } from './editor-layout.js';

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

// options:
//   effectOf(slot) -> effects.json entry; learn() -> data/learn.json or null;
//   reasons() -> explainRecipe result or null;
//   onChange(index, paramName, value) a setting changed here;
//   onToggle(index), onLock(index), onSelect(index), onHelp(index);
//   phone() -> true on phone widths; lockable() -> true when locks apply (Random).
export function initInspector(options) {
  const els = {
    root: $('inspector'),
    title: $('insp-title'),
    prev: $('insp-prev'),
    next: $('insp-next'),
    onoff: $('insp-onoff'),
    lock: $('insp-lock'),
    tabs: [...document.querySelectorAll('#inspector [role="tab"]')],
    settings: $('insp-settings'),
    about: $('insp-about'),
    help: $('knob-help'),
    line: $('insp-line'),
  };
  let recipe = null;
  let index = -1;
  let focusName = null;

  const panelOf = (tab) => $(tab.getAttribute('aria-controls'));
  function showTab(tab, { focus = false } = {}) {
    for (const t of els.tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panelOf(t).hidden = !on;
    }
    if (focus) tab.focus();
  }
  for (const tab of els.tabs) tab.addEventListener('click', () => showTab(tab));
  els.tabs[0].parentElement.addEventListener('keydown', (event) => {
    const i = els.tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const d = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!d) return;
    event.preventDefault();
    showTab(els.tabs[(i + d + els.tabs.length) % els.tabs.length], { focus: true });
  });
  els.prev.addEventListener('click', () => options.onSelect(index - 1));
  els.next.addEventListener('click', () => options.onSelect(index + 1));
  els.onoff.addEventListener('click', () => options.onToggle(index));
  els.lock.addEventListener('click', () => options.onLock(index));

  function slot() {
    return recipe?.slots[index] ?? null;
  }

  function controlFor(p, value, id, roomy) {
    const kind = controlKind(p, roomy);
    const change = (v) => {
      options.onChange(index, p.name, v);
      focusKnob(p.name);
    };
    if (kind === 'slider') {
      const input = el('input', {
        type: 'range', id, min: 0, max: sliderSteps(p) - 1, step: 1, value: sliderIndex(p, value),
        'aria-valuetext': formatValue(p, value),
      });
      input.addEventListener('input', () => {
        const v = sliderValue(p, Number(input.value));
        input.setAttribute('aria-valuetext', formatValue(p, v));
        change(v);
      });
      input.addEventListener('focus', () => focusKnob(p.name));
      return input;
    }
    if (kind === 'choice') {
      const group = el('div', { class: 'choice', role: 'radiogroup', id, 'aria-labelledby': `${id}-label` });
      for (const v of p.values) {
        const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), tabindex: v === value ? 0 : -1, text: v });
        b.addEventListener('click', () => change(v));
        b.addEventListener('focus', () => focusKnob(p.name));
        group.append(b);
      }
      group.addEventListener('keydown', (event) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!d) return;
        event.preventDefault();
        const list = [...group.children];
        const i = list.findIndex((b) => b.getAttribute('aria-checked') === 'true');
        const next = list[(i + d + list.length) % list.length];
        next.click();
        next.focus();
      });
      return group;
    }
    const select = el('select', { id });
    for (const v of p.values) select.append(new Option(v, v, false, v === value));
    select.addEventListener('change', () => change(select.value));
    select.addEventListener('focus', () => focusKnob(p.name));
    return select;
  }

  function renderSettings() {
    const s = slot();
    const effect = options.effectOf(s);
    const width = els.settings.clientWidth || els.root.clientWidth - 48;
    const cols = inspectorColumns(effect.params.length, width, { phone: options.phone() });
    const roomy = options.phone() || width / cols >= 170;
    const grid = el('div', { class: 'params' });
    grid.style.setProperty('--cols', String(cols));
    effect.params.forEach((p, k) => {
      const id = `insp-p${k}`;
      const value = s.values[p.name];
      const control = controlFor(p, value, id, roomy);
      const isSelect = control.tagName === 'SELECT';
      const label = el('label', { id: `${id}-label`, for: control.matches('input, select') ? id : undefined, text: p.name });
      const out = el('output', { class: 'val', for: id, text: formatValue(p, value) });
      grid.append(el('div', { class: isSelect ? 'param is-select' : 'param', 'data-param': p.name },
        el('div', { class: 'p-top' }, label, out), control));
    });
    els.settings.replaceChildren(grid);
  }

  function renderAbout() {
    const s = slot();
    const effect = options.effectOf(s);
    const about = explainEffect(options.learn(), effect);
    const help = el('button', { type: 'button', class: 'link-button', text: 'Every knob explained' });
    help.addEventListener('click', () => options.onHelp(index));
    els.about.replaceChildren(...[
      el('p', { text: about?.text ?? 'No notes for this effect yet.' }),
      about ? el('p', { class: 'src', text: SOURCE_LABELS[about.source] ?? '' }) : null,
      help,
    ].filter(Boolean));
  }

  function focusKnob(name) {
    const s = slot();
    if (!s) return;
    const effect = options.effectOf(s);
    const p = effect.params.find((x) => x.name === name) ?? effect.params[0];
    if (!p) return;
    focusName = p.name;
    for (const cell of els.settings.querySelectorAll('.param')) cell.classList.toggle('focus', cell.dataset.param === p.name);
    const help = explainKnob(options.learn(), effect, p);
    const line = describeValue(help, p, s.values[p.name]);
    els.help.replaceChildren(...[
      el('h3', {}, el('span', { text: p.name }), el('span', { class: 'v', text: formatValue(p, s.values[p.name]) })),
      el('p', { text: help?.text ?? 'No notes for this knob yet.' }),
      line ? el('p', { class: 'line', text: line }) : null,
      el('p', { class: 'range', text: p.type === 'range' ? `Range ${p.min} to ${p.max}` : `Choices: ${p.values.join(', ')}` }),
    ].filter(Boolean));
    els.line.replaceChildren(el('b', { text: `${p.name}: ` }), line ?? help?.text ?? '');
  }

  // Draw the inspector for pedal i of a recipe (or hide it when there is none).
  function render(r, i) {
    recipe = r;
    index = i;
    const s = slot();
    els.root.hidden = !s;
    if (!s) return;
    els.title.replaceChildren(
      el('span', { class: 'no', text: String(i + 1) }),
      el('span', { class: 'nm', text: s.name }),
      el('span', { class: 'cat', text: s.category }),
    );
    els.prev.disabled = i === 0;
    els.next.disabled = i === r.slots.length - 1;
    els.onoff.setAttribute('aria-pressed', String(!s.off));
    els.onoff.textContent = s.off ? 'Off' : 'On';
    els.onoff.title = s.off ? 'Off: press to turn on' : 'On: press to turn off';
    els.lock.hidden = !options.lockable();
    els.lock.setAttribute('aria-pressed', String(Boolean(s.locked)));
    els.lock.textContent = s.locked ? 'Locked' : 'Lock';
    renderSettings();
    renderAbout();
    const effect = options.effectOf(s);
    focusKnob(effect.params.some((p) => p.name === focusName) ? focusName : effect.params[0]?.name);
  }

  // A setting changed elsewhere (a pedal knob, or a linked setting): update in place.
  function update(i, values) {
    if (i !== index || !slot()) return;
    const effect = options.effectOf(slot());
    for (const p of effect.params) {
      const cell = els.settings.querySelector(`.param[data-param="${CSS.escape(p.name)}"]`);
      if (!cell) continue;
      const v = values[p.name];
      cell.querySelector('.val').textContent = formatValue(p, v);
      const input = cell.querySelector('input[type="range"]');
      if (input && document.activeElement !== input) input.value = String(sliderIndex(p, v));
      if (input) input.setAttribute('aria-valuetext', formatValue(p, v));
      const select = cell.querySelector('select');
      if (select) select.value = v;
      for (const b of cell.querySelectorAll('[role="radio"]')) {
        const on = b.textContent === String(v);
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
    }
    if (focusName) focusKnob(focusName);
  }

  function showWhy() {
    showTab(els.tabs.find((t) => t.id === 'insp-tab-why'), { focus: true });
  }

  return { render, update, focusKnob, showWhy, showTab: (id) => showTab(els.tabs.find((t) => t.id === id)) };
}
