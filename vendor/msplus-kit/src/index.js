// msplus-kit: pedal facts and formats for Zoom MultiStomp-family pedals
// (B2 FOUR, G2 FOUR, MS-60B+). Every module here is pure: no DOM, no Web MIDI,
// no Node built-ins, so it runs in browsers, Node, workers and apps alike.
// Unofficial; not affiliated with or endorsed by Zoom Corporation.

export { PEDALS, DEFAULT_PEDAL, getPedal, pedalLabel, pedalForMidiName } from './pedals.js';
export { loadPedalData, fetchJson, DATA_URL } from './data.js';
export { partsOf, gridOf, snapToGrid, isOnGrid, linkValues } from './grid.js';
export {
  MAX_EFFECTS, MAX_PER_CATEGORY, CATEGORY_ORDER, categoryRank, categoryFits, sortByOrder, isValidValue, validateChain,
} from './rules.js';
export { createRng, randomSeed } from './random.js';
export {
  MAX_NAME_LENGTH, PATCH_NAME_LENGTH, NOTES_LENGTH, AUTHOR_LENGTH, BASED_ON_LENGTH, MAX_SEED,
  patchExtras, cleanNotes, cleanName, cleanLine, cleanNickname, checkRecipe,
} from './recipe.js';
export {
  LINK_VERSION, SETLIST_VERSION, MAX_SETLIST,
  encodeRecipe, decodeRecipe, linkKind, linkPedalId, encodeSetlist, decodeSetlist,
} from './links.js';
export { fitValues } from './borrow.js';
export * from './sysex.js';
export * from './patch.js';
export {
  BACKUP_FORMAT, BACKUP_VERSION, LEGACY_BACKUP_FORMATS, hexToBytes, makeBackup, isPatchBackup, readBackup,
} from './backup.js';
export { paramKey, liveDiff, applySent, applyIncoming } from './live-sync.js';
export {
  PedalConnection, connectPedal, sendMessages, readCurrentPatch, readSlot, downloadAll, writeSlotIfEmpty, loadSetlist,
  PedalWriteError, slotNumber, slotPosition, isEmptyData, emptySlotNumbers, findEmptyRun, sessionEmpty, formatLogLine,
  REPLY_TIMEOUT_MS, SLOW_REPLY_TIMEOUT_MS,
} from './connection.js';
