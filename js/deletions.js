// Deletion records (#150): when a favourite or setlist is deleted, its id is
// remembered per pedal under "<pedal id>.deleted", so a backup from another
// device can't bring it back, and a backup carries the deletions made here
// to the other device (backup.js). Pure (no DOM), Storage-like object passed in.
//
// A record: { kind: 'favourite' | 'setlist', id, at (ISO time) }.

export const DELETION_KINDS = ['favourite', 'setlist'];
export const MAX_DELETIONS = 1000; // the oldest are dropped past this

export function deletionsKey(pedalId) {
  return `${pedalId}.deleted`;
}

function isDeletion(d) {
  return d !== null && typeof d === 'object' && DELETION_KINDS.includes(d.kind) &&
    typeof d.id === 'string' && d.id !== '' && typeof d.at === 'string' && !Number.isNaN(new Date(d.at).getTime());
}

// Keeps only well-formed records (from storage or a backup file).
export function cleanDeletions(list) {
  return Array.isArray(list) ? list.filter(isDeletion).map(({ kind, id, at }) => ({ kind, id, at })) : [];
}

export function loadDeletions(storage, pedalId) {
  try {
    return cleanDeletions(JSON.parse(storage.getItem(deletionsKey(pedalId)) ?? '[]'));
  } catch {
    return [];
  }
}

// Both lists together, one record per item (the later time), oldest first.
export function mergeDeletions(a, b) {
  const byItem = new Map();
  for (const d of [...a, ...b]) {
    const key = `${d.kind}:${d.id}`;
    const old = byItem.get(key);
    if (!old || d.at > old.at) byItem.set(key, d);
  }
  return [...byItem.values()].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0)).slice(-MAX_DELETIONS);
}

export function isDeleted(deletions, kind, id) {
  return deletions.some((d) => d.kind === kind && d.id === id);
}

// Remembers that an item was deleted. Returns true if saved. Never throws.
export function recordDeletion(storage, pedalId, kind, id, now = new Date()) {
  try {
    const list = mergeDeletions(loadDeletions(storage, pedalId), [{ kind, id, at: now.toISOString() }]);
    storage.setItem(deletionsKey(pedalId), JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
