// "Save as image" (#68): the recipe as a PNG to post on Instagram or Reddit.
// The pedalboard, every knob value, the recipe name and its share link, drawn
// on a canvas in the Glass look. No DOM here: the layout is pure (it gets a
// text-measuring function) and the drawing takes a canvas 2D context, so both
// can be tested in Node.

import { formatValue } from './generator.js';
import { knobPosition, knobAngle, plateInk, baseColour } from './pedal.js';

// Instagram's tallest feed format (4:5). Reddit shows it as it is.
export const IMAGE_WIDTH = 1080;
export const IMAGE_HEIGHT = 1350;

// The Glass look (css/style.css, body.app).
export const GLASS = {
  bg: '#0a1024',
  text: '#f4f7ff',
  muted: '#c4cbe0',
  accent: '#f58ac4',
  link: '#bfe6ff',
  glow: [
    { x: 0.22, y: 0.18, r: 0.62, colour: 'rgba(99, 102, 241, 0.85)' },
    { x: 0.86, y: 0.5, r: 0.7, colour: 'rgba(219, 39, 119, 0.55)' },
    { x: 0.2, y: 0.92, r: 0.55, colour: 'rgba(14, 165, 233, 0.45)' },
  ],
};

const UI_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO_FONT = 'Consolas, "SF Mono", Menlo, "Courier New", monospace';

// Lettering styles, the same font stacks as css/style.css ([data-font]).
const PLATE_FONTS = {
  condensed: { family: '"Bahnschrift SemiCondensed", "Arial Narrow", "Roboto Condensed", sans-serif', weight: '700' },
  block: { family: 'Impact, "Arial Black", "Haettenschweiler", sans-serif', weight: '400' },
  script: { family: '"Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive', weight: '700' },
  serif: { family: 'Georgia, "Times New Roman", serif', weight: '700', style: 'italic' },
  mono: { family: 'Consolas, "Courier New", monospace', weight: '700' },
  rounded: { family: '"Trebuchet MS", Verdana, sans-serif', weight: '700' },
  tall: { family: 'Bahnschrift, "Franklin Gothic Medium", "Arial Narrow", sans-serif', weight: '600' },
  stencil: { family: 'Stencil, Impact, "Arial Black", sans-serif', weight: '400' },
};

// Knob caps, the same colours as css/style.css ([data-knob]).
const KNOB_CAPS = {
  black: { center: '#1e1e1e', knurlA: '#0c0c0c', knurlB: '#3d3d3d', skirt: '#050505', pointer: '#f5f1e8' },
  cream: { center: '#efe6cf', knurlA: '#c9bc9b', knurlB: '#f7f0dd', skirt: '#8f8160', pointer: '#1c1f1d' },
  chrome: { center: '#d9dde0', knurlA: '#7c8388', knurlB: '#f4f6f7', skirt: '#4d5459', pointer: '#1c1f1d' },
  red: { center: '#c3271a', knurlA: '#7d1208', knurlB: '#e4553f', skirt: '#5a0c05', pointer: '#f5f1e8' },
  white: { center: '#f6f6f4', knurlA: '#bdbdbd', knurlB: '#ffffff', skirt: '#8a8a8a', pointer: '#1c1f1d' },
  gold: { center: '#e2bd52', knurlA: '#9c7414', knurlB: '#fff1b8', skirt: '#6e500c', pointer: '#2a1a00' },
  amber: { center: '#1a1408', knurlA: '#3a2a10', knurlB: '#7a5a20', skirt: '#000000', pointer: '#ffb347', ring: '#ffb347' },
};

// Corner radii of each enclosure: [top left, top right, bottom right, bottom left].
const RADII = {
  stomp: [14, 14, 14, 14], mini: [14, 14, 14, 14], twin: [14, 14, 14, 14], wide: [14, 14, 14, 14],
  round: [96, 96, 18, 18], big: [10, 10, 10, 10], eq: [8, 8, 8, 8], synth: [6, 6, 6, 6],
  tape: [20, 20, 20, 20], rack: [4, 4, 4, 4], head: [4, 4, 4, 4], treadle: [12, 12, 6, 6],
};

// Tallest a face gets at least (css/style.css: .face min-height per shape).
const MIN_FACE = { mini: 260, big: 310, rack: 240, head: 250, treadle: 440 };

// Pedal sizes, in the same px as the page draws them (one pedal unit).
const PAD_TOP = 14;
const PAD_X = 12;
const PAD_BOTTOM = 12;
const GAP = 10;
const TOP_ROW = 24;
const KNOB_ROW_GAP = 8;
const KNOB_TEXT = 31; // name and value under the dial
const STOMP_AREA = 52;
const PEDAL_GAP_X = 34; // room for the patch cable
const PEDAL_GAP_Y = 40;
const SMALL_DIAL = new Set(['wide', 'rack', 'synth', 'head']);

// Colour of a look's signature drawing, as on the page (pedal-view.js / css).
export function illustrationColour(look) {
  return look.illustrationColour ?? look.accent ?? look.ink;
}

// --- Text ---

export function fontString({ size, weight = '400', style = 'normal', family = UI_FONT }) {
  return `${style} ${weight} ${size}px ${family}`;
}

// Name shown big on the image: the patch name, else a name the user typed,
// else the style, else just the pedal.
export function imageTitle(recipe, pedal, typedName = '') {
  const name = recipe.patchName?.trim() || typedName.trim() || recipe.style?.label || `${pedal.name} recipe`;
  return name.slice(0, 60);
}

// The small line under the title: where the recipe came from.
export function imageSubtitle(recipe, pedal) {
  const origin = recipe.built ? 'built by hand'
    : recipe.edited ? 'edited'
    : recipe.matched ? 'matched from audio'
    : recipe.seed === null || recipe.seed === undefined ? 'read from the pedal' : `seed ${recipe.seed}`;
  const style = recipe.patchName && recipe.style ? recipe.style.label : '';
  const level = recipe.level !== undefined && recipe.level !== null && recipe.level !== '' ? `level ${recipe.level}` : '';
  const effects = `${recipe.slots.length} effect${recipe.slots.length === 1 ? '' : 's'}`;
  return [`Zoom ${pedal.name}`, style, effects, origin, level].filter(Boolean).join(' · ');
}

