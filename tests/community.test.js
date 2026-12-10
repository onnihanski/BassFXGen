import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { encodeRecipe } from '../js/share-link.js';
import {
  FORM_LABELS, LIMITS, parseIssueForm, extractLink, linkEffectIds, buildPatch, cleanText,
  buildGallery, applyLikes, likesFromReactions, filterPatches, effectsInGallery, submitUrl,
  appUrl, styleLabels, decodeGalleryLink, readGalleryParams, withoutGalleryParams, effectMenuName,
} from '../js/community.js';
import { loadAppData, readPatchFiles, readJson, GALLERY_FILE } from '../scripts/data.mjs';

const data = loadAppData();
const { pedals, effectsByPedal } = data;

function linkFor(pedalId, seed) {
  const pedal = pedals[pedalId];
  const recipe = generateRandom([...effectsByPedal[pedalId].values()], seed, { pedal });
  return encodeRecipe(recipe, effectsByPedal[pedalId], pedal);
}

// An issue body the way GitHub writes a filled-in issue form.
function formBody(answers) {
  const all = {
    link: `https://onnihanski.github.io/BassFXGen/#${linkFor('b2four', 7)}`,
    title: 'Motown thump',
    genre: 'Soul / Motown',
    playingStyle: 'Fingers',
    tone: 'None',
    description: 'Flatwounds, foam mute.\n\nNeck pickup only.',
    permission: '- [X] I made this patch (or may share it), and it may be published.',
    ...answers,
  };
  return Object.entries(FORM_LABELS)
    .map(([key, label]) => `### ${label}\n\n${all[key] ?? '_No response_'}`)
    .join('\n\n');
}

const issue = (answers, extra = {}) => ({
  number: 81,
  body: formBody(answers),
  user: { login: 'bassplayer' },
  created_at: '2026-12-09T10:00:00Z',
  ...extra,
});

test('parseIssueForm reads every heading and turns "_No response_" into null', () => {
  const fields = parseIssueForm('### Share link\r\n\r\nabc\r\n\r\n### Tone\n\n_No response_\n\n### About this patch\n\nline 1\n\nline 2');
  assert.deepEqual(fields, { 'Share link': 'abc', Tone: null, 'About this patch': 'line 1\n\nline 2' });
  assert.deepEqual(parseIssueForm(''), {});
});

test('extractLink finds the recipe in a whole address, a hash or bare text', () => {
  assert.equal(extractLink('https://x.io/BassFXGen/#v1/b2four/n=A/dynamic-compressor:6,40,1'), 'v1/b2four/n=A/dynamic-compressor:6,40,1');
  assert.equal(extractLink('#v2/g2four/s=4/comp:1,2.'), 'v2/g2four/s=4/comp:1,2');
  assert.equal(extractLink('see <https://x.io/#v1/b2four/a:1>'), 'v1/b2four/a:1');
  assert.equal(extractLink('https://example.com/nothing'), null);
  assert.equal(extractLink(null), null);
});

test('linkEffectIds lists the effects in chain order, off ones too', () => {
  assert.deepEqual(linkEffectIds('v1/b2four/n=X/l=80/dynamic-compressor:6,40,1/~bass-auto-wah:3,2,10'),
    ['dynamic-compressor', 'bass-auto-wah']);
});

test('buildPatch turns a good submission into a gallery patch', () => {
  const { patch, errors } = buildPatch(issue({}), data);
  assert.equal(errors, undefined);
  assert.deepEqual(Object.keys(patch), ['id', 'title', 'pedal', 'link', 'genre', 'playingStyle', 'tone', 'description', 'author', 'added']);
  assert.equal(patch.id, 81);
  assert.equal(patch.pedal, 'b2four');
  assert.equal(patch.link, linkFor('b2four', 7));
  assert.equal(patch.genre, 'soul');
  assert.equal(patch.playingStyle, 'fingers');
  assert.equal(patch.tone, '');
  assert.equal(patch.description, 'Flatwounds, foam mute.\n\nNeck pickup only.');
  assert.equal(patch.author, 'bassplayer');
  assert.equal(patch.added, '2026-12-09');
  assert.ok(!decodeGalleryLink(patch.link, pedals, effectsByPedal).error);
});

test('buildPatch takes G2 Four links and G2-only styles', () => {
  const { patch, errors } = buildPatch(issue({ link: `#${linkFor('g2four', 3)}`, genre: 'Clean', playingStyle: 'Strumming' }), data);
  assert.equal(errors, undefined);
  assert.equal(patch.pedal, 'g2four');
  assert.equal(patch.genre, 'clean');
  assert.equal(patch.playingStyle, 'strumming');
});

