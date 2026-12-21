// "Back up everything" (#146): make a backup in one browser, restore it in another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateRandom } from '../js/generator.js';
import { makeFavourite } from '../js/favourites.js';
import { makeRating } from '../js/ratings.js';
import { makeSetlist, itemFromFavourite } from '../js/setlist.js';
import { PEDALS } from '../js/pedals.js';
import {
  makeBackup, parseBackup, planRestore, applyRestore, describeRestore, backupCounts,
  mergeRatings, isSettingKey, BACKUP_FORMAT, CALIBRATION_KEY,
} from '../js/backup.js';

const load = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')).effects;
const b2Effects = load('vendor/msplus-kit/data/b2four/effects.json');
const g2Effects = load('vendor/msplus-kit/data/g2four/effects.json');
const effectsByPedal = new Map([
  ['b2four', new Map(b2Effects.map((e) => [e.id, e]))],
  ['g2four', new Map(g2Effects.map((e) => [e.id, e]))],
]);
const pedals = [PEDALS.b2four, PEDALS.g2four];
const NOW = new Date('2026-12-10T08:00:00Z');

// A Storage-like object with key()/length, like localStorage.
function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get length() { return Object.keys(data).length; },
    key: (i) => Object.keys(data)[i] ?? null,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

function fav(seed, name = `Patch ${seed}`) {
  return makeFavourite(generateRandom(b2Effects, seed), name, { id: `f${seed}`, now: NOW });
}

function laptop() {
  const s = memoryStorage({
    'bassfxgen.mode': 'style',
    'bassfxgen.nickname': 'onni',
    'bassfxgen.lastLink': 'session only',
    'b2four.useRatings': 'false',
    'unrelated.key': 'x',
  });
  s.setItem('b2four.favourites', JSON.stringify([fav(1), fav(2)]));
  s.setItem('b2four.ratings', JSON.stringify([makeRating(generateRandom(b2Effects, 5), 1, NOW)]));
  s.setItem('b2four.setlists', JSON.stringify([makeSetlist('Friday gig', [itemFromFavourite(fav(1), { id: 'i1' })], { id: 's1', now: NOW })]));
  s.setItem(CALIBRATION_KEY, JSON.stringify({ format: 'bassfxgen.calibration', results: [] }));
  return s;
}

test('a backup holds every pedal, the settings and the calibration, not session state', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.exportedAt, NOW.toISOString());
  assert.equal(backup.pedals.b2four.favourites.length, 2);
  assert.deepEqual(backup.pedals.g2four.favourites, []);
  assert.deepEqual(Object.keys(backup.settings), ['b2four.useRatings', 'bassfxgen.mode', 'bassfxgen.nickname']);
  assert.ok(backup.calibration);
  assert.deepEqual(backupCounts(backup), { favourites: 2, ratings: 1, setlists: 1 });
});

test('setting keys: bassfxgen.* and two old b2four ones, not data or session state', () => {
  assert.ok(isSettingKey('bassfxgen.listenTempo'));
  assert.ok(isSettingKey('b2four.includePedal'));
  assert.ok(!isSettingKey('b2four.favourites'));
  assert.ok(!isSettingKey(CALIBRATION_KEY));
  assert.ok(!isSettingKey('bassfxgen.persistAsked'));
});

test('parseBackup accepts its own file and refuses others', () => {
  const text = JSON.stringify(makeBackup(laptop(), pedals, { now: NOW }));
  assert.ok(parseBackup(text).backup);
  assert.equal(parseBackup('nope').error, 'not JSON');
  assert.equal(parseBackup('{"format":"b2four.favourites","version":1,"favourites":[]}').error, 'not a BassFXGen backup');
  assert.match(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 9, pedals: {} })).error, /version 9/);
});