// A file name for the download, e.g. "b2four-funk-slap.png".
export function imageFileName(title, pedal) {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${pedal.id}-${slug || 'recipe'}.png`;
}

// Splits text into lines no wider than maxWidth. Breaks between words, or for
// a link after "/", ":", "~" or ".", and inside a word only if it must.
export function wrapText(text, maxWidth, measure) {
  const pieces = text.match(/[^\s/:~.]*[/:~.]+|[^\s/:~.]+\s*|\s+/g) ?? [];
  const lines = [];
  let line = '';
  const push = () => {
    if (line.trim()) lines.push(line.trimEnd());
    line = '';
  };
  for (const piece of pieces) {
    if (measure((line + piece).trimEnd()) <= maxWidth) {
      line += piece;
      continue;
    }
    if (line) push();
    // A piece wider than a whole line is cut where it has to be.
    let rest = piece.trimStart();
    while (measure(rest) > maxWidth && rest.length > 1) {
      let n = rest.length - 1;
      while (n > 1 && measure(rest.slice(0, n)) > maxWidth) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  push();
  return lines;
}

// --- Pedal layout (one pedal unit = 1 px on the page) ---

function plateFont(look, size) {
  const f = PLATE_FONTS[look.font] ?? PLATE_FONTS.condensed;
  return fontString({ size, weight: f.weight, style: f.style ?? 'normal', family: f.family });
}

// The pedal's name on its plate: one line, or two (split at "+" or a space),
// in smaller type if it still doesn't fit.
export function plateLines(name, look, width, measure) {
  const base = look.decal === 'script' ? 19 : 17;
  const fits = (lines, size) => lines.every((l) => measure(l, plateFont(look, size)) <= width);
  const splits = [[name]];
  const cut = Math.max(name.lastIndexOf('+', name.length - 2), name.lastIndexOf(' '));
  if (cut > 0) splits.push([name.slice(0, cut + 1).trim(), name.slice(cut + 1).trim()]);
  for (let size = base; size >= 10; size--) {
    for (const lines of splits) {
      if (fits(lines, size)) return { lines, size, font: plateFont(look, size) };
    }
  }
  const size = 10;
  return { lines: splits.at(-1), size, font: plateFont(look, size) };
}

// Where everything on one pedal goes. effect: its effects.json entry; look:
// lookFor() from pedal.js. Coordinates are relative to the pedal's top left.
export function pedalBox(slot, effect, look, measure) {
  const head = look.shape === 'head';
  const width = look.width;
  // An amp head is a tolex box with the face set into it.
  const inset = head ? { left: 12, top: 22, right: 12, bottom: 14 } : { left: 0, top: 0, right: 0, bottom: 0 };
  const faceW = width - inset.left - inset.right;
  const padX = look.shape === 'rack' ? 28 : PAD_X;
  const inner = faceW - 2 * padX;

  const columns = Math.max(1, look.columns);
  const rows = Math.ceil(effect.params.length / columns);
  const fader = look.knob === 'slider';
  const dial = fader ? 72 : SMALL_DIAL.has(look.shape) ? 44 : 50;
  const cellH = dial + KNOB_TEXT;
  const knobsH = rows * cellH + Math.max(0, rows - 1) * KNOB_ROW_GAP;

  const plate = plateLines(slot.name, look, inner - 16, measure);
  const plateH = 12 + plate.lines.length * Math.round(plate.size * 1.15) + 2 + 13;

  // Parts from the top of the face down, as on the page (css: order).
  const parts = [['top', TOP_ROW]];
  if (look.shape === 'treadle') parts.push(['plate', plateH], ['tread', 200], ['knobs', knobsH]);
  else {
    if (look.shape === 'tape') parts.push(['reels', 56]);
    if (head) parts.push(['vents', 10]);
    parts.push(['knobs', knobsH]);
    if (look.shape === 'synth') parts.push(['keys', 28]);
    parts.push(['plate', plateH]);
  }
  parts.push(['stomp', STOMP_AREA]);

  const padTop = look.shape === 'round' ? 30 : PAD_TOP;
  const contentH = padTop + parts.reduce((sum, [, h]) => sum + h, 0) + GAP * (parts.length - 1) + PAD_BOTTOM;
  const faceH = Math.max(contentH, MIN_FACE[look.shape] ?? 290);

  // The plate sits low (margin-top: auto); in a treadle the tread takes the slack.
  const spare = faceH - contentH;
  const at = {};
  let y = padTop;
  for (const [name, h] of parts) {
    if (name === 'plate' && look.shape !== 'treadle') y += spare;
    const height = name === 'tread' ? h + spare : h;
    at[name] = { x: padX, y, w: inner, h: height };
    y += height + GAP;
  }

  const knobs = effect.params.map((param, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const cellW = inner / columns;
    return {
      param,
      value: slot.values[param.name],
      x: padX + col * cellW,
      y: at.knobs.y + row * (cellH + KNOB_ROW_GAP),
      w: cellW,
      dial,
    };
  });

  return {
    slot, effect, look, width,
    height: faceH + inset.top + inset.bottom,
    face: { x: inset.left, y: inset.top, w: faceW, h: faceH },
    parts: at, knobs, plate,
  };
}

// Puts pedals in rows inside a box, as large as they fit (up to maxScale).
// boxes: pedalBox() results. Returns { scale, rows: [{ y, height, items: [{ box, x, y }] }] }
// with positions in image px, or null if nothing fits even at minScale.
export function fitBoard(boxes, area, { maxScale = 1.8, minScale = 0.4 } = {}) {
  for (let scale = maxScale; scale >= minScale - 1e-9; scale -= 0.02) {
    const rows = flow(boxes, area.w / scale);
    const height = rows.reduce((sum, r) => sum + r.height, 0) + PEDAL_GAP_Y * (rows.length - 1);
    if (height * scale > area.h) continue;
    // Centre the rows, and the board in the box. Pedals stand on the row's bottom line.
    let y = area.y + (area.h - height * scale) / 2;
    const placed = rows.map((r) => {
      let x = area.x + (area.w - r.width * scale) / 2;
      const items = r.items.map((box) => {
        const item = { box, x, y: y + (r.height - box.height) * scale };
        x += (box.width + PEDAL_GAP_X) * scale;
        return item;
      });
      const row = { y, height: r.height * scale, items };
      y += (r.height + PEDAL_GAP_Y) * scale;
      return row;
    });
    return { scale: Math.round(scale * 100) / 100, rows: placed };
  }
  return null;
}

// Greedy rows of pedals no wider than maxWidth, then evened out so the last
// row isn't left with one pedal when the rows above could give it one.
function flow(boxes, maxWidth) {
  const rows = [];
  for (const box of boxes) {
    const row = rows.at(-1);
    if (row && row.width + PEDAL_GAP_X + box.width <= maxWidth) {
      row.items.push(box);
      row.width += PEDAL_GAP_X + box.width;
    } else {
      rows.push({ items: [box], width: box.width });
    }
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const above = rows[i - 1];
    const here = rows[i];
    while (above.items.length - 1 > here.items.length) {
      const moved = above.items.at(-1);
      if (here.width + PEDAL_GAP_X + moved.width > maxWidth) break;
      above.items.pop();
      above.width -= PEDAL_GAP_X + moved.width;
      here.items.unshift(moved);
      here.width += PEDAL_GAP_X + moved.width;
    }
  }
  for (const row of rows) row.height = Math.max(...row.items.map((b) => b.height));
  return rows;
}

// --- The whole image ---

// Everything the image shows and where. recipe: the current recipe;
// effectsById and lookFor (effect id -> look) as in main.js; link: the share
// link (may be empty); measure(text, font) -> width in px.
export function layoutRecipeImage({ recipe, pedal, effectsById, lookFor, link = '', typedName = '', measure }) {
  const W = IMAGE_WIDTH;
  const H = IMAGE_HEIGHT;
  const margin = 64;
  const textW = W - 2 * margin;

  const kicker = { text: `${pedal.name.toUpperCase()} TONE RECIPE`, font: fontString({ size: 22, weight: '700' }), x: margin, y: 92 };
  const titleText = imageTitle(recipe, pedal, typedName);
  let titleSize = 68;
  while (titleSize > 34 && measure(titleText, fontString({ size: titleSize, weight: '700' })) > textW) titleSize -= 2;
  const titleFont = fontString({ size: titleSize, weight: '700' });
  const titleLines = wrapText(titleText, textW, (t) => measure(t, titleFont)).slice(0, 2);
  const title = { lines: titleLines, font: titleFont, x: margin, y: 160, lineHeight: Math.round(titleSize * 1.1) };
  const subY = title.y + (titleLines.length - 1) * title.lineHeight + 50;
  const subtitle = { text: imageSubtitle(recipe, pedal), font: fontString({ size: 24, weight: '500' }), x: margin, y: subY };

  // Footer, bottom up: the app's name, then the share link above it.
  const brand = { text: `Made with the ${pedal.name} Tone Generator`, font: fontString({ size: 20, weight: '500' }), x: margin, y: H - 52 };
  const linkFont = fontString({ size: 21, weight: '400', family: MONO_FONT });
  const linkLines = link ? wrapText(link, textW, (t) => measure(t, linkFont)).slice(0, 5) : [];
  const linkLineH = 29;
  const linkTop = brand.y - 44 - linkLines.length * linkLineH;
  const share = {
    label: { text: 'Open this recipe:', font: fontString({ size: 22, weight: '700' }), x: margin, y: linkTop },
    lines: linkLines,
    font: linkFont,
    x: margin,
    y: linkTop + 34,
    lineHeight: linkLineH,
  };

  const boardTop = subY + 40;
  const boardBottom = (linkLines.length ? linkTop - 34 : brand.y - 50) - 10;
  const board = { x: 36, y: boardTop, w: W - 72, h: boardBottom - boardTop, radius: 34 };
  const pad = { x: 28, y: 34 };
  const boxes = recipe.slots.map((slot, i) => ({
    ...pedalBox(slot, effectsById.get(slot.effectId), lookFor(slot.effectId), measure),
    number: i + 1,
  }));
  const fit = fitBoard(boxes, { x: board.x + pad.x, y: board.y + pad.y, w: board.w - 2 * pad.x, h: board.h - 2 * pad.y });

  return { width: W, height: H, kicker, title, subtitle, board, pedals: fit, share, brand };
}

// --- Paint: CSS backgrounds from looks.json on a canvas ---

// Splits at commas outside brackets.
function splitTop(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

// One stop: a colour and up to two positions, e.g. "#2d5f8a 50%" or "#111 0 18px".
function parseStop(text) {
  const m = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)\s*(.*)$/i.exec(text.trim());
  if (!m) return null;
  const at = m[2].split(/\s+/).filter(Boolean).map((p) => {
    const n = parseFloat(p);
    if (p.endsWith('%')) return { value: n / 100, unit: '%' };
    return { value: n, unit: 'px' }; // "0" and "18px"
  });
  return { colour: m[1], at };
}

// Reads a looks.json body (a CSS background) into layers, top layer first.
// Each layer is { type: 'solid', colour } or a gradient:
// { type: 'linear' | 'radial', repeating, angle, centre: { x, y }, stops }.
export function parsePaint(body) {
  return splitTop(String(body ?? '')).map((layer) => {
    const m = /^(repeating-)?(linear|radial)-gradient\((.*)\)$/is.exec(layer);
    if (!m) return { type: 'solid', colour: layer };
    const args = splitTop(m[3]);
    let angle = 180;
    let centre = { x: 0.5, y: 0.5 };
    if (m[2] === 'linear' && /^-?[\d.]+deg$/.test(args[0])) angle = parseFloat(args.shift());
    else if (m[2] === 'radial' && /^(circle|ellipse|at)\b/.test(args[0])) {
      const at = / at\s+(-?[\d.]+)%\s+(-?[\d.]+)%/.exec(` ${args.shift()}`);
      if (at) centre = { x: parseFloat(at[1]) / 100, y: parseFloat(at[2]) / 100 };
    }
    const stops = args.map(parseStop).filter(Boolean);
    return { type: m[2], repeating: Boolean(m[1]), angle, centre, stops };
  });
}

// Stop positions as fractions of the gradient line (length px), filling in
// missing ones the way CSS does. Each stop with two positions makes two.
export function stopOffsets(stops, length) {
  const flat = [];
  for (const s of stops) {
    if (s.at.length === 0) flat.push({ colour: s.colour, pos: null });
    for (const p of s.at) flat.push({ colour: s.colour, pos: p.unit === '%' ? p.value : p.value / length });
  }
  if (flat.length === 0) return [];
  if (flat[0].pos === null) flat[0].pos = 0;
  if (flat.at(-1).pos === null) flat.at(-1).pos = 1;
  for (let i = 1; i < flat.length; i++) {
    if (flat[i].pos !== null) continue;
    let j = i;
    while (flat[j].pos === null) j++;
    const from = flat[i - 1].pos;
    for (let k = i; k < j; k++) flat[k].pos = from + ((flat[j].pos - from) * (k - i + 1)) / (j - i + 1);
  }
  let max = 0;
  for (const f of flat) {
    f.pos = Math.max(max, f.pos);
    max = f.pos;
  }
  return flat;
}

// Repeats a repeating gradient's stops along the whole line (0..1).
function repeatStops(stops) {
  const period = stops.at(-1).pos - stops[0].pos;
  if (period <= 0.001) return stops;
  const out = [];
  for (let k = 0; stops[0].pos + k * period < 1 && k < 400; k++) {
    for (const s of stops) out.push({ colour: s.colour, pos: s.pos + k * period });
  }
  return out;
}

function addStops(gradient, stops) {
  for (const s of stops) {
    if (s.pos < 0 || s.pos > 1) continue;
    try {
      gradient.addColorStop(s.pos, s.colour);
    } catch {
      // An unknown colour word: leave the stop out.
    }
  }
}

// A canvas fill for one layer in the box (x, y, w, h).
function layerFill(ctx, layer, x, y, w, h) {
  if (layer.type === 'solid') return layer.colour;
  if (layer.type === 'linear') {
    const a = (layer.angle * Math.PI) / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const len = Math.abs(w * dx) + Math.abs(h * dy);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const g = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    let stops = stopOffsets(layer.stops, len);
    if (layer.repeating) stops = repeatStops(stops);
    addStops(g, stops);
    return g;
  }
  const cx = x + layer.centre.x * w;
  const cy = y + layer.centre.y * h;
  const r = Math.max(...[[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => Math.hypot(px - cx, py - cy)));
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  let stops = stopOffsets(layer.stops, r);
  if (layer.repeating) stops = repeatStops(stops);
  addStops(g, stops);
  return g;
}

// Fills the current path with a looks.json body, bottom layer first.
export function fillPaint(ctx, body, x, y, w, h) {
  const layers = parsePaint(body).reverse();
  for (const layer of layers) {
    ctx.fillStyle = layerFill(ctx, layer, x, y, w, h);
    ctx.fill();
  }
}

// --- Drawing helpers ---

function roundedRect(ctx, x, y, w, h, radii) {
  const [tl, tr, br, bl] = (Array.isArray(radii) ? radii : [radii, radii, radii, radii])
    .map((r) => Math.max(0, Math.min(r, w / 2, h / 2)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

// #rrggbb mixed with black: amount 1 keeps the colour, 0 is black.
export function darken(hex, amount) {
  const n = parseInt(hex.slice(1, 7), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * amount));
  return `rgb(${ch.join(', ')})`;
}

// Small seeded random numbers for sparkle and wear, so the same recipe always
// gives the same picture.
function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function text(ctx, value, x, y, { font, colour, align = 'left', baseline = 'alphabetic', halo = null }) {
  ctx.font = font;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (halo) {
    ctx.save();
    ctx.shadowColor = halo;
    ctx.shadowBlur = 6;
    ctx.fillText(value, x, y);
    ctx.fillText(value, x, y);
    ctx.restore();
  }
  ctx.fillText(value, x, y);
}

// --- Drawing one pedal (in pedal units; the caller scales) ---

function drawArt(ctx, look, face) {
  const a = look.accent ?? look.ink;
  const { x, y, w, h } = face;
  const dim = look.illustration ? 0.4 : 1;
  ctx.save();
  ctx.fillStyle = a;
  ctx.strokeStyle = a;
  switch (look.art) {
    case 'racing':
      ctx.globalAlpha = 0.3 * dim;
      ctx.fillRect(x + w * 0.36, y, w * 0.08, h);
      ctx.fillRect(x + w * 0.56, y, w * 0.08, h);
      break;
    case 'pinstripe':
      ctx.globalAlpha = 0.18 * dim;
      for (let px = x; px < x + w; px += 11) ctx.fillRect(px, y, 1, h);
      break;
    case 'diagonal':
      ctx.globalAlpha = 0.35 * dim;
      ctx.lineWidth = w * 0.09;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.1, y + h);
      ctx.lineTo(x + w * 1.05, y + h * 0.2);
      ctx.stroke();
      break;
    case 'halftone':
      for (let py = y + 4; py < y + h * 0.7; py += 9) {
        for (let px = x + 4; px < x + w; px += 9) {
          ctx.globalAlpha = 0.32 * dim * Math.max(0, 1 - ((px - x) / w + (py - y) / h) / 1.2);
          circle(ctx, px, py, 2.6);
          ctx.fill();
        }
      }
      break;
    case 'rings':
    case 'swirl':
    case 'waves': {
      const cy = look.art === 'waves' ? y + h * 1.15 : y + h * 0.37;
      ctx.lineWidth = look.art === 'waves' ? 3 : 2;
      for (let r = 13; r < h * 0.6; r += 13) {
        ctx.globalAlpha = 0.22 * dim * (1 - r / (h * 0.6));
        circle(ctx, x + w / 2, cy, r);
        ctx.stroke();
      }
      break;
    }
    case 'sunburst':
      ctx.globalAlpha = 0.18 * dim;
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const a1 = (i / 24) * Math.PI * 2;
        const a2 = a1 + (7 / 360) * Math.PI * 2;
        const cx = x + w / 2;
        const cy = y + h * 0.32;
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, h * 0.55, a1, a2);
        ctx.closePath();
      }
      ctx.fill();
      break;
    case 'star': {
      ctx.globalAlpha = 0.2 * dim;
      const cx = x + w / 2;
      const cy = y + h * 0.32;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 38 : 95;
        const ang = (Math.PI / 5) * i - Math.PI / 2;
        ctx.lineTo(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'bolt': {
      ctx.globalAlpha = 0.22 * dim;
      const pts = [[58, 0], [20, 52], [46, 52], [30, 100], [80, 40], [53, 40], [72, 0]];
      ctx.beginPath();
      for (const [px, py] of pts) ctx.lineTo(x + w * 0.1 + (w * 0.8 * px) / 100, y + h * 0.08 + (h * 0.84 * py) / 100);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'checker':
      ctx.globalAlpha = 0.35 * dim;
      for (let py = y + h * 0.64; py < y + h; py += 9) {
        for (let px = x; px < x + w; px += 9) {
          if ((Math.round((px - x) / 9) + Math.round((py - y) / 9)) % 2 === 0) ctx.fillRect(px, py, 9, 9);
        }
      }
      break;
    case 'flames':
    case 'synthwave':
      ctx.globalAlpha = 0.3 * dim;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      for (let i = 0; i <= 8; i++) {
        const px = x + (w * i) / 8;
        ctx.quadraticCurveTo(px - w / 16, y + h * (i % 2 ? 0.62 : 0.78), px, y + h * (i % 2 ? 0.8 : 0.66));
      }
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();
      break;
    default:
      break;
  }
  ctx.restore();
}

function drawFinish(ctx, look, face, rand) {
  const { x, y, w, h } = face;
  ctx.save();
  const finish = look.finish ?? 'gloss';
  if (finish === 'gloss') {
    const g = ctx.createLinearGradient(x, y, x + w * 0.5, y + h);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    g.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.05, y + h);
    ctx.lineTo(x + w * 0.2, y + h);
    ctx.lineTo(x + w * 0.85, y);
    ctx.lineTo(x + w * 0.7, y);
    ctx.closePath();
    ctx.fill();
  } else if (finish === 'brushed') {
    for (let py = y; py < y + h; py += 2) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
      ctx.fillRect(x, py, w, 1);
    }
  } else if (finish === 'sparkle') {
    for (let i = 0; i < (w * h) / 90; i++) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.15 + rand() * 0.5})`;
      ctx.fillRect(x + rand() * w, y + rand() * h, 1.4, 1.4);
    }
  } else if (finish === 'hammer' || finish === 'crinkle' || finish === 'relic') {
    const n = finish === 'relic' ? 24 : (w * h) / 160;
    for (let i = 0; i < n; i++) {
      const r = finish === 'relic' ? 4 + rand() * 12 : 2 + rand() * 4;
      ctx.fillStyle = finish === 'relic' ? 'rgba(220, 220, 210, 0.16)' : rand() < 0.5 ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.12)';
      circle(ctx, x + rand() * w, y + rand() * h, r);
      ctx.fill();
    }
  } else {
    // matte and anodized: a soft shade from top to bottom.
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, finish === 'anodized' ? 'rgba(255, 255, 255, 0.3)' : 'rgba(255, 255, 255, 0.06)');
    g.addColorStop(0.3, 'rgba(255, 255, 255, 0)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  // The room light across the top of every enclosure.
  const g = ctx.createLinearGradient(x, y, x + w * 0.17, y + h);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  g.addColorStop(0.08, 'rgba(255, 255, 255, 0.16)');
  g.addColorStop(0.26, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawScrews(ctx, look, face) {
  if (look.shape === 'round' || look.shape === 'head') return;
  const rack = look.shape === 'rack';
  const { x, y, w, h } = face;
  const spots = rack
    ? [[x + 10, y + 18], [x + w - 10, y + 18], [x + 10, y + h - 18], [x + w - 10, y + h - 18]]
    : [[x + 10, y + 10], [x + w - 10, y + 10], [x + 10, y + h - 10], [x + w - 10, y + h - 10]];
  for (const [sx, sy] of spots) {
    if (rack) {
      ctx.fillStyle = '#0b0b0b';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 5, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    const g = ctx.createRadialGradient(sx - 1, sy - 1, 0, sx, sy, 4.6);
    g.addColorStop(0, '#f2f4f5');
    g.addColorStop(0.6, '#a9afb4');
    g.addColorStop(1, '#5d646a');
    ctx.fillStyle = g;
    circle(ctx, sx, sy, 4.4);
    ctx.fill();
    ctx.strokeStyle = '#1f2326';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx - 2.5, sy);
    ctx.lineTo(sx + 2.5, sy);
    ctx.stroke();
  }
}

function drawLed(ctx, x, y, on) {
  ctx.save();
  circle(ctx, x, y, 9);
  ctx.fillStyle = '#c4c9cd';
  ctx.fill();
  if (on) {
    ctx.shadowColor = '#ff3b24';
    ctx.shadowBlur = 18;
  }
  const g = ctx.createRadialGradient(x - 1.5, y - 2, 0, x, y, 6);
  g.addColorStop(0, on ? '#fff2ee' : '#8a2a22');
  g.addColorStop(0.35, on ? '#ff3b24' : '#4a1410');
  g.addColorStop(1, on ? '#ff3b24' : '#4a1410');
  ctx.fillStyle = g;
  circle(ctx, x, y, 6);
  ctx.fill();
  ctx.restore();
}

function drawStomp(ctx, cx, cy) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 10;
  circle(ctx, cx, cy + 2, 22);
  ctx.fillStyle = '#8d949a';
  ctx.fill();
  ctx.restore();
  circle(ctx, cx, cy, 22);
  ctx.fillStyle = '#b4babf';
  ctx.fill();
  circle(ctx, cx, cy + 3, 17);
  ctx.fillStyle = '#5d646a';
  ctx.fill();
  const g = ctx.createRadialGradient(cx - 4, cy - 6, 0, cx, cy - 2, 17);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.22, '#dfe3e6');
  g.addColorStop(0.58, '#9aa1a6');
  g.addColorStop(1, '#5d646a');
  circle(ctx, cx, cy - 2, 17);
  ctx.fillStyle = g;
  ctx.fill();
}

