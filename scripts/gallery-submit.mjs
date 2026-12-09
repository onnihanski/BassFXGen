// Checks a "Submit a patch" issue and turns it into a gallery pull request (#70).
// Run by .github/workflows/gallery-submit.yml in two steps:
//   node scripts/gallery-submit.mjs check    reads the issue, writes data/community/patch-<n>.json
//   node scripts/gallery-submit.mjs report   opens the pull request and answers on the issue
// Between them the workflow runs the tests and pushes the branch.
// The issue text is only ever read as data here; it never reaches a shell.

import { writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import {
  REPO, SUBMISSION_LABEL, buildPatch, galleryUrl, linkEffectIds,
} from '../js/community.js';
import { PATCH_DIR, loadAppData, patchFileName, readJson } from './data.mjs';
import { github } from './github.mjs';

const NEEDS_FIX = 'needs-fix';
const resultFile = `${process.env.RUNNER_TEMP ?? '/tmp'}/gallery-submit.json`;

function output(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  for (const [key, value] of Object.entries(values)) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

function check() {
  const { issue } = readJson(process.env.GITHUB_EVENT_PATH);
  const labels = (issue.labels ?? []).map((l) => l.name);
  if (!labels.includes(SUBMISSION_LABEL) || issue.state !== 'open' || issue.pull_request) {
    writeFileSync(resultFile, JSON.stringify({ skip: true }));
    output({ result: 'skip' });
    console.log('Not an open patch submission; nothing to do.');
    return;
  }
  const data = loadAppData();
  const { patch, errors } = buildPatch(issue, data);
  if (errors) {
    writeFileSync(resultFile, JSON.stringify({ issue: issue.number, errors }));
    output({ result: 'invalid' });
    console.log(`Issue #${issue.number} needs fixing:\n- ${errors.join('\n- ')}`);
    return;
  }
  const file = `data/community/${patchFileName(patch.id)}`;
  writeFileSync(new URL(patchFileName(patch.id), PATCH_DIR), `${JSON.stringify(patch, null, 2)}\n`);
  const effects = linkEffectIds(patch.link).map((id) => data.effectsByPedal[patch.pedal].get(id).name);
  const pedalName = data.pedals[patch.pedal].name;
  writeFileSync(resultFile, JSON.stringify({ issue: issue.number, patch, file, effects, pedalName }));
  output({ result: 'ok', file, branch: `gallery/patch-${patch.id}` });
  console.log(`Issue #${issue.number}: "${patch.title}" is fine, wrote ${file}.`);
}

async function report() {
  if (!existsSync(resultFile)) return;
  const result = JSON.parse(readFileSync(resultFile, 'utf8'));
  if (result.skip) return;
  const api = github(process.env.GITHUB_TOKEN);
  const [owner] = REPO.split('/');
  const repo = `/repos/${process.env.GITHUB_REPOSITORY ?? REPO}`;
  const comment = (body) => api('POST', `${repo}/issues/${result.issue}/comments`, { body });
  const label = async (add) => {
    try {
      if (add) await api('POST', `${repo}/issues/${result.issue}/labels`, { labels: [NEEDS_FIX] });
      else await api('DELETE', `${repo}/issues/${result.issue}/labels/${NEEDS_FIX}`);
    } catch {
      // Removing a label the issue doesn't have fails; that's fine.
    }
  };

  if (result.errors) {
    await comment([
      "Thanks! The patch can't go to the gallery yet:",
      '',
      ...result.errors.map((e) => `- ${e}`),
      '',
      'Edit this issue (the ··· menu at the top right, then **Edit**) to fix it, and the check runs again.',
    ].join('\n'));
    await label(true);
    return;
  }

  if (process.env.TESTS !== 'success' || process.env.PUSH !== 'success') {
    await comment('Thanks! The link works, but a later check failed, so the maintainer will take a look.');
    return;
  }

  const { patch, effects, pedalName } = result;
  const branch = `gallery/patch-${patch.id}`;
  const open = await api('GET', `${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  let pr = open[0];
  if (!pr) {
    pr = await api('POST', `${repo}/pulls`, {
      title: `Gallery: ${patch.title}`,
      head: branch,
      base: 'main',
      body: [
        `Adds **${patch.title}** (${pedalName}) by ${patch.author} from #${patch.id} to the community gallery.`,
        '',
        `Chain: ${effects.join(' → ')}`,
        '',
        `Try it before merging: ${new URL(`index.html#${patch.link}`, 'https://onnihanski.github.io/BassFXGen/')}`,
        '',
        'The submission was checked with js/share-link.js, the chain rules and `npm test`.',
        'After merging, the gallery data is rebuilt and the issue is closed with a link to the patch.',
      ].join('\n'),
      maintainer_can_modify: true,
    });
  }
  await comment([
    `Thanks! The link works: **${patch.title}** for the ${pedalName}, ${effects.join(' → ')}.`,
    '',
    `It's waiting for review in #${pr.number}. Once it's merged it shows up at ${galleryUrl(patch.id)}.`,
    'Editing this issue updates the patch until then.',
  ].join('\n'));
  await label(false);
}

const step = process.argv[2];
if (step === 'check') check();
else if (step === 'report') await report();
else {
  console.error('usage: node scripts/gallery-submit.mjs check|report');
  process.exit(2);
}