test('restoring into an empty browser brings everything over', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });
  const phone = memoryStorage();
  const { writes, summary } = planRestore(phone, backup, pedals, effectsByPedal, { settings: true, calibration: true });
  assert.ok(applyRestore(phone, writes));
  assert.equal(JSON.parse(phone.getItem('b2four.favourites')).length, 2);
  assert.equal(JSON.parse(phone.getItem('b2four.ratings')).length, 1);
  assert.equal(JSON.parse(phone.getItem('b2four.setlists'))[0].name, 'Friday gig');
  assert.equal(phone.getItem('bassfxgen.nickname'), 'onni');
  assert.ok(phone.getItem(CALIBRATION_KEY));
  assert.equal(summary.favourites, 2);
  assert.equal(describeRestore(summary), 'Restored 2 favourites, 1 rating, 1 setlist, 3 settings and the calibration.');
});

test('restore merges: keeps what is here, skips copies, adds the new ones', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });
  const phone = memoryStorage({ 'bassfxgen.nickname': 'phone name' });
  phone.setItem('b2four.favourites', JSON.stringify([fav(2), fav(3)]));
  const { writes, summary } = planRestore(phone, backup, pedals, effectsByPedal);
  applyRestore(phone, writes);
  const names = JSON.parse(phone.getItem('b2four.favourites')).map((f) => f.name);
  assert.deepEqual(names, ['Patch 2', 'Patch 3', 'Patch 1']);
  assert.equal(summary.duplicates, 1);
  assert.equal(phone.getItem('bassfxgen.nickname'), 'phone name', 'settings are left alone unless asked');
  assert.equal(phone.getItem(CALIBRATION_KEY), null);
});

test('restoring the same backup twice changes nothing the second time', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });
  const phone = memoryStorage();
  applyRestore(phone, planRestore(phone, backup, pedals, effectsByPedal).writes);
  const again = planRestore(phone, backup, pedals, effectsByPedal);
  assert.deepEqual(again.writes, []);
  assert.match(describeRestore(again.summary), /Nothing new/);
});

test('broken favourites in a backup are skipped and counted', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });
  backup.pedals.b2four.favourites.push({ id: 'bad', recipe: { pedal: 'b2four', seed: 1, slots: [{ effectId: 'NOPE', values: {} }] } });
  const { summary } = planRestore(memoryStorage(), backup, pedals, effectsByPedal);
  assert.equal(summary.favourites, 2);
  assert.equal(summary.skipped, 1);
});

test('ratings: the newer rating of the same recipe wins', () => {
  const recipe = generateRandom(b2Effects, 7);
  const old = makeRating(recipe, 1, new Date('2026-12-01T00:00:00Z'));
  const newer = makeRating(recipe, -1, new Date('2026-12-05T00:00:00Z'));
  assert.equal(mergeRatings([old], [newer]).list[0].value, -1);
  assert.equal(mergeRatings([newer], [old]).list[0].value, -1);
  assert.equal(mergeRatings([newer], [old]).updated, 0);
});

test('a storage that refuses writes reports failure', () => {
  const full = { getItem: () => null, setItem() { throw new Error('full'); } };
  assert.equal(applyRestore(full, [['a', 'b']]), false);
});

// --- Deletions (#150) ---
import { recordDeletion, loadDeletions, mergeDeletions, deletionsKey, MAX_DELETIONS } from '../js/deletions.js';

const favNames = (s) => JSON.parse(s.getItem('b2four.favourites') ?? '[]').map((f) => f.name);

test('a favourite deleted here is not brought back by an older backup', () => {
  const backup = makeBackup(laptop(), pedals, { now: NOW });  // has Patch 1 and Patch 2
  const phone = memoryStorage();
  applyRestore(phone, planRestore(phone, backup, pedals, effectsByPedal).writes);
  // Delete Patch 1 on the phone, then restore the same laptop backup again.
  phone.setItem('b2four.favourites', JSON.stringify(JSON.parse(phone.getItem('b2four.favourites')).filter((f) => f.id !== 'f1')));
  recordDeletion(phone, 'b2four', 'favourite', 'f1', NOW);
  const { writes, summary } = planRestore(phone, backup, pedals, effectsByPedal);
  applyRestore(phone, writes);
  assert.deepEqual(favNames(phone), ['Patch 2']);
  assert.equal(summary.favourites, 0);
});

