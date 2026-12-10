// Copies a tagged release of the msplus-kit library into vendor/msplus-kit/,
// where the app imports it with relative paths (no build step, works offline).
//
//   node scripts/vendor-kit.mjs v0.2.0            from github.com/onnihanski/msplus-kit
//   node scripts/vendor-kit.mjs v0.2.0 ../msplus-kit   from a local clone
//
// Copies src/ (without the Node-only src/node.js), data/, LICENSE and NOTICE.md,
// replacing what was there, and writes vendor/msplus-kit/VERSION.json with the
// tag, commit and a hash of every file. tests/vendor.test.js checks the copy
// was not edited by hand: change the library, tag it, and run this again.
// Afterwards add any new file to precache.json (tests/precache.test.js says which).

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const REPO = 'https://github.com/onnihanski/msplus-kit.git';
const ROOT = new URL('..', import.meta.url).pathname;
const DEST = join(ROOT, 'vendor/msplus-kit');
const SKIP = new Set(['src/node.js']);

const [tag, source = REPO] = process.argv.slice(2);
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) {
  console.error('Give a release tag, e.g. node scripts/vendor-kit.mjs v0.2.0');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'msplus-kit-'));
try {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  git('-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', tag, source, work);
  const commit = execFileSync('git', ['-C', work, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  rmSync(DEST, { recursive: true, force: true });
  for (const part of ['src', 'data', 'LICENSE', 'NOTICE.md']) {
    cpSync(join(work, part), join(DEST, part), {
      recursive: true,
      filter: (from) => !SKIP.has(from.slice(work.length + 1).replaceAll('\\', '/')),
    });
  }

  const files = {};
  for (const file of walk(DEST).sort()) {
    files[file] = createHash('sha256').update(readFileSync(join(DEST, file))).digest('hex').slice(0, 16);
  }
  const version = { library: 'msplus-kit', tag, commit, files };
  writeFileSync(join(DEST, 'VERSION.json'), `${JSON.stringify(version, null, 2)}\n`);
  console.log(`vendor/msplus-kit is now ${tag} (${commit.slice(0, 7)}), ${Object.keys(files).length} files.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

// Paths under DEST, with '/' separators.
function walk(dir, prefix = '') {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(path).isDirectory() ? walk(path, rel) : [rel];
  });
}

if (!existsSync(join(DEST, 'src/index.js'))) process.exit(1);