test('buildPatch explains what is wrong', () => {
  const errorsOf = (answers) => buildPatch(issue(answers), data).errors ?? [];
  assert.match(errorsOf({ link: null })[0], /missing/);
  assert.match(errorsOf({ link: 'https://example.com' })[0], /not one the app makes/);
  assert.match(errorsOf({ link: '#v1/b2four/no-such-effect:1' })[0], /unknown effect no-such-effect/);
  assert.match(errorsOf({ link: '#v1/zoomx/a:1' })[0], /doesn't know/);
  assert.match(errorsOf({ genre: 'Polka' })[0], /genre "Polka"/);
  assert.match(errorsOf({ permission: '- [ ] I made this patch' })[0], /permission/);
  // The name falls back to the patch name in the link.
  const named = buildPatch(issue({ title: null, link: '#v1/b2four/n=Thump/dynamic-compressor:6,1,40,80' }), data);
  assert.equal(named.patch.title, 'Thump');
  assert.match(errorsOf({ title: null })[0], /needs a name/);
});

test('buildPatch accepts "Other" genre and no answer for the optional dropdowns', () => {
  const { patch } = buildPatch(issue({ genre: 'Other', playingStyle: null, tone: null }), data);
  assert.deepEqual([patch.genre, patch.playingStyle, patch.tone], ['', '', '']);
});

test('cleanText trims, removes control characters and caps the length', () => {
  assert.equal(cleanText('  a\tb\u0007 \n c ', 40), 'a b c');
  assert.equal(cleanText('a\n\n\n\nb\u0000', 40, { multiline: true }), 'a\n\nb');
  const long = cleanText('x'.repeat(100), LIMITS.title);
  assert.equal(long.length, LIMITS.title);
  assert.ok(long.endsWith('…'));
});

test('buildGallery sorts newest first and keeps likes already counted', () => {
  const patches = [{ id: 3, title: 'B' }, { id: 9, title: 'A' }];
  const gallery = buildGallery(patches, { patches: [{ id: 3, likes: 5 }] });
  assert.deepEqual(gallery.patches.map((p) => [p.id, p.likes]), [[9, 0], [3, 5]]);
});

test('likes come from thumbs-up and heart reactions', () => {
  assert.equal(likesFromReactions({ '+1': 2, heart: 3, laugh: 9, total_count: 14 }), 5);
  assert.equal(likesFromReactions(undefined), 0);
  const { gallery, changed } = applyLikes({ patches: [{ id: 1, likes: 0 }, { id: 2, likes: 4 }] }, { 1: 2, 2: 4 });
  assert.equal(changed, true);
  assert.deepEqual(gallery.patches.map((p) => p.likes), [2, 4]);
  assert.equal(applyLikes(gallery, { 1: 2 }).changed, false);
});

test('filterPatches filters by pedal, genre, effect and text, and sorts', () => {
  const patches = [
    { id: 1, title: 'Dub', pedal: 'b2four', genre: 'reggae', likes: 1, author: 'a', link: 'v1/b2four/dynamic-compressor:1,1,1' },
    { id: 2, title: 'Crunch', pedal: 'g2four', genre: 'rock', likes: 7, author: 'b', link: 'v1/g2four/x:1' },
    { id: 3, title: 'clean slap', pedal: 'b2four', genre: 'funk', likes: 7, author: 'c', description: 'Thumb!', link: 'v1/b2four/dynamic-compressor:1,1,1/~bass-auto-wah:1,1,1' },
  ];
  const ids = (list) => list.map((p) => p.id);
  assert.deepEqual(ids(filterPatches(patches)), [3, 2, 1]);
  assert.deepEqual(ids(filterPatches(patches, { pedal: 'b2four' })), [3, 1]);
  assert.deepEqual(ids(filterPatches(patches, { genre: 'rock' })), [2]);
  assert.deepEqual(ids(filterPatches(patches, { effect: 'bass-auto-wah' })), [3]);
  assert.deepEqual(ids(filterPatches(patches, { text: 'thumb' })), [3]);
  assert.deepEqual(ids(filterPatches(patches, {}, 'liked')), [3, 2, 1]);
  assert.deepEqual(ids(filterPatches(patches, {}, 'name')), [3, 2, 1]);
  assert.deepEqual(effectsInGallery(patches, 'b2four'), [{ id: 'dynamic-compressor', count: 2 }, { id: 'bass-auto-wah', count: 1 }]);
});

test('submitUrl fills in the issue form; appUrl opens a patch in the app', () => {
  const url = new URL(submitUrl({ link: 'v1/b2four/a:1', title: 'Thump' }));
  assert.equal(url.pathname, '/onnihanski/BassFXGen/issues/new');
  assert.equal(url.searchParams.get('template'), 'submit-patch.yml');
  assert.equal(url.searchParams.get('link'), 'v1/b2four/a:1');
  assert.equal(url.searchParams.get('name'), 'Thump');
  assert.equal(url.searchParams.get('title'), 'Patch: Thump');
  assert.equal(appUrl('#v1/b2four/a:1'), 'index.html#v1/b2four/a:1');
  assert.equal(appUrl('v2/b2four/a:1', { id: 12, author: 'bass-er' }), 'index.html?gallery=12&by=bass-er#v2/b2four/a:1');
});

test('the app reads which gallery patch it was opened from, once', () => {
  assert.deepEqual(readGalleryParams('?gallery=12&by=bass-er'), { galleryId: 12, author: 'bass-er' });
  assert.deepEqual(readGalleryParams('?gallery=12'), { galleryId: 12, author: '' });
  assert.equal(readGalleryParams('?gallery=12x'), null);
  assert.equal(readGalleryParams(''), null);
  assert.equal(withoutGalleryParams('?gallery=12&by=x'), '');
  assert.equal(withoutGalleryParams('?debug=1&gallery=12&by=x'), '?debug=1');
});

test('the issue form matches the labels and style choices the scripts expect', () => {
  const form = readFileSync(new URL('../.github/ISSUE_TEMPLATE/submit-patch.yml', import.meta.url), 'utf8');
  for (const label of Object.values(FORM_LABELS)) assert.match(form, new RegExp(`label: ${label}\\n`), label);
  // The app's "Submit to gallery" button fills these in by field id.
  assert.match(form, /id: link\n/);
  assert.match(form, /id: name\n/);
  assert.match(form, /labels: \["patch-submission"\]/);
  const options = (id) => {
    const block = form.split(`id: ${id}\n`)[1].split('  - type:')[0];
    return [...block.matchAll(/^ {8}- "(.*)"$/gm)].map((m) => m[1]);
  };
  assert.deepEqual(options('genre'), [...styleLabels(data.styleSets, 'genres'), 'Other']);
  assert.deepEqual(options('playing-style'), ['None', ...styleLabels(data.styleSets, 'playingStyles')]);
  assert.deepEqual(options('tone'), ['None', ...styleLabels(data.styleSets, 'tones')]);
});

test('every gallery patch file is valid and opens in the app', () => {
  for (const { file, patch } of readPatchFiles()) {
    assert.equal(file, `patch-${patch.id}.json`);
    assert.ok(Number.isInteger(patch.id) && patch.id > 0, file);
    assert.ok(patch.title && patch.title.length <= LIMITS.title, file);
    assert.ok((patch.description ?? '').length <= LIMITS.description, file);
    assert.equal(patch.likes, undefined, `${file}: likes live only in community-patches.json`);
    const { pedal, error } = decodeGalleryLink(patch.link, pedals, effectsByPedal);
    assert.equal(error, undefined, `${file}: ${error}`);
    assert.equal(pedal.id, patch.pedal, file);
  }
  for (const patch of readJson(GALLERY_FILE).patches) {
    assert.equal(decodeGalleryLink(patch.link, pedals, effectsByPedal).error, undefined, `gallery #${patch.id}`);
  }
});

test('effect menu names: every pedal\'s name for a shared id, once', () => {
  const map = (name) => new Map([['bass-over-drive', { id: 'bass-over-drive', name }]]);
  const b2 = map('BASS OVER DRIVE');
  const ms = map('BASS OVERDRIVE');
  assert.equal(effectMenuName('bass-over-drive', [b2, new Map(), ms]), 'BASS OVER DRIVE / BASS OVERDRIVE');
  assert.equal(effectMenuName('bass-over-drive', [b2, map('BASS OVER DRIVE')]), 'BASS OVER DRIVE');
  assert.equal(effectMenuName('bass-over-drive', [ms]), 'BASS OVERDRIVE');
  assert.equal(effectMenuName('nope', [b2, undefined]), null);
});
