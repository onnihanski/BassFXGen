// The offline copy (sw.js, #129) stores exactly the files in precache.json.
// A file the app loads but the list forgets works online and breaks only
// offline, at a gig, so these checks keep the list complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const { files } = JSON.parse(readFileSync(join(root, 'precache.json'), 'utf8'));

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? walk(path) : [path];
  });
}

// What the app needs offline: every page, its scripts, styles, data, icons and
// the vendored msplus-kit library.
// Not docs/, data/community/ (read only by the gallery Action) or data/effects.json
// (Zoom's list, read only by the tone scripts and tests).
function appFiles() {
  const pages = readdirSync(root).filter((name) => name.endsWith('.html'));
  const folders = ['js', 'css', 'data', 'icons', 'vendor'].flatMap(walk)
    .filter((path) => !path.startsWith('data/community/') && path !== 'data/effects.json');
  return [...pages, ...folders, 'manifest.webmanifest'];
}

test('precache.json lists every file the app needs offline', () => {
  const missing = appFiles().filter((file) => !files.includes(file));
  assert.deepEqual(missing, [], 'add these to precache.json');
});

test('every file in precache.json exists (one missing file fails the whole install)', () => {
  const gone = files.filter((file) => file !== './' && !existsSync(join(root, file)));
  assert.deepEqual(gone, []);
});

test('precache.json has the start page and no duplicates', () => {
  assert.ok(files.includes('./'));
  assert.ok(files.includes('index.html'));
  assert.equal(new Set(files).size, files.length);
});

test('every page links the manifest and registers the service worker', () => {
  for (const page of readdirSync(root).filter((name) => name.endsWith('.html'))) {
    const html = readFileSync(join(root, page), 'utf8');
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/, page);
    assert.match(html, /<script type="module" src="js\/offline\.js"><\/script>/, page);
  }
});

test('the manifest points at icons that exist', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));
  for (const icon of manifest.icons) assert.ok(existsSync(join(root, icon.src)), icon.src);
});