// One knob, switch, selector or fader with its name and value under it.
function drawControl(ctx, knob, look, halo) {
  const { param, value, x, y, w, dial } = knob;
  const cx = x + w / 2;
  const cy = y + dial / 2;
  const position = knobPosition(param, value);
  const isList = param.type === 'list';
  const caps = KNOB_CAPS[look.knob] ?? KNOB_CAPS.black;
  const k = dial / 50;

  ctx.save();
  if (look.knob === 'slider' && !isList) {
    // Fader: tick marks, a slot, and a cap at the value's height.
    ctx.fillStyle = look.ink;
    ctx.globalAlpha = 0.8;
    for (let ty = y + 2; ty < y + dial - 2; ty += 10) {
      ctx.fillRect(cx - 13, ty, 4, 1);
      ctx.fillRect(cx + 9, ty, 4, 1);
    }
    ctx.globalAlpha = 1;
    roundedRect(ctx, cx - 3, y + 3, 6, dial - 6, 3);
    ctx.fillStyle = '#0b0b0b';
    ctx.fill();
    const capY = y + dial - 3 - 12 - position * (dial - 18);
    const g = ctx.createLinearGradient(0, capY, 0, capY + 12);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, '#c4c9cd');
    g.addColorStop(0.48, '#2a2a2a');
    g.addColorStop(0.52, '#2a2a2a');
    g.addColorStop(0.55, '#c4c9cd');
    g.addColorStop(1, '#8d949a');
    roundedRect(ctx, cx - 11, capY, 22, 12, 2);
    ctx.fillStyle = g;
    ctx.fill();
  } else if (isList && param.values.length <= 3) {
    // Toggle: a nut with a bat lever leaning left, up or right.
    const ny = cy + 12 * k;
    circle(ctx, cx, ny, 10 * k);
    const g = ctx.createRadialGradient(cx, ny, 0, cx, ny, 10 * k);
    g.addColorStop(0, '#2a2a2a');
    g.addColorStop(0.35, '#eef1f2');
    g.addColorStop(0.7, '#9aa1a6');
    g.addColorStop(1, '#5d646a');
    ctx.fillStyle = g;
    ctx.fill();
    const tilt = (((position * 2 - 1) * 32) * Math.PI) / 180;
    ctx.translate(cx, ny);
    ctx.rotate(tilt);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 5;
    roundedRect(ctx, -2.5 * k, -24 * k, 5 * k, 24 * k, [3, 3, 1, 1]);
    const lever = ctx.createLinearGradient(-2.5 * k, 0, 2.5 * k, 0);
    lever.addColorStop(0, '#7d848a');
    lever.addColorStop(0.5, '#f8f9fa');
    lever.addColorStop(1, '#7d848a');
    ctx.fillStyle = lever;
    ctx.fill();
  } else {
    // Scale: 11 ticks from 7 o'clock to 5 o'clock.
    ctx.strokeStyle = look.ink;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      const a = ((-135 + i * 27 - 90) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 21 * k, cy + Math.sin(a) * 21 * k);
      ctx.lineTo(cx + Math.cos(a) * 24 * k, cy + Math.sin(a) * 24 * k);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const angle = (knobAngle(position) * Math.PI) / 180;
    if (isList) {
      // Selector: a "chicken head" pointer cap.
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 4;
      ctx.shadowOffsetY = 7;
      ctx.beginPath();
      ctx.ellipse(0, 0, 11 * k, 20 * k, 0, 0, Math.PI * 2);
      const g = ctx.createLinearGradient(-11 * k, 0, 11 * k, 0);
      g.addColorStop(0, '#050505');
      g.addColorStop(0.45, '#3a3a3a');
      g.addColorStop(1, '#0a0a0a');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#f5f1e8';
      ctx.fillRect(-1.5 * k, -19 * k, 3 * k, 12 * k);
    } else {
      // Knob: its side (skirt), knurled cap, centre, light from the top left.
      const r = 17 * k;
      const top = cy - 3 * k;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 9;
      ctx.shadowOffsetX = 4;
      ctx.shadowOffsetY = 9;
      circle(ctx, cx, top + 4 * k, r);
      ctx.fillStyle = caps.skirt;
      ctx.fill();
      ctx.restore();
      circle(ctx, cx, top, r);
      ctx.fillStyle = caps.knurlB;
      ctx.fill();
      ctx.strokeStyle = caps.knurlA;
      ctx.lineWidth = 2.5 * k;
      ctx.setLineDash?.([1.5 * k, 1.5 * k]);
      circle(ctx, cx, top, r - 2 * k);
      ctx.stroke();
      ctx.setLineDash?.([]);
      circle(ctx, cx, top, r * 0.6);
      ctx.fillStyle = caps.center;
      ctx.fill();
      if (caps.ring) {
        ctx.strokeStyle = caps.ring;
        ctx.lineWidth = 2;
        circle(ctx, cx, top, r - 1);
        ctx.stroke();
      }
      const light = ctx.createRadialGradient(cx - r * 0.36, top - r * 0.48, 0, cx, top, r);
      light.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
      light.addColorStop(0.32, 'rgba(255, 255, 255, 0.1)');
      light.addColorStop(0.58, 'rgba(255, 255, 255, 0)');
      circle(ctx, cx, top, r);
      ctx.fillStyle = light;
      ctx.fill();
      ctx.strokeStyle = caps.pointer;
      ctx.lineWidth = 3 * k;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(angle) * r * 0.25, top - Math.cos(angle) * r * 0.25);
      ctx.lineTo(cx + Math.sin(angle) * r * 0.88, top - Math.cos(angle) * r * 0.88);
      ctx.stroke();
    }
  }
  ctx.restore();

  const fader = look.knob === 'slider' && !isList;
  const small = look.shape === 'eq' || fader;
  const name = param.name;
  const nameSize = small ? 10 : name.length > 6 ? 10.5 : 12.5;
  const shown = formatValue(param, value);
  const valueSize = fader ? 12.5 : shown.length > 6 ? 11.5 : 15;
  // Smaller type for a label that would run into the next knob.
  const fit = (t, size, weight) => {
    let s = size;
    ctx.font = fontString({ size: s, weight });
    while (s > 7 && ctx.measureText(t).width > w - 2) {
      s -= 0.5;
      ctx.font = fontString({ size: s, weight });
    }
    return ctx.font;
  };
  text(ctx, name, cx, y + dial + 13, { font: fit(name, nameSize, '700'), colour: look.ink, align: 'center', halo });
  text(ctx, shown, cx, y + dial + 29, { font: fit(shown, valueSize, '800'), colour: look.ink, align: 'center', halo });
}

