import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TABS, DEFAULT_TAB, normaliseTab, tabForKey } from '../js/tabs.js';

test('four tabs, Create first and the default', () => {
  assert.deepEqual(TABS, ['create', 'discover', 'saved', 'pedal']);
  assert.equal(DEFAULT_TAB, 'create');
});

test('unknown or missing stored tabs fall back to Create', () => {
  assert.equal(normaliseTab('saved'), 'saved');
  assert.equal(normaliseTab(null), 'create');
  assert.equal(normaliseTab('settings'), 'create');
});

test('arrow keys wrap round; Home and End go to the ends', () => {
  assert.equal(tabForKey('create', 'ArrowRight'), 'discover');
  assert.equal(tabForKey('pedal', 'ArrowRight'), 'create');
  assert.equal(tabForKey('create', 'ArrowLeft'), 'pedal');
  assert.equal(tabForKey('saved', 'Home'), 'create');
  assert.equal(tabForKey('discover', 'End'), 'pedal');
  assert.equal(tabForKey('saved', 'Enter'), null);
});
