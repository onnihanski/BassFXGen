// "What does this do?": the help window for one effect and its knobs (DOM).
// The texts come from data/learn.json through js/learn.js.

import { explainKnob, explainEffect, describeValue, SOURCE_LABELS } from './learn.js';
import { formatValue } from './generator.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// data: learn.json. Returns { open(effect, values) } that fills and shows the
// <dialog id="effect-help"> in index.html, or null when the page has none.
export function initLearn(data) {
  const dialog = document.getElementById('effect-help');
  if (!dialog || !data) return null;
  const title = document.getElementById('effect-help-title');
  const body = document.getElementById('effect-help-body');
  dialog.querySelector('.effect-help-close').addEventListener('click', () => dialog.close());
  // A click on the dimmed backdrop (outside the box) closes it too.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  function open(effect, values = {}) {
    title.textContent = effect.name;
    body.replaceChildren();
    body.append(el('p', 'effect-help-cat', effect.category));
    const about = explainEffect(data, effect);
    if (about) {
      body.append(el('p', 'effect-help-about', about.text));
      if (about.from === 'category') {
        body.append(el('p', 'effect-help-src', `About ${effect.category.toLowerCase()} effects in general; a note on this one comes later.`));
      }
    }
    const list = el('dl', 'effect-help-knobs');
    for (const param of effect.params) {
      const help = explainKnob(data, effect, param);
      const value = values[param.name];
      const dt = el('dt');
      dt.append(el('span', 'effect-help-name', param.name));
      if (value !== undefined) dt.append(el('span', 'effect-help-value', formatValue(param, value)));
      const dd = el('dd');
      if (help) {
        dd.append(el('span', '', help.text));
        const now = value !== undefined ? describeValue(help, param, value) : null;
        if (now) dd.append(el('span', 'effect-help-now', `Now ${now}`));
        else if (help.low && help.high) dd.append(el('span', 'effect-help-now', `Low: ${help.low} High: ${help.high}`));
        // Zoom's meaning is the usual case and is said once at the bottom.
        if (help.source !== 'zoom') dd.append(el('span', `effect-help-src src-${help.source}`, SOURCE_LABELS[help.source] ?? ''));
      } else {
        dd.append(el('span', 'effect-help-src', 'No note for this knob yet.'));
      }
      list.append(dt, dd);
    }
    body.append(list);
    body.append(el('p', 'effect-help-foot', "Knob meanings are from Zoom's Effects List, in our words, unless marked. Low and high hints are general advice, not measured on the pedal."));
    if (!dialog.open) dialog.showModal();
  }

  return { open };
}
