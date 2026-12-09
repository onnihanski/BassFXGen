// Setlist cue sheet (#127): the songs in order with their patch, chain and
// note, as text (with every knob, for keying in by hand) and as a tall PNG
// laid out for a dark stage. Pure: layout takes a measure(text, font)
// function, and drawing takes a canvas 2D context, so both can be tested.

import { formatValue } from './generator.js';
import { songTitle } from './setlist.js';
import { wrapText, fontString } from './recipe-image.js';

export const CUE_WIDTH = 1080;
const MARGIN = 64;
const COLOURS = { bg: '#0b0c0e', ink: '#f3f3f3', muted: '#9aa0a8', accent: '#ffd400', rule: '#2b2f36' };
const FONTS = {
  title: fontString({ size: 56, weight: '800' }),
  meta: fontString({ size: 26 }),
  num: fontString({ size: 44, weight: '800' }),
  song: fontString({ size: 44, weight: '800' }),
  patch: fontString({ size: 26, weight: '600' }),
  chain: fontString({ size: 24 }),
  note: fontString({ size: 30 }),
};

function countSongs(n) {
  return `${n} ${n === 1 ? 'song' : 'songs'}`;
}

// "Patch 023" when the setlist was loaded into the pedal (#128), else ''.
export function patchLabel(item) {
  return Number.isInteger(item.patch) ? `Patch ${String(item.patch).padStart(3, '0')}` : '';
}

function patchLine(item) {
  const name = item.recipe.patchName || item.name;
  return `${patchLabel(item) || 'Patch'}: ${name}`;
}

function chainLine(item) {
  return item.recipe.slots.map((s) => `${s.name}${s.off ? ' (off)' : ''}`).join(' → ');
}

// Plain text for "Copy as text": every knob, so the set can be keyed in by hand.
export function cueSheetText(setlist, effectsById, pedal) {
  const lines = [`${setlist.name}: ${pedal.name} setlist, ${countSongs(setlist.items.length)}`];
  setlist.items.forEach((item, i) => {
    lines.push('', `${i + 1}. ${songTitle(item)}`);
    const level = item.recipe.level !== undefined ? ` · level ${item.recipe.level}` : '';
    lines.push(`   ${patchLine(item)}${level}`);
    item.recipe.slots.forEach((slot) => {
      const effect = effectsById.get(slot.effectId);
      const knobs = effect ? effect.params.map((p) => `${p.name} ${formatValue(p, slot.values[p.name])}`).join(' · ') : '';
      lines.push(`   - ${slot.name}${slot.off ? ' (off)' : ''}: ${knobs}`);
    });
    if (item.note) lines.push(`   Note: ${item.note.replace(/\n/g, ' ')}`);
  });
  return lines.join('\n');
}

// The image as a list of text runs and rules: { width, height, ops }.
// op: { kind: 'text', text, x, y, font, colour } or { kind: 'rule', y }.
export function layoutCueSheet(setlist, pedal, measure) {
  const ops = [];
  const inner = CUE_WIDTH - 2 * MARGIN;
  let y = MARGIN;
  const text = (t, x, font, colour, lineHeight, maxWidth = inner - (x - MARGIN)) => {
    for (const line of wrapText(t, maxWidth, (s) => measure(s, font))) {
      y += lineHeight;
      ops.push({ kind: 'text', text: line, x, y, font, colour });
    }
  };
  text(setlist.name, MARGIN, FONTS.title, COLOURS.ink, 62);
  y += 8;
  text(`Zoom ${pedal.name} · ${countSongs(setlist.items.length)}`, MARGIN, FONTS.meta, COLOURS.muted, 34);
  y += 24;
  const indent = MARGIN + 84;
  setlist.items.forEach((item, i) => {
    ops.push({ kind: 'rule', y });
    y += 12;
    ops.push({ kind: 'text', text: String(i + 1), x: MARGIN, y: y + 48, font: FONTS.num, colour: COLOURS.accent });
    text(songTitle(item), indent, FONTS.song, COLOURS.ink, 52);
    y += 4;
    text(patchLine(item), indent, FONTS.patch, COLOURS.accent, 34);
    text(chainLine(item), indent, FONTS.chain, COLOURS.muted, 32);
    if (item.note) {
      y += 6;
      text(item.note.replace(/\n/g, ' '), indent, FONTS.note, COLOURS.ink, 38);
    }
    y += 22;
  });
  return { width: CUE_WIDTH, height: Math.ceil(y + MARGIN), ops };
}

export function drawCueSheet(ctx, layout, pixelRatio = 1) {
  ctx.save();
  ctx.scale(pixelRatio, pixelRatio);
  ctx.fillStyle = COLOURS.bg;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.textBaseline = 'alphabetic';
  for (const op of layout.ops) {
    if (op.kind === 'rule') {
      ctx.fillStyle = COLOURS.rule;
      ctx.fillRect(MARGIN, op.y, layout.width - 2 * MARGIN, 2);
    } else {
      ctx.font = op.font;
      ctx.fillStyle = op.colour;
      ctx.fillText(op.text, op.x, op.y);
    }
  }
  ctx.restore();
}

export function cueFileName(setlist, pedal) {
  const slug = setlist.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${pedal.id}-${slug || 'setlist'}-cue-sheet.png`;
}
