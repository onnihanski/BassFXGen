import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom, formatValue } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';
import { lookFor } from '../js/pedal.js';
import { illustrationSvg } from '../js/pedal-art.js';
import {
  IMAGE_WIDTH, IMAGE_HEIGHT, wrapText, parsePaint, stopOffsets, imageTitle, imageSubtitle, imageFileName,
  pedalBox, fitBoard, layoutRecipeImage, drawRecipeImage, plateLines,
} from '../js/recipe-image.js';

function json(path) {
  return JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
}
function load(path) {
  return new Map(json(path).effects.map((e) => [e.id, e]));
}
const looks = json('data/looks.json');
const b2 = { pedal: PEDALS.b2four, byId: load('vendor/msplus-kit/data/b2four/effects.json') };
const g2 = { pedal: PEDALS.g2four, byId: load('vendor/msplus-kit/data/g2four/effects.json') };

// Text width without a browser: a fixed width per character, from the px size in the font.
function measure(text, font = '400 10px sans-serif') {
  const size = Number(/([\d.]+)px/.exec(font)[1]);
  return text.length * size * 0.6;
}

// A canvas 2D context that records what is drawn.
function fakeContext() {
  const calls = { text: [], images: 0 };
  const gradient = { addColorStop(pos) { assert.ok(pos >= 0 && pos <= 1, `stop at ${pos}`); } };
  const ctx = new Proxy({ font: '400 10px sans-serif' }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'fillText') return (t) => calls.text.push(String(t));
      if (key === 'measureText') return (t) => ({ width: measure(t, target.font) });
      if (key === 'drawImage') return () => { calls.images++; };
      if (key === 'createLinearGradient' || key === 'createRadialGradient') {
        return (...args) => {
          assert.ok(args.every(Number.isFinite), `${key}(${args})`);
          return gradient;
        };
      }
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx, calls };
}

const LINK = 'https://onnihanski.github.io/BassFXGen/#v1/b2four/n=FUZZ%20WALL/l=80/glam-compressor:50,5,50,50/bass-graphic-eq:0,0,0,0,0,0,0,50/tape-echo:1000,1,50,50';

function layoutFor(p, recipe, link = LINK) {
  return layoutRecipeImage({
    recipe, pedal: p.pedal, effectsById: p.byId, lookFor: (id) => lookFor(id, looks), link, measure,
  });
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

test('wrapText keeps every character and no line is too wide', () => {
  const m = (t) => t.length * 10;
  const lines = wrapText(LINK, 300, m);
  assert.equal(lines.join(''), LINK);
  for (const line of lines) assert.ok(m(line) <= 300, line);
  // Words break between words.
  assert.deepEqual(wrapText('warm round tone', 100, m), ['warm round', 'tone']);
});

test('parsePaint reads every enclosure colour in looks.json', () => {
  for (const [id, look] of Object.entries(looks.looks)) {
    const layers = parsePaint(look.body);
    assert.ok(layers.length >= 1, id);
    for (const layer of layers) {
      if (layer.type === 'solid') assert.match(layer.colour, /^#[0-9a-f]{6}$/i, `${id}: ${look.body}`);
      else assert.ok(layer.stops.length >= 2, `${id}: ${look.body}`);
    }
  }
});

test('gradient stops fill in like CSS', () => {
  const [plain] = parsePaint('linear-gradient(160deg, #2b2b2b, #111111)');
  assert.equal(plain.angle, 160);
  assert.deepEqual(stopOffsets(plain.stops, 100).map((s) => s.pos), [0, 1]);
  const [hard] = parsePaint('linear-gradient(90deg, #2d5f8a 50%, #24506f 50%)');
  assert.deepEqual(stopOffsets(hard.stops, 100).map((s) => s.pos), [0.5, 0.5]);
  const [stripes] = parsePaint('repeating-linear-gradient(90deg, #2c2c54 0 18px, #3d3d75 18px 36px)');
  assert.equal(stripes.repeating, true);
  assert.deepEqual(stopOffsets(stripes.stops, 360).map((s) => s.pos), [0, 0.05, 0.05, 0.1]);
  const [noAngle] = parsePaint('linear-gradient(#c9ccce, #9da2a6)');
  assert.equal(noAngle.angle, 180);
  const [round] = parsePaint('radial-gradient(circle at 30% 20%, #ffffff, #000000 70%)');
  assert.deepEqual(round.centre, { x: 0.3, y: 0.2 });
  assert.deepEqual(stopOffsets(round.stops, 100).map((s) => s.pos), [0, 0.7]);
  const layers = parsePaint('repeating-linear-gradient(45deg, #111111 0 4px, #222222 4px 8px), #333333');
  assert.deepEqual(layers.map((l) => l.type), ['linear', 'solid']);
});

test('the title is the patch name, then a typed name, then the style', () => {
  const recipe = { slots: [], seed: 1 };
  assert.equal(imageTitle({ ...recipe, patchName: 'SLAP', style: { label: 'Funk' } }, b2.pedal, 'Mine'), 'SLAP');
  assert.equal(imageTitle({ ...recipe, style: { label: 'Funk' } }, b2.pedal, 'Mine'), 'Mine');
  assert.equal(imageTitle({ ...recipe, style: { label: 'Funk' } }, b2.pedal), 'Funk');
  assert.equal(imageTitle(recipe, g2.pedal), 'G2 Four recipe');
  assert.equal(imageFileName('Funk / Slap!', b2.pedal), 'b2four-funk-slap.png');
  assert.equal(imageFileName('***', b2.pedal), 'b2four-recipe.png');
  assert.match(imageSubtitle({ slots: [{}], seed: 42, level: 80 }, b2.pedal), /^Zoom B2 Four · 1 effect · seed 42 · level 80$/);
});

test('every pedal fits its own parts and knobs', () => {
  for (const p of [b2, g2]) {
    for (const effect of p.byId.values()) {
      const look = lookFor(effect.id, looks);
      const slot = { effectId: effect.id, name: effect.name, category: effect.category, values: {} };
      const box = pedalBox(slot, effect, look, measure);
      assert.equal(box.knobs.length, effect.params.length);
      const inside = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= box.face.w + 0.01 && r.y + r.h <= box.face.h + 0.01;
      const parts = Object.entries(box.parts);
      for (const [name, r] of parts) assert.ok(inside(r), `${effect.id} ${name}`);
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          assert.ok(!overlaps(parts[i][1], parts[j][1]), `${effect.id}: ${parts[i][0]} and ${parts[j][0]}`);
        }
      }
      for (const k of box.knobs) assert.ok(k.x >= 0 && k.x + k.w <= box.face.w, effect.id);
      for (const line of box.plate.lines) assert.ok(measure(line, box.plate.font) <= box.parts.plate.w, `${effect.id}: ${line}`);
    }
  }
});

