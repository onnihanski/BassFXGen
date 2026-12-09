// Offline UI (#136): things that need the network are marked, so pressing
// them offline says "needs a connection" (js/offline.js) instead of failing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('gallery submit, likes and comments are marked data-needs-network', () => {
  assert.match(read('index.html'), /id="submit-gallery" data-needs-network/);
  assert.match(read('community.html'), /id="submit-link"[^>]*data-needs-network/);
  const page = read('js/community-page.js');
  assert.match(page, /needsNetwork\(like\)/);
  assert.match(page, /needsNetwork\(talk\)/);
  assert.match(page, /needsNetwork\(link\(submitUrl\(\)/);
});

test('saving a favourite asks for persistent storage', () => {
  assert.match(read('js/main.js'), /askPersistentStorage\(\);/);
  assert.match(read('js/librarian-ui.js'), /askPersistentStorage\(\);/);
});
