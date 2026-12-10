// Community patch gallery (#70, #71, #72): pure helpers, no DOM and no network,
// shared by the gallery page (js/community-page.js) and the GitHub Actions
// scripts in scripts/ that check submissions and build the gallery data.
//
// How a patch gets in:
// 1. A player fills in the "Submit a patch" issue form (.github/ISSUE_TEMPLATE/submit-patch.yml).
// 2. scripts/gallery-submit.mjs reads the issue, checks the share link with
//    js/share-link.js and the chain rules, and writes data/community/patch-<issue>.json
//    on a branch, then opens a pull request. Onni merges the patches he wants.
// 3. scripts/gallery-build.mjs joins the patch files into data/community-patches.json
//    (the file the page reads) and copies likes (issue reactions) into it.
// One file per patch keeps two open submissions from conflicting.

import { linkPedalId, decodeRecipe } from './share-link.js';

export const REPO = 'onnihanski/BassFXGen';
export const REPO_URL = `https://github.com/${REPO}`;
export const SUBMIT_TEMPLATE = 'submit-patch.yml';
export const SUBMISSION_LABEL = 'patch-submission';
export const IN_GALLERY_LABEL = 'in-gallery';

// Comments under each patch (giscus, GitHub Discussions, category "Patch comments").
export const GISCUS = {
  repo: REPO,
  repoId: 'R_kgDOWLdkWA',
  category: 'Patch comments',
  categoryId: 'DIC_kwDOWLdkWM4DNCkr',
};

// The headings of the issue form, as GitHub writes them into the issue body.
// Keep in step with .github/ISSUE_TEMPLATE/submit-patch.yml (a test checks).
export const FORM_LABELS = {
  link: 'Share link',
  title: 'Patch name',
  genre: 'Genre',
  playingStyle: 'Playing style',
  tone: 'Tone',
  description: 'About this patch',
  permission: 'Permission',
};

export const LIMITS = { title: 40, description: 600 };
export const NO_CHOICE = 'None';      // dropdown answer for "no playing style / tone"
export const OTHER_GENRE = 'Other';   // dropdown answer for a genre the app doesn't list

// Reactions that count as a like on a submission issue.
export const LIKE_REACTIONS = ['+1', 'heart'];

// --- Issue form body ---

