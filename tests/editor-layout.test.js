import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  FOCUS_ZOOM, fitChain, inspectorColumns, controlKind, sliderSteps, sliderIndex, sliderValue,
  nextSelection, clampSelection,
} from '../js/editor-layout.js';
import { gridOf } from '../js/param-grid.js';

const effects = JSON.parse(readFileSync(new URL('../vendor/msplus-kit/data/b2four/effects.json', import.meta.url))).effects;

const fits = (sizes, zooms, width, height) => {
  const w = sizes.reduce((a, s, i) => a + s.w * zooms[i], 0);
  const h = Math.max(...sizes.map((s, i) => s.h * zooms[i]));
  return w <= width + 0.5 && h <= height + 0.5;
};

test('a chain that fits is drawn at one size, up to the largest', () => {
  const sizes = [{ w: 200, h: 380 }, { w: 200, h: 380 }];
  assert.deepEqual(fitChain(sizes, 2000, 2000, 0), [1.25, 1.25]);
  const z = fitChain(sizes, 360, 1000, 0);
  assert.equal(z[0], z[1]);
  assert.ok(fits(sizes, z, 360, 1000));
});

test('when the chain is tight, the selected pedal keeps the focus size and the rest shrink', () => {
  const sizes = [{ w: 198, h: 380 }, { w: 372, h: 395 }, { w: 322, h: 380 }, { w: 290, h: 380 }, { w: 382, h: 380 }];
  for (let selected = 0; selected < sizes.length; selected++) {
    const z = fitChain(sizes, 900, 400, selected);
    assert.equal(z[selected], FOCUS_ZOOM, `pedal ${selected}`);
    assert.ok(z.every((x, i) => i === selected || x < FOCUS_ZOOM));
    assert.ok(fits(sizes, z, 900, 400), `fits with pedal ${selected}`);
  }
});

test('a short room limits even the selected pedal', () => {
  const sizes = [{ w: 200, h: 400 }, { w: 200, h: 400 }, { w: 200, h: 400 }, { w: 200, h: 400 }];
  const z = fitChain(sizes, 500, 240, 1);
  assert.ok(z[1] <= 0.6);
  assert.ok(fits(sizes, z, 500, 240));
});

test('fitChain handles empty input and no room', () => {
  assert.deepEqual(fitChain([], 100, 100, 0), []);
  assert.deepEqual(fitChain([{ w: 10, h: 10 }], 0, 100, 0), [1]);
});

test('inspector settings go in one row when there is room, otherwise two', () => {
  assert.equal(inspectorColumns(8, 940), 8);
  assert.equal(inspectorColumns(8, 640), 4);
  assert.equal(inspectorColumns(5, 400), 3);
  assert.equal(inspectorColumns(4, 300), 2);
  assert.equal(inspectorColumns(6, 2000, { phone: true }), 1);
  assert.equal(inspectorColumns(1, 50), 1);
});

test('numbers get sliders, short lists buttons, long lists menus', () => {
  assert.equal(controlKind({ type: 'range', min: 0, max: 100 }), 'slider');
  assert.equal(controlKind({ type: 'list', values: ['UP', 'DOWN'] }), 'choice');
  assert.equal(controlKind({ type: 'list', values: ['A', 'B', 'C', 'D'] }), 'choice');
  assert.equal(controlKind({ type: 'list', values: ['A', 'B', 'C', 'D'] }, false), 'select');
  assert.equal(controlKind({ type: 'list', values: ['A', 'B', 'C', 'D', 'E'] }), 'select');
});

test('sliders move along every knob\'s real steps, both ways', () => {
  for (const effect of effects) {
    for (const p of effect.params.filter((x) => x.type === 'range')) {
      const grid = gridOf(p);
      assert.equal(sliderSteps(p), grid.length);
      for (const i of [0, Math.floor(grid.length / 2), grid.length - 1]) {
        assert.equal(sliderIndex(p, sliderValue(p, i)), i, `${effect.id} ${p.name} step ${i}`);
      }
      assert.equal(sliderValue(p, -5), grid[0]);
      assert.equal(sliderValue(p, 1e9), grid[grid.length - 1]);
    }
  }
});

test('arrow keys move the selection round the chain', () => {
  assert.equal(nextSelection(0, 4, 'ArrowRight'), 1);
  assert.equal(nextSelection(3, 4, 'ArrowRight'), 0);
  assert.equal(nextSelection(0, 4, 'ArrowLeft'), 3);
  assert.equal(nextSelection(2, 4, 'Home'), 0);
  assert.equal(nextSelection(1, 4, 'End'), 3);
  assert.equal(nextSelection(1, 4, 'a'), null);
  assert.equal(nextSelection(0, 0, 'ArrowRight'), null);
});

test('the selection stays on a pedal that exists', () => {
  assert.equal(clampSelection(4, 3), 2);
  assert.equal(clampSelection(-1, 3), 0);
  assert.equal(clampSelection(1, 3), 1);
  assert.equal(clampSelection(0, 0), -1);
});
