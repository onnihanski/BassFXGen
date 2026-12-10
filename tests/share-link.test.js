import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { PEDALS } from '../js/pedals.js';
import {
  encodeRecipe, decodeRecipe, linkPedalId, linkKind, creditLine, markRemix, shareText,
  encodeSetlist, decodeSetlist, MAX_SETLIST,
} from '../js/share-link.js';
import { makeFavourite } from '../js/favourites.js';

function load(path) {
  const { effects } = JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
  return new Map(effects.map((e) => [e.id, e]));
}
const b2 = { pedal: PEDALS.b2four, byId: load('vendor/msplus-kit/data/b2four/effects.json') };
const g2 = { pedal: PEDALS.g2four, byId: load('vendor/msplus-kit/data/g2four/effects.json') };

// What the recipe card needs to show the same patch again.
function essence(recipe) {
  return {
    pedal: recipe.pedal,
    seed: recipe.seed,
    patchName: recipe.patchName,
    level: recipe.level,
    notes: recipe.notes,
    author: recipe.author,
    basedOn: recipe.basedOn,
    slots: recipe.slots.map((s) => ({ effectId: s.effectId, values: s.values, off: Boolean(s.off) })),
  };
}

function roundTrip({ pedal, byId }, recipe) {
  const link = encodeRecipe(recipe, byId, pedal);
  const { recipe: back, error } = decodeRecipe(`#${link}`, byId, pedal);
  assert.equal(error, undefined, link);
  return { link, back };
}

test('rolled recipes of both pedals come back the same, seed included', () => {
  for (const p of [b2, g2]) {
    for (let seed = 1; seed <= 200; seed++) {
      const recipe = generateRandom([...p.byId.values()], seed, { pedal: p.pedal, includePedal: true });
      const { back } = roundTrip(p, recipe);
      assert.deepEqual(essence(back), essence(recipe));
      assert.equal(back.edited, undefined);
    }
  }
});

test('order, off switches, patch name and level survive; an edited recipe has no seed', () => {
  const recipe = generateRandom([...b2.byId.values()], 42, { pedal: b2.pedal });
  recipe.slots.reverse(); // reordered by hand: any order is allowed
  recipe.slots[0].off = true;
  recipe.edited = true;
  recipe.seed = null;
  recipe.patchName = 'Fünk / 50% #1';
  recipe.level = 0;
  const { link, back } = roundTrip(b2, recipe);
  assert.deepEqual(essence(back), essence(recipe));
  assert.equal(back.edited, true);
  assert.ok(!link.includes('s='), link);
  assert.ok(/\/~/.test(link), 'off effect is marked');
  assert.ok(back.slots.every((s) => s.locked === false));
});

test('links stay short and use only safe characters', () => {
  let longest = 0;
  for (const p of [b2, g2]) {
    for (let seed = 1; seed <= 300; seed++) {
      const recipe = generateRandom([...p.byId.values()], seed, { pedal: p.pedal, includePedal: true });
      const link = encodeRecipe(recipe, p.byId, p.pedal);
      assert.match(link, /^[A-Za-z0-9\-._~/:,=%]+$/);
      longest = Math.max(longest, link.length);
    }
  }
  assert.ok(longest < 400, `longest link ${longest}`);
});

test('linkPedalId tells a recipe link from any other hash', () => {
  assert.equal(linkPedalId('#v1/g2four/compressor:1,2'), 'g2four');
  assert.equal(linkPedalId('v1/b2four'), 'b2four');
  assert.equal(linkPedalId(''), null);
  assert.equal(linkPedalId('#'), null);
  assert.equal(linkPedalId('#top'), null);
  assert.equal(linkPedalId('#set1/g2four/abc'), 'g2four');
  assert.equal(linkKind('#v2/b2four/x:1'), 'recipe');
  assert.equal(linkKind('#set1/b2four/abc'), 'setlist');
  assert.equal(linkKind('#settings'), null);
});

test('bad links give a clear reason instead of a recipe', () => {
  const comp = b2.byId.get('dynamic-compressor');
  const good = comp.params.map((p) => (p.type === 'list' ? 0 : p.min)).join(',');
  const cases = [
    ['v9/b2four/dynamic-compressor:' + good, /another version/],
    ['v1/g2four/dynamic-compressor:' + good, /another pedal/],
    ['v1/b2four', /1–5 slots/],
    ['v1/b2four/no-such-pedal:1,2', /unknown effect no-such-pedal/],
    ['v1/b2four/dynamic-compressor:1', /knobs, the link gives 1/],
    ['v1/b2four/dynamic-compressor:' + good.replace(/^[^,]+/, 'x'), /is not a number/],
    ['v1/b2four/dynamic-compressor:' + good.replace(/^[^,]+/, '9999'), /invalid value 9999/],
    ['v1/b2four/l=500/dynamic-compressor:' + good, /level 500/],
    ['v1/b2four/l=-1/dynamic-compressor:' + good, /not a whole number/],
    ['v1/b2four/n=%E0%A4%A/dynamic-compressor:' + good, /patch name/],
    ['v1/b2four/garbage', /garbled/],
    [`v1/b2four/${Array(6).fill('dynamic-compressor:' + good).join('/')}`, /1–5 slots/],
  ];
  for (const [link, reason] of cases) {
    const result = decodeRecipe(`#${link}`, b2.byId, b2.pedal);
    assert.equal(result.recipe, undefined, link);
    assert.match(result.error, reason, link);
  }
});

