import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TABS, DEFAULT_TAB, TAB_LABELS, normaliseTab, menuIndexForKey, normalisePedalBar } from '../js/tabs.js';

test('four sections in the menu, Create first and the default', () => {
  assert.deepEqual(TABS, ['create', 'tones', 'discover', 'saved']);
  assert.equal(DEFAULT_TAB, 'create');
  for (const tab of TABS) assert.equal(typeof TAB_LABELS[tab], 'string');
});

test('unknown or missing stored sections fall back to Create', () => {
  assert.equal(normaliseTab('saved'), 'saved');
  assert.equal(normaliseTab(null), 'create');
  assert.equal(normaliseTab('settings'), 'create');
});

test('a stored Pedal tab (before #124) opens Create: Pedal is a side bar now', () => {
  assert.equal(normaliseTab('pedal'), 'create');
});

test('menu keys: arrows wrap round, Home and End go to the ends', () => {
  assert.equal(menuIndexForKey(0, 4, 'ArrowDown'), 1);
  assert.equal(menuIndexForKey(3, 4, 'ArrowDown'), 0);
  assert.equal(menuIndexForKey(0, 4, 'ArrowUp'), 3);
  assert.equal(menuIndexForKey(-1, 4, 'ArrowDown'), 0);
  assert.equal(menuIndexForKey(2, 4, 'Home'), 0);
  assert.equal(menuIndexForKey(1, 4, 'End'), 3);
  assert.equal(menuIndexForKey(1, 4, 'Enter'), null);
});

test('the side bar is restored open only when it was saved open', () => {
  assert.equal(normalisePedalBar('open'), true);
  assert.equal(normalisePedalBar('closed'), false);
  assert.equal(normalisePedalBar(null), false);
});