function drawPlate(ctx, box) {
  const { look, plate, parts, slot } = box;
  const p = parts.plate;
  const decal = look.decal ?? 'panel';
  const lineH = Math.round(plate.size * 1.15);
  // The plate hugs the name, as on the page (but never wider than the face).
  ctx.font = plate.font;
  const nameW = Math.max(...plate.lines.map((l) => ctx.measureText(l).width));
  let w = Math.min(p.w, Math.max(nameW, 70) + 24);
  let x = p.x + (p.w - w) / 2;
  if (decal === 'stripe') {
    x = p.x - PAD_X;
    w = p.w + 2 * PAD_X;
  }
  const bg = look.plate ?? 'rgba(0, 0, 0, 0.26)';
  const ink = look.plate ? plateInk(look.plate) : look.ink;
  let colour = ink;
  if (decal === 'outline' || decal === 'script') {
    colour = look.ink;
    ctx.strokeStyle = look.ink;
    ctx.lineWidth = 2;
    if (decal === 'outline') {
      roundedRect(ctx, x, p.y, w, p.h, 6);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(x, p.y + p.h);
      ctx.lineTo(x + w, p.y + p.h);
      ctx.stroke();
    }
  } else {
    roundedRect(ctx, x, p.y, w, p.h, decal === 'badge' ? p.h / 2 : decal === 'stripe' ? 0 : 6);
    ctx.fillStyle = bg;
    ctx.fill();
    if (decal === 'badge') {
      ctx.strokeStyle = '#d9dde0';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  plate.lines.forEach((line, i) => {
    text(ctx, line, p.x + p.w / 2, p.y + 6 + lineH * (i + 1) - 3, { font: plate.font, colour, align: 'center' });
  });
  text(ctx, slot.category, p.x + p.w / 2, p.y + p.h - 7, {
    font: fontString({ size: 11, weight: '600' }), colour, align: 'center',
  });
}

function drawExtras(ctx, box) {
  const { parts } = box;
  if (parts.reels) {
    const r = parts.reels;
    roundedRect(ctx, r.x, r.y, r.w, r.h, 8);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fill();
    for (const fx of [0.25, 0.75]) {
      const cx = r.x + r.w * fx;
      const cy = r.y + r.h / 2;
      for (const [rad, col] of [[21, '#3b2f1e'], [20, '#b9ab8a'], [9, '#2b2b2b'], [7, '#e9e9e9'], [4, '#1b1b1b']]) {
        circle(ctx, cx, cy, rad);
        ctx.fillStyle = col;
        ctx.fill();
      }
    }
  }
  if (parts.vents) {
    const v = parts.vents;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    for (let x = v.x; x < v.x + v.w; x += 20) ctx.fillRect(x, v.y, Math.min(16, v.x + v.w - x), v.h);
  }
  if (parts.keys) {
    const k = parts.keys;
    ctx.fillStyle = '#f7f5ee';
    ctx.fillRect(k.x, k.y, k.w, k.h);
    ctx.fillStyle = '#2a2a2a';
    for (let x = k.x + 12; x < k.x + k.w; x += 14) ctx.fillRect(x, k.y, 2, k.h);
    ctx.fillStyle = '#111111';
    for (let x = k.x + 9; x < k.x + k.w - 4; x += 28) ctx.fillRect(x, k.y, 7, k.h * 0.58);
  }
  if (parts.tread) {
    const t = parts.tread;
    roundedRect(ctx, t.x - 4, t.y + 2, t.w + 8, t.h - 14, [12, 12, 8, 8]);
    ctx.fillStyle = '#101010';
    ctx.fill();
    ctx.strokeStyle = '#a3aab0';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#2c2c2c';
    for (let y = t.y + 10; y < t.y + t.h - 16; y += 10) ctx.fillRect(t.x + 2, y, t.w - 4, 4);
    roundedRect(ctx, t.x + t.w * 0.1, t.y + t.h - 8, t.w * 0.8, 8, 4);
    ctx.fillStyle = '#b8bec3';
    ctx.fill();
  }
}

// Draws a pedal with its top left at (0, 0), in pedal units.
export function drawPedal(ctx, box, { illustration = null } = {}) {
  const { look, face, slot, width, height } = box;
  const head = look.shape === 'head';
  const radii = RADII[look.shape] ?? RADII.stomp;
  const base = baseColour(look.body);
  const rand = seeded(`${slot.effectId}:${slot.name}`);

  // Jacks on the sides.
  if (!head) {
    for (const jx of [-10, width]) {
      const g = ctx.createLinearGradient(jx, 0, jx + 10, 0);
      g.addColorStop(0, '#0d0d0d');
      g.addColorStop(0.45, '#4a4a4a');
      g.addColorStop(1, '#1a1a1a');
      ctx.fillStyle = g;
      ctx.fillRect(jx, 64, 10, 26);
    }
  }

  // Shadow on the board, then the enclosure's front wall.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetX = 8;
  ctx.shadowOffsetY = 22;
  roundedRect(ctx, 0, 8, width, height, head ? 10 : radii);
  ctx.fillStyle = head ? '#000000' : darken(base, 0.3);
  ctx.fill();
  ctx.restore();
  if (!head) {
    roundedRect(ctx, 0, 6, width, height, radii);
    ctx.fillStyle = darken(base, 0.55);
    ctx.fill();
  }

  if (head) {
    // Tolex box, handle and metal corners.
    roundedRect(ctx, width / 2 - 55, -12, 110, 18, [9, 9, 3, 3]);
    ctx.fillStyle = '#1a1a1a';
    ctx.fill();
    roundedRect(ctx, 0, 0, width, height, 10);
    ctx.fillStyle = look.frame ?? '#161616';
    ctx.fill();
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.1)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = g;
    ctx.fill();
    for (const [cx, cy] of [[0, 0], [width, 0], [0, height], [width, height]]) {
      circle(ctx, cx, cy, 13);
      ctx.fillStyle = '#c9ced2';
      ctx.save();
      roundedRect(ctx, -3, -3, width + 6, height + 6, 12);
      ctx.clip();
      circle(ctx, cx, cy, 13);
      ctx.fill();
      ctx.restore();
    }
  }

  // The face: body colour, artwork, finish, illustration.
  ctx.save();
  roundedRect(ctx, face.x, face.y, face.w, face.h, radii);
  fillPaint(ctx, look.body, face.x, face.y, face.w, face.h);
  ctx.clip();
  drawArt(ctx, look, face);
  drawFinish(ctx, look, face, rand);
  if (illustration) {
    const size = look.shape === 'mini' ? face.w * 0.92
      : SMALL_DIAL.has(look.shape) ? 150 : Math.min(face.w * 0.88, 190);
    ctx.globalAlpha = 0.58;
    ctx.drawImage(illustration, face.x + (face.w - size) / 2, face.y + face.h * 0.46 - size / 2, size, size);
    ctx.globalAlpha = 1;
  }
  if (look.shape === 'rack') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.fillRect(face.x, face.y, 18, face.h);
    ctx.fillRect(face.x + face.w - 18, face.y, 18, face.h);
  }
  ctx.restore();

  // Bevelled edge: light top left, dark bottom right.
  ctx.save();
  roundedRect(ctx, face.x + 1, face.y + 1, face.w - 2, face.h - 2, radii);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.stroke();
  roundedRect(ctx, face.x + 1.5, face.y + 1.5, face.w - 3, face.h - 4, radii);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (head) {
    roundedRect(ctx, face.x - 4, face.y - 4, face.w + 8, face.h + 8, 6);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.translate(face.x, face.y);
  drawScrews(ctx, look, { x: 0, y: 0, w: face.w, h: face.h });
  const top = box.parts.top;
  text(ctx, String(box.number ?? ''), top.x + 6, top.y + TOP_ROW / 2, {
    font: fontString({ size: 20, weight: '800' }), colour: look.ink, baseline: 'middle',
  });
  drawLed(ctx, top.x + top.w - 12, top.y + TOP_ROW / 2, !slot.off);
  drawExtras(ctx, box);
  const halo = illustration ? base : null;
  for (const knob of box.knobs) drawControl(ctx, knob, look, halo);
  drawPlate(ctx, box);
  const stomp = box.parts.stomp;
  drawStomp(ctx, face.w / 2, stomp.y + stomp.h / 2);
  ctx.restore();

  if (slot.off) {
    // Off: the pedal a little dimmer, as on the page.
    roundedRect(ctx, face.x, face.y, face.w, face.h, radii);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fill();
  }
}

// A patch cable from one pedal's out jack (right) to the next one's in jack.
function drawCable(ctx, from, to, scale) {
  const y1 = from.y + 77 * scale;
  const y2 = to.y + 77 * scale;
  const x1 = from.x + from.box.width * scale + 4 * scale;
  const x2 = to.x - 4 * scale;
  const sag = 46 * scale;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 6 * scale;
  ctx.shadowOffsetY = 6 * scale;
  ctx.strokeStyle = '#141517';
  ctx.lineWidth = 6 * scale;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  // It hangs below the lower of the two jacks, so pedals of different heights
  // still get a loop rather than a straight line.
  const low = Math.max(y1, y2) + sag;
  ctx.bezierCurveTo(x1 + 10 * scale, low, x2 - 10 * scale, low, x2, y2);
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  for (const [px, py] of [[x1 - 2 * scale, y1], [x2 - 10 * scale, y2]]) {
    const g = ctx.createLinearGradient(px, 0, px + 12 * scale, 0);
    g.addColorStop(0, '#7d848a');
    g.addColorStop(0.45, '#f4f6f7');
    g.addColorStop(1, '#8d949a');
    ctx.fillStyle = g;
    ctx.fillRect(px, py - 8 * scale, 12 * scale, 16 * scale);
  }
  ctx.restore();
}

// --- The whole image ---

function drawBackground(ctx, w, h) {
  ctx.fillStyle = GLASS.bg;
  ctx.fillRect(0, 0, w, h);
  for (const glow of GLASS.glow) {
    const r = glow.r * w;
    const g = ctx.createRadialGradient(glow.x * w, glow.y * h, 0, glow.x * w, glow.y * h, r);
    g.addColorStop(0, glow.colour);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

// Draws the image. ctx: a 2D context of a canvas layout.width x layout.height
// (times pixelRatio). illustrations: Map of illustration name -> drawable image.
export function drawRecipeImage(ctx, layout, { illustrations = new Map(), pixelRatio = 1 } = {}) {
  ctx.save();
  ctx.scale(pixelRatio, pixelRatio);
  drawBackground(ctx, layout.width, layout.height);

  const { kicker, title, subtitle, board, share, brand } = layout;
  text(ctx, kicker.text, kicker.x, kicker.y, { font: kicker.font, colour: GLASS.accent });
  title.lines.forEach((line, i) => text(ctx, line, title.x, title.y + i * title.lineHeight, { font: title.font, colour: GLASS.text }));
  text(ctx, subtitle.text, subtitle.x, subtitle.y, { font: subtitle.font, colour: GLASS.muted });

  // The frosted glass board.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 70;
  ctx.shadowOffsetY = 40;
  roundedRect(ctx, board.x, board.y, board.w, board.h, board.radius);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundedRect(ctx, board.x + 0.5, board.y + 0.5, board.w - 1, board.h - 1, board.radius);
  const rim = ctx.createLinearGradient(0, board.y, 0, board.y + board.h);
  rim.addColorStop(0, 'rgba(255, 255, 255, 0.4)');
  rim.addColorStop(0.2, 'rgba(255, 255, 255, 0.12)');
  rim.addColorStop(1, 'rgba(255, 255, 255, 0.05)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  if (layout.pedals) {
    const { scale, rows } = layout.pedals;
    for (const row of rows) {
      for (const item of row.items) {
        ctx.save();
        ctx.translate(item.x, item.y);
        ctx.scale(scale, scale);
        drawPedal(ctx, item.box, { illustration: illustrations.get(item.box.look.illustration) ?? null });
        ctx.restore();
      }
      for (let i = 0; i + 1 < row.items.length; i++) drawCable(ctx, row.items[i], row.items[i + 1], scale);
    }
  }

  if (share.lines.length) {
    text(ctx, share.label.text, share.label.x, share.label.y, { font: share.label.font, colour: GLASS.text });
    share.lines.forEach((line, i) => text(ctx, line, share.x, share.y + i * share.lineHeight, { font: share.font, colour: GLASS.link }));
  }
  text(ctx, brand.text, brand.x, brand.y, { font: brand.font, colour: GLASS.muted });
  ctx.restore();
}
