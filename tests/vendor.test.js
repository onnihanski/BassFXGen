// vendor/msplus-kit is a copy of a tagged msplus-kit release, made by
// scripts/vendor-kit.mjs. It must not be edited here: a change goes into the
// library first, gets a tag, and is copied in again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { RHYTHM_PATTERNS, MIN_BPM, MAX_BPM } from '../js/practice-tempo.js';

const DEST = new URL('../vendor/msplus-kit/', import.meta.url);
const version = JSON.parse(readFileSync(new URL('VERSION.json', DEST), 'utf8'));

function walk(dir, prefix = '') {
  return readdirSync(new URL(dir, DEST)).flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(new URL(rel, DEST)).isDirectory() ? walk(`${rel}/`, rel) : [rel];
  });
}

test('the vendored library is an unedited copy of a tagged release', () => {
  assert.equal(version.library, 'msplus-kit');
  assert.match(version.tag, /^v\d+\.\d+\.\d+$/);
  assert.match(version.commit, /^[0-9a-f]{40}$/);
  const files = walk('').filter((f) => f !== 'VERSION.json').sort();
  assert.deepEqual(files, Object.keys(version.files).sort(), 'files added or removed: run scripts/vendor-kit.mjs');
  for (const file of files) {
    const hash = createHash('sha256').update(readFileSync(new URL(file, DEST))).digest('hex').slice(0, 16);
    assert.equal(hash, version.files[file], `${file} was edited here: change msplus-kit instead`);
  }
});

test('the vendored library has no Node-only files (it runs in the browser)', () => {
  assert.ok(!Object.keys(version.files).includes('src/node.js'));
});

test('practice hints use the pedal\'s rhythm patterns as the library lists them', () => {
  const rhythms = JSON.parse(readFileSync(new URL('data/b2four/rhythms.json', DEST), 'utf8'));
  assert.deepEqual(RHYTHM_PATTERNS, rhythms.patterns);
  assert.deepEqual([MIN_BPM, MAX_BPM], [rhythms.minBpm, rhythms.maxBpm]);
});

test('the vendored Signalsmith Stretch is the unedited npm release, with its licence (#186)', () => {
  const dir = new URL('../vendor/signalsmith-stretch/', import.meta.url);
  const info = JSON.parse(readFileSync(new URL('VERSION.json', dir), 'utf8'));
  assert.equal(info.license, 'MIT');
  assert.deepEqual(readdirSync(dir).filter((f) => f !== 'VERSION.json').sort(), Object.keys(info.files).sort());
  for (const [file, sha256] of Object.entries(info.files)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(file, dir))).digest('hex'), sha256, file);
  }
});
