// Builds data/community-patches.json, the file the gallery page reads (#70, #71).
//   node scripts/gallery-build.mjs              join data/community/patch-*.json, keep known likes
//   node scripts/gallery-build.mjs --likes      also count likes (reactions on each submission issue)
//   node scripts/gallery-build.mjs --announce   also close the issues of newly added patches
// --likes and --announce need GITHUB_TOKEN. Run by .github/workflows/gallery-build.yml.

import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import {
  REPO, IN_GALLERY_LABEL, buildGallery, applyLikes, likesFromReactions, galleryUrl,
} from '../js/community.js';
import { GALLERY_FILE, readJson, readPatchFiles } from './data.mjs';
import { github } from './github.mjs';

const args = new Set(process.argv.slice(2));
const previous = existsSync(GALLERY_FILE) ? readJson(GALLERY_FILE) : null;
let gallery = buildGallery(readPatchFiles().map((f) => f.patch), previous);

const api = (args.has('--likes') || args.has('--announce')) ? github(process.env.GITHUB_TOKEN) : null;
const repo = `/repos/${process.env.GITHUB_REPOSITORY ?? REPO}`;

if (args.has('--likes')) {
  const counts = {};
  for (const patch of gallery.patches) {
    try {
      const issue = await api('GET', `${repo}/issues/${patch.id}`);
      counts[patch.id] = likesFromReactions(issue.reactions);
    } catch (error) {
      console.warn(`Likes for #${patch.id} not read: ${error.message}`);
    }
  }
  ({ gallery } = applyLikes(gallery, counts));
}

if (args.has('--announce')) {
  const known = new Set((previous?.patches ?? []).map((p) => p.id));
  for (const patch of gallery.patches.filter((p) => !known.has(p.id))) {
    try {
      const issue = await api('GET', `${repo}/issues/${patch.id}`);
      if (issue.labels.some((l) => l.name === IN_GALLERY_LABEL)) continue; // already told
      await api('POST', `${repo}/issues/${patch.id}/comments`, {
        body: `🎉 **${patch.title}** is in the gallery: ${galleryUrl(patch.id)}\n\nA 👍 or ❤️ on this issue counts as a like there.`,
      });
      await api('POST', `${repo}/issues/${patch.id}/labels`, { labels: [IN_GALLERY_LABEL] });
      await api('PATCH', `${repo}/issues/${patch.id}`, { state: 'closed', state_reason: 'completed' });
    } catch (error) {
      console.warn(`Issue #${patch.id} not announced: ${error.message}`);
    }
  }
}

const text = `${JSON.stringify(gallery, null, 2)}\n`;
const old = existsSync(GALLERY_FILE) ? readFileSync(GALLERY_FILE, 'utf8') : '';
if (text !== old) {
  writeFileSync(GALLERY_FILE, text);
  console.log(`Wrote ${gallery.patches.length} patches.`);
} else {
  console.log('No change.');
}
