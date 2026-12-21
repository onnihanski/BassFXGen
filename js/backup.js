// "Back up everything" (#146): one file with everything the app keeps in this
// browser (favourites, ratings, setlists, tone reports and add-ons for every pedal, settings,
// calibration), and a restore that merges it into what is already here.
// Moves saves between devices with no server. Pure (no DOM): functions take a
// Storage-like object (localStorage in the browser) so they can be tested.
//
// Restoring adds and updates, and applies deletions (deletions.js, #150): a
// favourite or setlist deleted on either device stays deleted on both.

import { storageKey, checkFavourites, mergeFavourites } from './favourites.js';
import { ratingsKey, loadRatings, MAX_RATINGS } from './ratings.js';
import { setlistsKey, checkSetlist, MAX_SETLISTS } from './setlist.js';
import { deletionsKey, loadDeletions, cleanDeletions, mergeDeletions, isDeleted } from './deletions.js';
import { reportsKey, loadReports, cleanReports, mergeReports } from './tone-reports.js';

export const BACKUP_FORMAT = 'bassfxgen.backup';
export const BACKUP_VERSION = 1;
export const CALIBRATION_KEY = 'bassfxgen.calibration';

// Settings are every bassfxgen.* key plus two older b2four.* ones, except
// these: the calibration (its own part of the file), this-browser-only state,
// and the user's AI API keys (#166), which never leave this browser.
const OLD_SETTING_KEYS = ['b2four.includePedal', 'b2four.useRatings'];
const NOT_SETTINGS = new Set([CALIBRATION_KEY, 'bassfxgen.lastLink', 'bassfxgen.persistAsked', 'bassfxgen.aiKeys']);

export function addonsKey(pedalId) {
  return `${pedalId}.installedAddons`;
}

function isPlainObject(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function readJson(storage, key) {
  try {
    const text = storage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

function storageKeys(storage) {
  const keys = [];
  try {
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
  } catch {
    // Storage blocked: no settings to back up.
  }
  return keys.filter((key) => typeof key === 'string');
}

export function isSettingKey(key) {
  return OLD_SETTING_KEYS.includes(key) || (key.startsWith('bassfxgen.') && !NOT_SETTINGS.has(key));
}

// The backup object. pedals: the pedal objects (pedals.js), each with an id.
export function makeBackup(storage, pedals, { now = new Date() } = {}) {
  const byPedal = {};
  for (const pedal of pedals) {
    byPedal[pedal.id] = {
      favourites: readJson(storage, storageKey(pedal)) ?? [],
      ratings: readJson(storage, ratingsKey(pedal.id)) ?? [],
      setlists: readJson(storage, setlistsKey(pedal)) ?? [],
      installedAddons: readJson(storage, addonsKey(pedal.id)) ?? [],
      deleted: loadDeletions(storage, pedal.id),
      toneReports: loadReports(storage, pedal.id),
    };
  }
  const settings = {};
  for (const key of storageKeys(storage).filter(isSettingKey).sort()) {
    settings[key] = storage.getItem(key);
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    pedals: byPedal,
    settings,
    calibration: readJson(storage, CALIBRATION_KEY),
  };
}

// What a backup holds, for the file name and the status line.
export function backupCounts(backup) {
  const counts = { favourites: 0, ratings: 0, setlists: 0 };
  for (const part of Object.values(backup.pedals ?? {})) {
    for (const name of Object.keys(counts)) counts[name] += Array.isArray(part?.[name]) ? part[name].length : 0;
  }
  return counts;
}

// Reads a backup file's text. Returns { backup } or { error }.
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'not JSON' };
  }
  if (!isPlainObject(data) || data.format !== BACKUP_FORMAT) return { error: 'not a BassFXGen backup' };
  if (data.version !== BACKUP_VERSION) return { error: `unsupported backup version ${data.version}` };
  if (!isPlainObject(data.pedals)) return { error: 'the backup has no pedal data' };
  return { backup: data };
}

function ratingId(r) {
  return `${r.seed}|${r.effects.join(',')}`;
}

// Ratings by recipe: the newer rating of the same recipe wins.
export function mergeRatings(local, incoming) {
  const byId = new Map(local.map((r) => [ratingId(r), r]));
  let added = 0;
  let updated = 0;
  for (const r of incoming) {
    const id = ratingId(r);
    const mine = byId.get(id);
    if (!mine) added++;
    else if (r.at > mine.at && (r.value !== mine.value)) updated++;
    else continue;
    byId.set(id, r);
  }
  const list = [...byId.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-MAX_RATINGS);
  return { list, added, updated };
}

// Setlists by id: the one saved later wins.
export function mergeSetlists(local, incoming) {
  const list = [...local];
  let added = 0;
  let updated = 0;
  for (const setlist of incoming) {
    const i = list.findIndex((s) => s.id === setlist.id);
    if (i === -1) {
      list.push(setlist);
      added++;
    } else if (setlist.savedAt > list[i].savedAt && JSON.stringify(setlist) !== JSON.stringify(list[i])) {
      list[i] = setlist;
      updated++;
    }
  }
  return { list: list.slice(0, MAX_SETLISTS), added, updated };
}

function strings(x) {
  return Array.isArray(x) ? x.filter((s) => typeof s === 'string') : [];
}