test('plate names split at "+" or a space when they are too long', () => {
  const look = lookFor('dynamic-compressor', looks);
  const { lines } = plateLines('PHASER+DISTORTION', look, 100, measure);
  assert.deepEqual(lines, ['PHASER+', 'DISTORTION']);
});

test('fitBoard puts pedals side by side without overlap, inside the area', () => {
  const area = { x: 0, y: 0, w: 900, h: 700 };
  const box = (width, height) => ({ width, height });
  const fit = fitBoard([box(176, 290), box(350, 300), box(176, 290), box(200, 440), box(268, 290)], area);
  assert.ok(fit);
  const all = fit.rows.flatMap((r) => r.items.map((i) => ({ x: i.x, y: i.y, w: i.box.width * fit.scale, h: i.box.height * fit.scale })));
  for (const r of all) assert.ok(r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= 900.01 && r.y + r.h <= 700.01);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(!overlaps(all[i], all[j]));
  // An evened-out last row: no single pedal left alone under four.
  assert.ok(fit.rows.at(-1).items.length >= 2);
  assert.equal(fitBoard([box(176, 290)], { x: 0, y: 0, w: 10, h: 10 }), null);
});

test('random recipes on both pedals fit the image with every knob drawn', () => {
  for (const p of [b2, g2]) {
    for (let seed = 1; seed <= 40; seed++) {
      const recipe = generateRandom([...p.byId.values()], seed, { pedal: p.pedal, includePedal: true });
      const layout = layoutFor(p, recipe);
      assert.equal(layout.width, IMAGE_WIDTH);
      assert.equal(layout.height, IMAGE_HEIGHT);
      assert.ok(layout.pedals, `${p.pedal.id} seed ${seed} does not fit`);
      // Big enough to read: knob values at least 15 x scale px on a 1080 px wide image.
      // Six or seven G2 pedals with tall shapes are the tightest fit.
      const minScale = p === b2 ? 0.75 : 0.6;
      assert.ok(layout.pedals.scale >= minScale, `${p.pedal.id} seed ${seed}: scale ${layout.pedals.scale}`);
      const items = layout.pedals.rows.flatMap((r) => r.items);
      assert.equal(items.length, recipe.slots.length);
      const { board } = layout;
      for (const item of items) {
        assert.ok(item.x >= board.x && item.x + item.box.width * layout.pedals.scale <= board.x + board.w, 'inside the board');
        assert.ok(item.y >= board.y && item.y + item.box.height * layout.pedals.scale <= board.y + board.h, 'inside the board');
      }
      assert.ok(layout.share.lines.length >= 1 && layout.share.lines.length <= 5);
      assert.ok(layout.share.label.y > board.y + board.h, 'the link is below the board');

      const { ctx, calls } = fakeContext();
      drawRecipeImage(ctx, layout);
      for (const slot of recipe.slots) {
        for (const param of p.byId.get(slot.effectId).params) {
          assert.ok(calls.text.includes(formatValue(param, slot.values[param.name])), `${slot.name} ${param.name}`);
        }
      }
      assert.ok(calls.text.includes(layout.title.lines[0]));
      assert.equal(calls.text.filter((t) => layout.share.lines.includes(t)).length, layout.share.lines.length);
    }
  }
});

test('illustrations are drawn when given, and their SVG only takes a #rrggbb colour', () => {
  const recipe = generateRandom([...b2.byId.values()], 7, { pedal: b2.pedal });
  recipe.slots[0] = { effectId: 'glam-compressor', name: 'GLAM COMPRESSOR', category: 'DYNAMICS', values: { COMP: 1, SHAPE: 1, VOL: 1, DRY: 1 } };
  const layout = layoutFor(b2, recipe);
  const { ctx, calls } = fakeContext();
  drawRecipeImage(ctx, layout, { illustrations: new Map([['diamond', {}]]) });
  assert.equal(calls.images, 1);
  assert.match(illustrationSvg('diamond', '#ff00aa'), /color="#ff00aa"/);
  assert.match(illustrationSvg('diamond', 'red" onload="x'), /color="#ffffff"/);
  assert.equal(illustrationSvg('no-such-drawing', '#ffffff'), null);
});
