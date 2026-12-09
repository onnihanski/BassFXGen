// Draws one effect as a pedal (DOM). Used by the recipe card and the gallery.
// The look comes from data/looks.json through lookFor() in pedal.js.

import { formatValue } from './generator.js';
import { knobPosition, knobAngle, plateInk, baseColour, stepValue, valueAtPosition, pageSteps } from './pedal.js';
import { makeIllustration } from './pedal-art.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Decoration only: hidden from screen readers.
function deco(className) {
  const span = el('span', className);
  span.setAttribute('aria-hidden', 'true');
  return span;
}

// One control showing where the value sits in its range. Settings with two or
// three choices are toggle switches, longer lists are pointer (selector) knobs,
// numbers are knobs with a scale, or faders on the graphic EQs.
// With onChange(value) the control can be turned (issue #38): drag up or down,
// arrow keys, Page Up/Down, Home/End; a click flips a switch or moves a
// selector on. It updates itself in place, so a drag is not interrupted.
function renderKnob(param, value, look, onChange) {
  const isList = param.type === 'list';
  let kind = 'knob';
  if (look.knob === 'slider' && !isList) kind = 'knob fader';
  else if (isList && param.values.length <= 3) kind = 'knob toggle';
  else if (isList) kind = 'knob selector';
  const cell = el('div', kind);

  const dial = deco('dial');
  // The cap stays put (so its shading and shadow keep the light from the top
  // left); only the inner "turn" layer with the pointer rotates.
  const cap = el('span', 'knob-cap');
  const turn = el('span', 'knob-turn');
  turn.append(el('span', 'knob-pointer'));
  cap.append(turn);
  dial.append(cap);
  // Long names and values like "OD-BOOST" get smaller type so they fit.
  const name = el('span', param.name.length > 6 ? 'knob-name long' : 'knob-name', param.name);
  const valueEl = el('span', 'knob-value');
  cell.append(dial, name, valueEl);

  let current = value;
  const show = (v) => {
    const position = knobPosition(param, v);
    dial.style.setProperty('--angle', `${knobAngle(position)}deg`);
    dial.style.setProperty('--pos', String(position));
    // A toggle lever leans left, stands up, or leans right.
    dial.style.setProperty('--tilt', `${Math.round((position * 2 - 1) * 32)}deg`);
    const text = formatValue(param, v);
    valueEl.textContent = text;
    valueEl.className = text.length > 6 ? 'knob-value long' : 'knob-value';
    if (onChange) {
      cell.setAttribute('aria-valuenow', String(isList ? param.values.indexOf(v) : v));
      cell.setAttribute('aria-valuetext', text);
    }
  };
  show(value);
  cell.dataset.param = param.name;
  if (!onChange) return cell;
  // For a setting that changes because another one did (delay MODE and TIME).
  cell.setValue = (v) => {
    current = v;
    show(v);
  };

  const set = (v) => {
    if (v === current || v === undefined) return;
    current = v;
    show(v);
    onChange(v);
  };
  cell.tabIndex = 0;
  cell.setAttribute('role', 'slider');
  cell.setAttribute('aria-label', param.name);
  cell.setAttribute('aria-orientation', 'vertical');
  cell.setAttribute('aria-valuemin', String(isList ? 0 : param.min));
  cell.setAttribute('aria-valuemax', String(isList ? param.values.length - 1 : param.max));
  cell.classList.add('live');

  cell.addEventListener('keydown', (event) => {
    const keys = {
      ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1,
      PageUp: pageSteps(param), PageDown: -pageSteps(param),
    };
    if (event.key in keys) set(stepValue(param, current, keys[event.key]));
    else if (event.key === 'Home') set(valueAtPosition(param, 0));
    else if (event.key === 'End') set(valueAtPosition(param, 1));
    else if (isList && (event.key === 'Enter' || event.key === ' ')) set(stepValue(param, current, 1, { wrap: true }));
    else return;
    event.preventDefault();
  });

  // Drag: 160 px up or down covers the whole travel.
  let drag = null;
  cell.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    drag = { y: event.clientY, start: knobPosition(param, current), moved: false };
    cell.setPointerCapture(event.pointerId);
    cell.classList.add('turning');
    cell.focus({ preventScroll: true });
    event.preventDefault();
  });
  cell.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dy = drag.y - event.clientY;
    if (Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved) set(valueAtPosition(param, drag.start + dy / 160));
  });
  const end = () => {
    if (drag && !drag.moved && isList) set(stepValue(param, current, 1, { wrap: true }));
    drag = null;
    cell.classList.remove('turning');
  };
  cell.addEventListener('pointerup', end);
  cell.addEventListener('pointercancel', () => { drag = null; cell.classList.remove('turning'); });
  return cell;
}

// A padlock, drawn from a constant string (no user data).
const LOCK_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>';

// Extra hardware drawn for some enclosure shapes.
function shapeExtras(shape) {
  switch (shape) {
    case 'tape': return [deco('reels')];
    case 'synth': return [deco('keys')];
    case 'treadle': return [deco('tread')];
    case 'head': return [deco('vents')];
    default: return [];
  }
}