// Works out what restoring a backup would write, without writing it.
// effectsByPedal: Map pedal id -> Map effect id -> effect, to check recipes.
// options.settings / options.calibration: also restore those (they replace
// what is here; everything else merges).
// Returns { writes: [[key, text]], summary }.
export function planRestore(storage, backup, pedals, effectsByPedal, { settings = false, calibration = false } = {}) {
  const writes = [];
  const summary = { favourites: 0, duplicates: 0, ratings: 0, setlists: 0, toneReports: 0, removed: 0, skipped: 0, settings: 0, calibration: false };

  for (const pedal of pedals) {
    const part = backup.pedals[pedal.id];
    const effectsById = effectsByPedal.get(pedal.id);
    if (!isPlainObject(part) || !effectsById) continue;
    const options = { pedal };

    // Deletions from both devices: whatever either side deleted stays deleted.
    const localDeleted = loadDeletions(storage, pedal.id);
    const deleted = mergeDeletions(localDeleted, cleanDeletions(part.deleted));
    if (JSON.stringify(deleted) !== JSON.stringify(localDeleted)) writes.push([deletionsKey(pedal.id), JSON.stringify(deleted)]);
    const kept = (kind) => (item) => !isDeleted(deleted, kind, item.id);

    const allLocalFavs = checkFavourites(readJson(storage, storageKey(pedal)) ?? [], effectsById, options).favourites;
    const localFavs = allLocalFavs.filter(kept('favourite'));
    const incomingFavs = checkFavourites(Array.isArray(part.favourites) ? part.favourites : [], effectsById, options);
    const favs = mergeFavourites(localFavs, incomingFavs.favourites.filter(kept('favourite')));
    const removedFavs = allLocalFavs.length - localFavs.length;
    summary.favourites += favs.added;
    summary.duplicates += favs.duplicates;
    summary.removed += removedFavs;
    summary.skipped += incomingFavs.skipped;
    if (favs.added || removedFavs) writes.push([storageKey(pedal), JSON.stringify(favs.list)]);

    const asStorage = (list) => ({ getItem: () => JSON.stringify(Array.isArray(list) ? list : []) });
    const localRatings = loadRatings(storage, pedal.id).ratings;
    const incomingRatings = loadRatings(asStorage(part.ratings), pedal.id).ratings;
    const ratings = mergeRatings(localRatings, incomingRatings);
    summary.ratings += ratings.added + ratings.updated;
    if (ratings.added || ratings.updated) writes.push([ratingsKey(pedal.id), JSON.stringify(ratings.list)]);

    const checked = (list) => (Array.isArray(list) ? list : []).map((raw) => checkSetlist(raw, effectsById, options));
    const allLocalSetlists = checked(readJson(storage, setlistsKey(pedal))).map((r) => r.setlist).filter(Boolean);
    const localSetlists = allLocalSetlists.filter(kept('setlist'));
    const incomingSetlists = checked(part.setlists);
    summary.skipped += incomingSetlists.reduce((n, r) => n + r.skipped + (r.setlist ? 0 : 1), 0);
    const setlists = mergeSetlists(localSetlists, incomingSetlists.map((r) => r.setlist).filter(Boolean).filter(kept('setlist')));
    const removedSetlists = allLocalSetlists.length - localSetlists.length;
    summary.setlists += setlists.added + setlists.updated;
    summary.removed += removedSetlists;
    if (setlists.added || setlists.updated || removedSetlists) writes.push([setlistsKey(pedal), JSON.stringify(setlists.list)]);

    const reports = mergeReports(loadReports(storage, pedal.id), cleanReports(part.toneReports));
    summary.toneReports += reports.changed;
    if (reports.changed) writes.push([reportsKey(pedal.id), JSON.stringify(reports.reports)]);

    const addons = strings(readJson(storage, addonsKey(pedal.id)));
    const newAddons = strings(part.installedAddons).filter((id) => effectsById.has(id) && !addons.includes(id));
    if (newAddons.length) writes.push([addonsKey(pedal.id), JSON.stringify([...addons, ...newAddons])]);
  }

  if (settings && isPlainObject(backup.settings)) {
    for (const [key, value] of Object.entries(backup.settings)) {
      if (!isSettingKey(key) || typeof value !== 'string') continue;
      if (storage.getItem(key) === value) continue;
      writes.push([key, value]);
      summary.settings++;
    }
  }
  if (calibration && isPlainObject(backup.calibration)) {
    writes.push([CALIBRATION_KEY, JSON.stringify(backup.calibration)]);
    summary.calibration = true;
  }
  return { writes, summary };
}

// Writes a plan. Returns true if every write was accepted.
export function applyRestore(storage, writes) {
  try {
    for (const [key, text] of writes) storage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// "Restored 3 favourites, 2 ratings and 1 setlist. 4 were already here."
export function describeRestore(summary) {
  const parts = [];
  if (summary.favourites) parts.push(plural(summary.favourites, 'favourite'));
  if (summary.ratings) parts.push(plural(summary.ratings, 'rating'));
  if (summary.setlists) parts.push(plural(summary.setlists, 'setlist'));
  if (summary.toneReports) parts.push(plural(summary.toneReports, 'pedal report'));
  if (summary.settings) parts.push(plural(summary.settings, 'setting'));
  if (summary.calibration) parts.push('the calibration');
  let text = parts.length
    ? `Restored ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`
    : '';
  if (summary.removed) text += `${text ? ' ' : ''}Removed ${summary.removed} deleted on the other device.`;
  if (!text) text = 'Nothing new to restore: everything in the backup is already here.';
  if (summary.duplicates && parts.length) text += ` ${plural(summary.duplicates, 'favourite')} already here.`;
  if (summary.skipped) text += ` ${summary.skipped} skipped as invalid.`;
  return text;
}