// GitHub writes an issue form as "### <label>\n\n<answer>" blocks, with
// "_No response_" for an empty optional field. Returns { label: answer | null }.
export function parseIssueForm(body) {
  const fields = {};
  const text = String(body ?? '').replace(/\r\n/g, '\n');
  const blocks = text.split(/^### /m).slice(1);
  for (const block of blocks) {
    const newline = block.indexOf('\n');
    const label = (newline === -1 ? block : block.slice(0, newline)).trim();
    const answer = newline === -1 ? '' : block.slice(newline + 1).trim();
    fields[label] = answer === '' || answer === '_No response_' ? null : answer;
  }
  return fields;
}

// The recipe part of a pasted share link: a whole address, or the part after '#'.
// Returns e.g. "v1/b2four/..." or null if the text holds no recipe link.
export function extractLink(text) {
  const match = /(?:^|#|\s)(v\d+\/[a-z0-9]+\/[^\s#<>"'`)]*)/.exec(String(text ?? '').trim());
  return match ? match[1].replace(/[.,;]+$/, '') : null;
}

// The effect ids in a link, in chain order, without checking them.
export function linkEffectIds(link) {
  return String(link ?? '').replace(/^#/, '').split('/').slice(2)
    .map((part) => /^~?([a-z0-9-]+):/.exec(part)?.[1])
    .filter(Boolean);
}

// Decodes a gallery link with the effect data of its pedal.
// pedals: { id: pedal profile }, effectsByPedal: { id: Map(effect id -> effect) }.
// Returns { pedal, recipe } or { error }.
export function decodeGalleryLink(link, pedals, effectsByPedal) {
  const hash = `#${String(link ?? '').replace(/^#/, '')}`;
  const pedalId = linkPedalId(hash);
  if (pedalId === null) return { error: 'that is not a share link from the app' };
  const pedal = pedals[pedalId];
  const effectsById = effectsByPedal[pedalId];
  if (!pedal || !effectsById) return { error: `it is for a pedal the app doesn't know (${pedalId})` };
  const { recipe, error } = decodeRecipe(hash, effectsById, pedal);
  if (error) return { error };
  return { pedal, recipe };
}

// --- Checking a submission ---

// Plain one-line or multi-line text: no control characters, trimmed, capped.
export function cleanText(text, max, { multiline = false } = {}) {
  let out = String(text ?? '').replace(/\r\n/g, '\n');
  out = multiline
    ? out.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    : out.replace(/\s+/g, ' ');
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}

// The id of a style option from the dropdown answer (its label), or '' for none.
// styleSets: the styles.json of each pedal, so labels from both pedals are known.
function styleId(answer, kind, styleSets) {
  if (answer === null || answer === NO_CHOICE || answer === OTHER_GENRE) return '';
  for (const styles of styleSets) {
    const found = styles?.[kind]?.find((s) => s.label === answer || s.id === answer);
    if (found) return found.id;
  }
  return null;
}

// Every genre / playing style / tone label of the given style sets, in order, once.
export function styleLabels(styleSets, kind) {
  const labels = [];
  for (const styles of styleSets) {
    for (const s of styles?.[kind] ?? []) if (!labels.includes(s.label)) labels.push(s.label);
  }
  return labels;
}

// Builds a gallery patch from a submission issue.
// issue: { number, body, user: { login }, created_at }
// data: { pedals, effectsByPedal, styleSets }
// Returns { patch } or { errors: [sentence, ...] } for the reply on the issue.
export function buildPatch(issue, data) {
  const fields = parseIssueForm(issue.body);
  const errors = [];

  const rawLink = fields[FORM_LABELS.link];
  const link = extractLink(rawLink);
  let decoded = null;
  if (!rawLink) {
    errors.push('The share link is missing. In the app, press "Copy share link" and paste it in.');
  } else if (!link) {
    errors.push('The share link is not one the app makes. In the app, press "Copy share link" and paste the whole address.');
  } else {
    decoded = decodeGalleryLink(link, data.pedals, data.effectsByPedal);
    if (decoded.error) errors.push(`The share link can't be opened: ${decoded.error}.`);
  }

  const title = cleanText(fields[FORM_LABELS.title], LIMITS.title)
    || cleanText(decoded?.recipe?.patchName, LIMITS.title);
  if (!title) errors.push('The patch needs a name.');

  const style = {};
  for (const [key, kind] of [['genre', 'genres'], ['playingStyle', 'playingStyles'], ['tone', 'tones']]) {
    const answer = fields[FORM_LABELS[key]];
    const id = styleId(answer, kind, data.styleSets);
    if (id === null) errors.push(`The ${FORM_LABELS[key].toLowerCase()} "${answer}" is not one of the form's choices.`);
    style[key] = id ?? '';
  }

  const permission = fields[FORM_LABELS.permission] ?? '';
  if (!/- \[x\]/i.test(permission)) {
    errors.push('Please tick the permission box, so the patch can be published in the gallery.');
  }

  if (errors.length) return { errors };

  const patch = {
    id: issue.number,
    title,
    pedal: decoded.pedal.id,
    link,
    genre: style.genre,
    playingStyle: style.playingStyle,
    tone: style.tone,
    description: cleanText(fields[FORM_LABELS.description], LIMITS.description, { multiline: true }),
    author: String(issue.user?.login ?? ''),
    added: String(issue.created_at ?? '').slice(0, 10),
  };
  return { patch };
}

// --- The gallery data the page reads (data/community-patches.json) ---

// Joins the patch files into the gallery, newest first, keeping the likes
// already counted (patch files never hold likes).
export function buildGallery(patches, previous = null) {
  const likes = new Map((previous?.patches ?? []).map((p) => [p.id, p.likes ?? 0]));
  return {
    notes: [
      'Made by scripts/gallery-build.mjs from data/community/*.json. Do not edit by hand.',
      'likes = thumbs-up and heart reactions on the submission issue, copied nightly.',
    ],
    patches: [...patches]
      .sort((a, b) => b.id - a.id)
      .map((p) => ({ ...p, likes: likes.get(p.id) ?? 0 })),
  };
}

// Like count from an issue's reaction summary (GitHub's issue.reactions).
export function likesFromReactions(reactions) {
  return LIKE_REACTIONS.reduce((sum, key) => sum + (Number(reactions?.[key]) || 0), 0);
}

// Sets new like counts ({ id: count }; ids not in it keep theirs).
// Returns { gallery, changed }.
export function applyLikes(gallery, counts) {
  let changed = false;
  const patches = gallery.patches.map((p) => {
    if (!(p.id in counts) || counts[p.id] === p.likes) return p;
    changed = true;
    return { ...p, likes: counts[p.id] };
  });
  return { gallery: { ...gallery, patches }, changed };
}

// --- The gallery page ---

export const SORTS = {
  newest: (a, b) => b.id - a.id,
  liked: (a, b) => (b.likes ?? 0) - (a.likes ?? 0) || b.id - a.id,
  name: (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || b.id - a.id,
};

// filter: { pedal, genre, effect, text } ('' = any). Returns a new sorted list.
export function filterPatches(patches, filter = {}, sort = 'newest') {
  const text = String(filter.text ?? '').trim().toLowerCase();
  const list = patches.filter((p) => (!filter.pedal || p.pedal === filter.pedal)
    && (!filter.genre || p.genre === filter.genre)
    && (!filter.effect || linkEffectIds(p.link).includes(filter.effect))
    && (!text || [p.title, p.description, p.author].some((s) => String(s ?? '').toLowerCase().includes(text))));
  return list.sort(SORTS[sort] ?? SORTS.newest);
}

// The effects used in the gallery, most used first: [{ id, count }].
export function effectsInGallery(patches, pedal = '') {
  const counts = new Map();
  for (const p of patches) {
    if (pedal && p.pedal !== pedal) continue;
    for (const id of new Set(linkEffectIds(p.link))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

// --- Links ---

export function issueUrl(id) {
  return `${REPO_URL}/issues/${id}`;
}

// The "Submit a patch" form with the link and name already filled in.
export function submitUrl({ link = '', title = '' } = {}) {
  const params = new URLSearchParams({ template: SUBMIT_TEMPLATE });
  if (title) params.set('title', `Patch: ${title}`);
  if (link) params.set('link', link);
  if (title) params.set('name', title);
  return `${REPO_URL}/issues/new?${params}`;
}

// Opens a gallery patch in the app (the page next to the gallery). The app reads
// ?gallery=<id>&by=<login> once (readGalleryParams), so an edit there is credited
// as "based on gallery patch <id>" (markRemix in js/share-link.js).
export function appUrl(link, patch = null) {
  const params = new URLSearchParams();
  if (Number.isInteger(patch?.id)) params.set('gallery', String(patch.id));
  if (patch?.author) params.set('by', patch.author);
  const query = params.size ? `?${params}` : '';
  return `index.html${query}#${String(link).replace(/^#/, '')}`;
}

// The gallery patch a page address came from: { galleryId, author } or null.
export function readGalleryParams(search) {
  const params = new URLSearchParams(search);
  const id = params.get('gallery');
  if (!id || !/^\d{1,9}$/.test(id)) return null;
  return { galleryId: Number(id), author: params.get('by') ?? '' };
}

// The page address without the gallery parameters.
export function withoutGalleryParams(search) {
  const params = new URLSearchParams(search);
  params.delete('gallery');
  params.delete('by');
  return params.size ? `?${params}` : '';
}

export const SITE_URL = 'https://onnihanski.github.io/BassFXGen/';

// A patch's own place on the gallery page.
export function galleryUrl(id) {
  return `${SITE_URL}community.html#patch-${id}`;
}

// The name of an effect in the effect menu. byIdMaps: Map(effect id -> effect) of each
// pedal shown. A shared id can carry a different name on another pedal (the MS-60B+
// says BASS OVERDRIVE where the B2 says BASS OVER DRIVE), so every name is given,
// e.g. "BASS OVER DRIVE / BASS OVERDRIVE". null if no shown pedal has the effect.
export function effectMenuName(id, byIdMaps) {
  const names = [...new Set(byIdMaps.map((byId) => byId?.get(id)?.name).filter(Boolean))];
  return names.length ? names.join(' / ') : null;
}