test('chain limits are checked: two amps are refused', () => {
  const amps = [...b2.byId.values()].filter((e) => e.category === 'BASS AMP').slice(0, 2);
  const slots = amps.map((e) => `${e.id}:${e.params.map((p) => (p.type === 'list' ? 0 : p.min)).join(',')}`);
  const { error } = decodeRecipe(`v1/b2four/${slots.join('/')}`, b2.byId, b2.pedal);
  assert.match(error, /too many BASS AMP/);
});

// --- Version 2 (#73) ---

test('new links are v2; a v1 link made before v2 still opens the same recipe', () => {
  const recipe = generateRandom([...b2.byId.values()], 7, { pedal: b2.pedal });
  recipe.patchName = 'Old one';
  recipe.level = 70;
  const link = encodeRecipe(recipe, b2.byId, b2.pedal);
  assert.match(link, /^v2\/b2four\//);
  // Written by the v1 app (main 682e971) for the same recipe.
  const v1 = '#v1/b2four/n=Old%20one/l=70/s=7/loop-roll:2480,70,72,1/djent-preamp:28,99,65,81,1,7,3,100/bass-stereo-chorus:51,29,1,40';
  const { recipe: old, error } = decodeRecipe(v1, b2.byId, b2.pedal);
  assert.equal(error, undefined);
  assert.deepEqual(essence(old), essence(recipe));
  assert.equal(link, v1.replace('#v1', 'v2'));
});

test('notes, nickname and "based on" survive, odd characters included', () => {
  const recipe = generateRandom([...g2.byId.values()], 9, { pedal: g2.pedal });
  recipe.notes = "Thumb only (bridge pickup)!\nRoll the tone back * a bit, 100% 'dry' = #/~ ok?";
  recipe.author = 'Mía O\'Neil';
  recipe.basedOn = 'gallery:12';
  const { link, back } = roundTrip(g2, recipe);
  assert.deepEqual(essence(back), essence(recipe));
  assert.match(link, /^[A-Za-z0-9\-._~/:,=%]+$/, link);
  assert.match(link, /\/t=.*\/a=.*\/b=gallery%3A12\//);
});

test('too long text is cut, not refused; unknown v2 fields are skipped', () => {
  const recipe = generateRandom([...b2.byId.values()], 3, { pedal: b2.pedal });
  const slots = encodeRecipe(recipe, b2.byId, b2.pedal).split('/').filter((p) => p.includes(':')).join('/');
  const long = encodeURIComponent('x'.repeat(500));
  const { recipe: back, error } = decodeRecipe(`v2/b2four/t=${long}/a=${long}/b=${long}/zz=future/q=1/${slots}`, b2.byId, b2.pedal);
  assert.equal(error, undefined);
  assert.equal(back.notes.length, 200);
  assert.equal(back.author.length, 24);
  assert.equal(back.basedOn.length, 80);
});

test('v2 refuses a field given twice; v1 still refuses fields it never had', () => {
  const comp = b2.byId.get('dynamic-compressor');
  const good = comp.params.map((p) => (p.type === 'list' ? 0 : p.min)).join(',');
  assert.match(decodeRecipe(`v2/b2four/t=a/t=b/dynamic-compressor:${good}`, b2.byId, b2.pedal).error, /twice/);
  assert.match(decodeRecipe(`v1/b2four/t=a/dynamic-compressor:${good}`, b2.byId, b2.pedal).error, /garbled/);
  assert.match(decodeRecipe(`v2/b2four/a=%E0%A4%A/dynamic-compressor:${good}`, b2.byId, b2.pedal).error, /nickname is garbled/);
});

test('credit line and remix: changing someone else\'s recipe credits the original', () => {
  const recipe = { patchName: 'Funk', author: 'Leo', slots: [] };
  assert.equal(creditLine(recipe), 'Shared by Leo');
  markRemix(recipe, 'Leo'); // their own recipe: nothing changes
  assert.equal(recipe.author, 'Leo');
  markRemix(recipe, 'Mia');
  assert.equal(recipe.author, undefined);
  assert.equal(recipe.basedOn, 'Funk by Leo');
  assert.equal(creditLine(recipe), 'Based on Funk by Leo');
  assert.equal(creditLine({ author: 'Mia', basedOn: 'gallery:7' }), 'Shared by Mia · based on gallery patch 7');
  const fromGallery = markRemix({ author: 'Ann', galleryId: '31', slots: [] }, '');
  assert.equal(fromGallery.basedOn, 'gallery:31');
  const unnamed = markRemix({ author: 'Ann', slots: [] }, null);
  assert.equal(unnamed.basedOn, 'a patch by Ann');
  assert.equal(markRemix({ slots: [] }, 'Mia').basedOn, undefined); // own roll
});

test('Copy as text ends with notes, credit and the link', () => {
  const recipe = generateRandom([...b2.byId.values()], 5, { pedal: b2.pedal });
  recipe.notes = 'Light touch';
  recipe.author = 'Leo';
  const text = shareText(recipe, b2.byId, b2.pedal, 'https://example.org/#v2/b2four/x');
  const lines = text.split('\n');
  assert.equal(lines.at(-3), 'Notes: Light touch');
  assert.equal(lines.at(-2), 'Shared by Leo');
  assert.equal(lines.at(-1), 'Open it in the app: https://example.org/#v2/b2four/x');
  assert.ok(!shareText({ ...recipe, notes: '', author: '' }, b2.byId, b2.pedal, '').includes('Notes'));
});

// --- Setlists (#75) ---

function favouritesFor(p, count) {
  return Array.from({ length: count }, (_, i) => {
    const recipe = generateRandom([...p.byId.values()], 100 + i, { pedal: p.pedal, includePedal: true });
    if (i % 3 === 0) recipe.notes = `Song ${i + 1}: verse and chorus`;
    return makeFavourite(recipe, `Song ${i + 1}`, { id: `f${i}` });
  });
}

test('a setlist link brings back every favourite of both pedals', async () => {
  for (const p of [b2, g2]) {
    const list = favouritesFor(p, 12);
    const link = await encodeSetlist(list, p.byId, p.pedal, { name: 'Friday gig', author: 'Onni' });
    assert.match(link, new RegExp(`^set1/${p.pedal.id}/[A-Za-z0-9_-]+$`));
    assert.equal(linkPedalId(`#${link}`), p.pedal.id);
    const { setlist, skipped, error } = await decodeSetlist(`#${link}`, p.byId, p.pedal);
    assert.equal(error, undefined);
    assert.equal(skipped, 0);
    assert.equal(setlist.name, 'Friday gig');
    assert.equal(setlist.author, 'Onni');
    assert.deepEqual(setlist.patches.map((x) => x.name), list.map((f) => f.name));
    setlist.patches.forEach((x, i) => {
      // A patch without its own nickname gets the list's.
      assert.deepEqual(essence(x.recipe), essence({ ...list[i].recipe, author: 'Onni' }));
    });
  }
});

test('a full setlist stays a link that chat apps take', async () => {
  const link = await encodeSetlist(favouritesFor(b2, 60), b2.byId, b2.pedal);
  const { setlist, skipped } = await decodeSetlist(link, b2.byId, b2.pedal);
  assert.equal(setlist.patches.length, MAX_SETLIST);
  assert.equal(skipped, 0);
  assert.ok(link.length < 8000, `${link.length} characters`);
  const ten = await encodeSetlist(favouritesFor(b2, 10), b2.byId, b2.pedal);
  assert.ok(ten.length < 2000, `10 patches: ${ten.length} characters`);
});

test('bad setlist links give a reason; a bad patch is skipped, not the list', async () => {
  const link = await encodeSetlist(favouritesFor(b2, 3), b2.byId, b2.pedal);
  for (const [bad, reason] of [
    [link.replace('set1', 'set9'), /another version/],
    [link.replace('b2four', 'g2four'), /another pedal/],
    [link.slice(0, -12), /cut short or garbled/],
    ['set1/b2four/@@@', /garbled/],
    ['set1/b2four', /garbled/],
  ]) {
    const result = await decodeSetlist(bad, b2.byId, b2.pedal);
    assert.equal(result.setlist, undefined, bad);
    assert.match(result.error, reason, bad);
  }
  // A list where one patch can't be opened (e.g. an effect from a newer app).
  const [fav] = favouritesFor(b2, 1);
  const okRecipe = encodeRecipe(fav.recipe, b2.byId, b2.pedal).replace('v2/b2four/', '');
  const mixed = await packSetlist({ patches: [{ name: 'x', recipe: 'no-such-effect:1' }, { name: 'ok', recipe: okRecipe }] });
  const result = await decodeSetlist(`set1/b2four/${mixed}`, b2.byId, b2.pedal);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.setlist.patches.map((x) => x.name), ['ok']);
  const none = await packSetlist({ patches: [] });
  assert.match((await decodeSetlist(`set1/b2four/${none}`, b2.byId, b2.pedal)).error, /no patches/);
});

async function packSetlist(data) {
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return Buffer.from(bytes).toString('base64url');
}
