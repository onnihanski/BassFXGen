// Community gallery page (community.html, #70–#72): lists the shared patches
// from data/community-patches.json, filters them, opens one in the app, and
// shows likes and comments. The logic lives in js/community.js.

import { PEDALS } from './pedals.js';
import {
  GISCUS, filterPatches, effectsInGallery, decodeGalleryLink, issueUrl, submitUrl, appUrl,
} from './community.js';

const els = {
  pedal: document.getElementById('filter-pedal'),
  genre: document.getElementById('filter-genre'),
  effect: document.getElementById('filter-effect'),
  text: document.getElementById('filter-text'),
  sort: document.getElementById('sort'),
  filters: document.getElementById('filters'),
  count: document.getElementById('count'),
  patches: document.getElementById('patches'),
  status: document.getElementById('status'),
  submit: document.getElementById('submit-link'),
};

const effectsByPedal = {};   // pedal id -> Map(effect id -> effect)
const styleNames = { genres: new Map(), playingStyles: new Map(), tones: new Map() };
let patches = [];            // gallery patches, each with .decoded = { pedal, recipe } | { error }

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href, text, className) {
  const a = el('a', className, text);
  a.href = href;
  return a;
}

async function loadJson(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function load() {
  const [gallery] = await Promise.all([
    loadJson('data/community-patches.json'),
    ...Object.values(PEDALS).map(async (pedal) => {
      const [{ effects }, styles] = await Promise.all([
        loadJson(pedal.effectsPath),
        pedal.stylesPath ? loadJson(pedal.stylesPath) : null,
      ]);
      effectsByPedal[pedal.id] = new Map(effects.map((e) => [e.id, e]));
      for (const kind of Object.keys(styleNames)) {
        for (const s of styles?.[kind] ?? []) if (!styleNames[kind].has(s.id)) styleNames[kind].set(s.id, s.label);
      }
    }),
  ]);
  patches = gallery.patches.map((p) => ({ ...p, decoded: decodeGalleryLink(p.link, PEDALS, effectsByPedal) }));
}

// --- Filters ---

function fillGenres() {
  const used = new Set(patches.map((p) => p.genre).filter(Boolean));
  for (const [id, label] of styleNames.genres) {
    if (used.has(id)) els.genre.append(new Option(label, id));
  }
}

// The effect menu lists what the shown pedal's patches use, most used first.
function fillEffects() {
  const keep = els.effect.value;
  els.effect.replaceChildren(new Option('All effects', ''));
  for (const { id, count } of effectsInGallery(patches, els.pedal.value)) {
    const shown = els.pedal.value ? [effectsByPedal[els.pedal.value]] : Object.values(effectsByPedal);
    const effect = shown.map((byId) => byId?.get(id)).find(Boolean);
    if (!effect) continue;
    els.effect.append(new Option(`${effect.name} (${count})`, id));
  }
  els.effect.value = [...els.effect.options].some((o) => o.value === keep) ? keep : '';
}

function currentFilter() {
  return { pedal: els.pedal.value, genre: els.genre.value, effect: els.effect.value, text: els.text.value };
}

// --- Cards ---

function render() {
  const shown = filterPatches(patches, currentFilter(), els.sort.value);
  els.patches.replaceChildren(...shown.map(card));
  if (!patches.length) {
    els.count.textContent = '';
    els.patches.replaceChildren(emptyState());
  } else {
    els.count.textContent = shown.length === patches.length
      ? `${patches.length} patch${patches.length === 1 ? '' : 'es'}`
      : `${shown.length} of ${patches.length} patches`;
  }
}

function emptyState() {
  const box = el('div', 'patch-empty');
  box.append(
    el('h2', '', 'No patches yet'),
    el('p', '', 'Make a patch in the app, press "Submit to gallery", and yours could be the first one here.'),
    needsNetwork(link(submitUrl(), 'Submit a patch', 'button primary')),
  );
  return box;
}

function card(patch) {
  const article = el('article', 'patch-card');
  article.id = `patch-${patch.id}`;
  const { decoded } = patch;

  const head = el('header', 'patch-head');
  head.append(el('h2', '', patch.title), el('span', `pedal-badge ${patch.pedal}`, PEDALS[patch.pedal]?.name ?? patch.pedal));

  const meta = el('p', 'patch-meta');
  meta.append('by ', link(`https://github.com/${encodeURIComponent(patch.author)}`, patch.author), ` · ${patch.added}`);

  const tags = el('p', 'patch-tags');
  for (const [kind, id] of [['genres', patch.genre], ['playingStyles', patch.playingStyle], ['tones', patch.tone]]) {
    if (id) tags.append(el('span', 'tag', styleNames[kind].get(id) ?? id));
  }

  article.append(head, meta);
  if (tags.childElementCount) article.append(tags);
  if (patch.description) article.append(el('p', 'patch-description', patch.description));
  if (typeof decoded.recipe?.notes === 'string' && decoded.recipe.notes) {
    article.append(el('p', 'patch-description patch-notes', decoded.recipe.notes));
  }
  // Remix credit from a v2 link (#73): "<name> by <nickname>" or "gallery:<id>".
  const basedOn = decoded.recipe?.basedOn;
  if (typeof basedOn === 'string' && basedOn) {
    const line = el('p', 'patch-meta', 'Based on ');
    const id = /^gallery:(\d+)$/.exec(basedOn)?.[1];
    if (id) line.append(link(`#patch-${id}`, `gallery patch ${id}`));
    else line.append(basedOn);
    article.append(line);
  }

  if (decoded.error) {
    article.append(el('p', 'patch-broken', `This patch no longer opens in the app: ${decoded.error}.`));
  } else {
    article.append(chain(decoded.recipe, effectsByPedal[decoded.pedal.id]));
  }

  const actions = el('div', 'patch-actions');
  if (!decoded.error) actions.append(link(appUrl(patch.link, patch), 'Open in app', 'button primary'));
  const like = link(issueUrl(patch.id), `♥ ${patch.likes ?? 0}`, 'button like');
  like.title = 'Like it with a 👍 or ❤️ on its GitHub issue (counted once a day)';
  like.setAttribute('aria-label', `${patch.likes ?? 0} likes. Like it on GitHub`);
  like.target = '_blank';
  like.rel = 'noopener';
  needsNetwork(like);
  const talk = el('button', 'comments-toggle', 'Comments');
  talk.type = 'button';
  talk.setAttribute('aria-expanded', 'false');
  needsNetwork(talk);
  talk.addEventListener('click', () => toggleComments(article, patch, talk));
  actions.append(like, talk);
  article.append(actions);
  return article;
}

function chain(recipe, effectsById) {
  const list = el('ol', 'patch-chain');
  list.setAttribute('aria-label', 'Effect chain');
  for (const slot of recipe.slots) {
    const effect = effectsById.get(slot.effectId);
    const item = el('li', slot.off ? 'off' : '');
    item.dataset.category = effect.category;
    item.append(el('span', 'fx-name', effect.name), el('span', 'fx-cat', slot.off ? `${effect.category} · off` : effect.category));
    item.title = effect.params.map((p) => `${p.name} ${slot.values[p.name]}`).join(' · ');
    list.append(item);
  }
  return list;
}

// Pressed offline, these say "needs a connection" (js/offline.js, #136).
function needsNetwork(element) {
  element.dataset.needsNetwork = '';
  return element;
}

// --- Comments (giscus, #72) ---

function toggleComments(article, patch, button) {
  const open = article.querySelector('.patch-comments');
  if (open) {
    open.remove();
    button.setAttribute('aria-expanded', 'false');
    return;
  }
  // giscus shows one thread per page, so close any other card's comments.
  for (const other of document.querySelectorAll('.patch-comments')) other.remove();
  for (const b of document.querySelectorAll('.comments-toggle')) b.setAttribute('aria-expanded', 'false');

  const box = el('div', 'patch-comments');
  if (GISCUS.categoryId) {
    const frame = el('div', 'giscus');
    const script = document.createElement('script');
    script.src = 'https://giscus.app/client.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    const attrs = {
      repo: GISCUS.repo,
      'repo-id': GISCUS.repoId,
      category: GISCUS.category,
      'category-id': GISCUS.categoryId,
      mapping: 'specific',
      term: `gallery-patch-${patch.id}`,
      strict: '1',
      'reactions-enabled': '1',
      'emit-metadata': '0',
      'input-position': 'top',
      theme: 'dark',
      lang: 'en',
    };
    for (const [key, value] of Object.entries(attrs)) script.setAttribute(`data-${key}`, value);
    box.append(frame, script);
  } else {
    box.append(el('p', 'note', 'Comments for this patch are on its GitHub issue. '));
    box.firstChild.append(link(issueUrl(patch.id), 'Read and write comments'));
  }
  article.append(box);
  button.setAttribute('aria-expanded', 'true');
}

// --- Start ---

function showLinked() {
  const target = /^#patch-\d+$/.test(location.hash) && document.querySelector(location.hash);
  if (!target) return;
  target.classList.add('linked');
  target.scrollIntoView({ block: 'center' });
}

async function start() {
  els.submit.href = submitUrl();
  try {
    await load();
  } catch (error) {
    els.status.textContent = `The gallery could not be loaded: ${error.message}`;
    return;
  }
  fillGenres();
  fillEffects();
  els.filters.addEventListener('submit', (event) => event.preventDefault());
  els.pedal.addEventListener('change', () => { fillEffects(); render(); });
  for (const input of [els.genre, els.effect, els.sort]) input.addEventListener('change', render);
  els.text.addEventListener('input', render);
  render();
  showLinked();
}

start();
