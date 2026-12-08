import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOOKS, PIECES, COLUMNS, DEFAULT_LOOK, normaliseLook, placement } from '../js/look.js';

test('every look places every part exactly once', () => {
  for (const [id, look] of Object.entries(LOOKS)) {
    const placed = Object.values(look.columns).flat();
    assert.deepEqual([...placed].sort(), [...PIECES].sort(), id);
    for (const column of Object.keys(look.columns)) assert.ok(COLUMNS.includes(column), `${id}: ${column}`);
  }
});

test('index.html has one element for each part', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const piece of PIECES) {
    const count = html.split(`data-piece="${piece}"`).length - 1;
    assert.equal(count, 1, piece);
  }
  for (const column of COLUMNS) assert.ok(html.includes(`data-col="${column}"`), column);
});

test('unknown or missing looks fall back to the default', () => {
  assert.equal(normaliseLook('glass'), 'glass');
  assert.equal(normaliseLook('daw'), 'daw');
  assert.equal(normaliseLook('sidebar'), DEFAULT_LOOK);
  assert.equal(normaliseLook(null), DEFAULT_LOOK);
  assert.equal(normaliseLook('constructor'), DEFAULT_LOOK);
});

test('placement lists the columns in page order', () => {
  const columns = placement('glass').map(([column]) => column);
  assert.deepEqual(columns, COLUMNS);
  assert.deepEqual(placement('nope'), placement(DEFAULT_LOOK));
});