test('a deletion made on the other device removes the favourite here', () => {
  const lap = laptop();
  const phone = memoryStorage();
  applyRestore(phone, planRestore(phone, makeBackup(lap, pedals, { now: NOW }), pedals, effectsByPedal).writes);
  // Laptop deletes Patch 2 and backs up again.
  lap.setItem('b2four.favourites', JSON.stringify(JSON.parse(lap.getItem('b2four.favourites')).filter((f) => f.id !== 'f2')));
  recordDeletion(lap, 'b2four', 'favourite', 'f2', NOW);
  const { writes, summary } = planRestore(phone, makeBackup(lap, pedals, { now: NOW }), pedals, effectsByPedal);
  applyRestore(phone, writes);
  assert.deepEqual(favNames(phone), ['Patch 1']);
  assert.equal(summary.removed, 1);
  assert.equal(describeRestore(summary), 'Removed 1 deleted on the other device.');
  assert.equal(loadDeletions(phone, 'b2four').length, 1, 'the phone now remembers the deletion too');
});

test('a setlist deleted on the other device is removed here', () => {
  const lap = laptop();
  const phone = memoryStorage();
  applyRestore(phone, planRestore(phone, makeBackup(lap, pedals, { now: NOW }), pedals, effectsByPedal).writes);
  lap.setItem('b2four.setlists', '[]');
  recordDeletion(lap, 'b2four', 'setlist', 's1', NOW);
  applyRestore(phone, planRestore(phone, makeBackup(lap, pedals, { now: NOW }), pedals, effectsByPedal).writes);
  assert.deepEqual(JSON.parse(phone.getItem('b2four.setlists')), []);
});

test('restoring a backup with deletions twice changes nothing the second time', () => {
  const lap = laptop();
  recordDeletion(lap, 'b2four', 'favourite', 'gone', NOW);
  const backup = makeBackup(lap, pedals, { now: NOW });
  const phone = memoryStorage();
  applyRestore(phone, planRestore(phone, backup, pedals, effectsByPedal).writes);
  assert.deepEqual(planRestore(phone, backup, pedals, effectsByPedal).writes, []);
});

test('deletion records: one per item, broken ones dropped, capped', () => {
  const s = memoryStorage({ [deletionsKey('b2four')]: '[{"kind":"favourite","id":"a","at":"2026-12-01T00:00:00Z"},{"kind":"x"},null]' });
  assert.equal(loadDeletions(s, 'b2four').length, 1);
  recordDeletion(s, 'b2four', 'favourite', 'a', NOW);
  assert.deepEqual(loadDeletions(s, 'b2four'), [{ kind: 'favourite', id: 'a', at: NOW.toISOString() }]);
  const many = Array.from({ length: MAX_DELETIONS + 5 }, (_, i) => ({ kind: 'favourite', id: `x${i}`, at: new Date(i * 1000).toISOString() }));
  assert.equal(mergeDeletions(many, []).length, MAX_DELETIONS);
  assert.equal(recordDeletion({ getItem: () => null, setItem() { throw new Error('full'); } }, 'b2four', 'favourite', 'a'), false);
});

test('pedal reports move with a backup, and a removed one is not brought back', () => {
  const report = { tone: 'motown', name: 'Motown', at: '2026-12-22T10:00:00.000Z', verdict: 'good', issues: [], version: 'base', notes: '', rev: 'a', slots: [] };
  const from = memoryStorage();
  from.setItem('b2four.toneReports', JSON.stringify({ motown: report }));
  const backup = makeBackup(from, pedals, { now: NOW });
  const phone = memoryStorage();
  const { writes, summary } = planRestore(phone, backup, pedals, effectsByPedal);
  assert.equal(summary.toneReports, 1);
  assert.equal(describeRestore(summary), 'Restored 1 pedal report.');
  applyRestore(phone, writes);
  assert.equal(JSON.parse(phone.getItem('b2four.toneReports')).motown.verdict, 'good');
  phone.setItem('b2four.toneReports', JSON.stringify({ motown: { tone: 'motown', at: '2026-12-23T10:00:00.000Z', verdict: null } }));
  assert.equal(planRestore(phone, backup, pedals, effectsByPedal).summary.toneReports, 0);
});
