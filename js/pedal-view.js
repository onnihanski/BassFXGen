// Draws one effect as a pedal (DOM). Used by the recipe card and the gallery.
// The look comes from data/looks.json through lookFor() in pedal.js.

import { formatValue } from './generator.js';
import { knobPosition, knobAngle, plateInk, baseColour } from './pedal.js';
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
function renderKnob(param, value, look) {
  const position = knobPosition(param, value);
  const isList = param.type === 'list';
  let kind = 'knob';
  if (look.knob === 'slider' && !isList) kind = 'knob fader';
  else if (isList && param.values.length <= 3) kind = 'knob toggle';
  else if (isList) kind = 'knob selector';
  const cell = el('div', kind);

  const dial = deco('dial');
  dial.style.setProperty('--angle', `${knobAngle(position)}deg`);
  dial.style.setProperty('--pos', String(position));
  // A toggle lever leans left, stands up, or leans right.
  dial.style.setProperty('--tilt', `${Math.round((position * 2 - 1) * 32)}deg`);
  // The cap stays put (so its shading and shadow keep the light from the top
  // left); only the inner "turn" layer with the pointer rotates.
  const cap = el('span', 'knob-cap');
  const turn = el('span', 'knob-turn');
  turn.append(el('span', 'knob-pointer'));
  cap.append(turn);
  dial.append(cap);

  const text = formatValue(param, value);
  // Long names and values like "OD-BOOST" get smaller type so they fit.
  const name = el('span', param.name.length > 6 ? 'knob-name long' : 'knob-name', param.name);
  const valueEl = el('span', text.length > 6 ? 'knob-value long' : 'knob-value', text);
  cell.append(dial, name, valueEl);
  return cell;
}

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
// options: number (slot number shown, or none), lockable, onLock.
export function renderPedal(slot, effect, look, options = {}) {
  const li = el('li', slot.locked ? 'pedal locked' : 'pedal');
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
  top.append(el('span', 'slot-no', options.number ? String(options.number) : ''), deco('led'));
  face.append(top, ...shapeExtras(look.shape));

  const knobs = el('div', 'knobs');
  for (const param of effect.params) knobs.append(renderKnob(param, slot.values[param.name], look));
  face.append(knobs);

  const plate = el('div', 'plate');
  // A zero-width space after "+" lets names like PHASER+DISTORTION wrap there.
  plate.append(el('span', 'slot-name', slot.name.replaceAll('+', '+​')), el('span', 'slot-category', slot.category));
  face.append(plate);

  // The footswitch locks the pedal (Random mode only).
  if (options.lockable) {
    const lock = el('button', 'lock');
    lock.type = 'button';
    lock.setAttribute('aria-pressed', String(Boolean(slot.locked)));
    lock.setAttribute('aria-label', `${slot.locked ? 'Unlock' : 'Lock'} ${slot.name}`);
    lock.append(deco('stomp'), el('span', 'lock-text', slot.locked ? 'Locked' : 'Lock'));
    if (options.onLock) lock.addEventListener('click', options.onLock);
    face.append(lock);
  } else {
    // Not lockable: still draw the footswitch, as decoration.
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