// slot: { name, category, values, locked }. effect: its effects.json entry.
// options: number (slot number shown, or none), lockable, onLock, onToggle
// (footswitch: effect on/off), onHelp (a '?' button: what the effect and its
// knobs do, js/learn-ui.js),
// onChange(paramName, value) to make the knobs turnable.
export function renderPedal(slot, effect, look, options = {}) {
  const li = el('li', 'pedal');
  li.classList.toggle('locked', Boolean(slot.locked));
  li.classList.toggle('off', Boolean(slot.off));
  li.dataset.shape = look.shape;
  li.dataset.knob = look.knob;
  li.dataset.font = look.font;
  li.dataset.finish = look.finish ?? 'gloss';
  li.dataset.decal = look.decal ?? 'panel';
  if (look.art) li.dataset.art = look.art;
  li.style.setProperty('--body', look.body);
  li.style.setProperty('--base', baseColour(look.body));
  li.style.setProperty('--ink', look.ink);
  li.style.setProperty('--width', `${look.width}px`);
  li.style.setProperty('--columns', String(look.columns));
  if (look.accent) li.style.setProperty('--accent-art', look.accent);
  if (look.plate) {
    li.style.setProperty('--plate', look.plate);
    li.style.setProperty('--plate-ink', plateInk(look.plate));
  }
  if (look.frame) li.style.setProperty('--frame', look.frame);

  // Hardware around the enclosure: jacks (in on the left, out on the right),
  // power socket, screws or rack ears, a patch cable to the next pedal,
  // amp-head handle and corners.
  li.append(deco('jack jack-in'), deco('jack jack-out'), deco('dc'), deco('screws'), deco('cable'));
  if (look.shape === 'head') li.append(deco('handle'), deco('corners'));

  const face = el('div', 'face');
  face.append(deco('art'));
  // A signature drawing for some effects, behind the knobs and lettering.
  const illo = look.illustration ? makeIllustration(look.illustration) : null;
  if (illo) {
    li.dataset.illo = look.illustration;
    if (look.illustrationColour) li.style.setProperty('--illo', look.illustrationColour);
    face.append(illo);
  }
  const top = el('div', 'pedal-top');
  top.append(el('span', 'slot-no', options.number ? String(options.number) : ''));
  // Lock (Random mode): keep this pedal when rolling again.
  if (options.lockable) {
    const lock = el('button', 'lock-toggle');
    lock.type = 'button';
    lock.setAttribute('aria-pressed', String(Boolean(slot.locked)));
    lock.setAttribute('aria-label', `Lock ${slot.name}`);
    lock.title = slot.locked ? 'Locked: kept when rolling again' : 'Lock: keep this pedal when rolling again';
    lock.innerHTML = LOCK_ICON;
    lock.append(slot.locked ? 'Locked' : 'Lock');
    if (options.onLock) lock.addEventListener('click', options.onLock);
    top.append(lock);
  }
  if (options.onHelp) {
    const help = el('button', 'help-toggle', '?');
    help.type = 'button';
    help.setAttribute('aria-label', `What ${slot.name} and its knobs do`);
    help.title = 'What this pedal and its knobs do';
    help.addEventListener('click', options.onHelp);
    top.append(help);
  }
  top.append(deco('led'));
  face.append(top, ...shapeExtras(look.shape));

  const knobs = el('div', 'knobs');
  for (const param of effect.params) {
    const onChange = options.onChange ? (v) => options.onChange(param.name, v) : null;
    knobs.append(renderKnob(param, slot.values[param.name], look, onChange));
  }
  face.append(knobs);

  const plate = el('div', 'plate');
  // A zero-width space after "+" lets names like PHASER+DISTORTION wrap there.
  plate.append(el('span', 'slot-name', slot.name.replaceAll('+', '+​')), el('span', 'slot-category', slot.category));
  face.append(plate);

  // The footswitch turns the effect on and off, like on the real pedal; the
  // LED shows which. Without onToggle it is only drawn.
  if (options.onToggle) {
    const footswitch = el('button', 'footswitch');
    footswitch.type = 'button';
    footswitch.setAttribute('aria-pressed', String(!slot.off));
    footswitch.setAttribute('aria-label', `${slot.name} on`);
    footswitch.title = slot.off ? 'Off: press to turn on' : 'On: press to turn off';
    footswitch.append(deco('stomp'));
    footswitch.addEventListener('click', options.onToggle);
    face.append(footswitch);
  } else {
    face.append(deco('stomp still'));
  }
  li.append(face);
  return li;
}

// Patch cables run from each pedal to the next one in the same row. After
// layout, mark the last pedal of each row so its cable isn't drawn.
export function markRowEnds(list) {
  const items = [...list.children];
  items.forEach((item, i) => {
    const next = items[i + 1];
    const rowEnd = !next || next.classList.contains('empty') || next.offsetTop > item.offsetTop + item.offsetHeight / 2;
    item.classList.toggle('row-end', rowEnd);
  });
}
