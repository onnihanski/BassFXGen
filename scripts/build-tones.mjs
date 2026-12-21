// Makes data/tone-library.json from the tones that passed review, and updates
// the status column and progress line in BACKLOG.md. node scripts/build-tones.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reviewPassed } from '../js/tone-library.js';
import { ROOT, loadTones } from './tone-files.mjs';

const KEYS = ['id', 'kind', 'name', 'goal', 'status', 'patchName', 'note', 'references', 'sources', 'claims',
  'slots', 'overflow', 'play', 'myBass', 'tooMuddy', 'tooThin'];

export function libraryText(tones) {
  const lines = tones.filter((t) => reviewPassed(t.review))
    .map((t) => JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, t[k]]))));
  return `{\n  "note": "Made by scripts/build-tones.mjs from tones/*.json. Do not edit by hand.",\n  "pedal": "b2four",\n  "tones": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

export function statusOf(tone) {
  if (!tone) return 'todo';
  if (reviewPassed(tone.review)) {
    const s = tone.review.scores;
    return `${tone.status === 'TESTED' ? 'tested' : 'passed, UNTESTED'} (${s.accuracy}/${s.specificity}/${s.usefulness})`;
  }
  return tone.review?.result === 'BLOCKED' ? `BLOCKED: ${tone.review.reason}` : 'in progress';
}

export function backlogText(text, tones) {
  const byId = new Map(tones.map((t) => [t.id, t]));
  // A finished tone's own goal replaces the first idea in the list.
  const rows = text.replace(/^(\| \d+ \| ([a-z0-9-]+) \| [^|]* \|) ([^|]*) \| [^|]* \|$/gm,
    (_, start, id, goal) => `${start} ${byId.get(id)?.goal ?? goal} | ${statusOf(byId.get(id))} |`);
  const done = (kind) => tones.filter((t) => t.kind === kind && reviewPassed(t.review)).length;
  return rows.replace(/(<!-- progress -->\n)[\s\S]*?(<!-- \/progress -->)/,
    `$1**Passed so far: ${done('genre')} of 15 genres, ${done('use-case')} of 30 use cases.** Scores are accuracy/specificity/usefulness.\n$2`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tones = loadTones().map((t) => t.tone);
  const backlog = join(ROOT, 'BACKLOG.md');
  writeFileSync(join(ROOT, 'data/tone-library.json'), libraryText(tones));
  writeFileSync(backlog, backlogText(readFileSync(backlog, 'utf8'), tones));
  console.log(`${tones.filter((t) => reviewPassed(t.review)).length} of ${tones.length} tones are in the app.`);
}
