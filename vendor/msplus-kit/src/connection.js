// A conversation with a Zoom pedal over any MIDI transport, and the safe way
// to write patches. Pure: no Web MIDI or Node here; a transport (src/transports/)
// carries the bytes. Ported from BassFXGen's js/midi.js and pedal-ui.js.
//
// A transport is { name, send(bytes), listen(callback), close() }:
// send() sends one complete SysEx message, listen(callback) calls callback(bytes)
// for every message that arrives, close() stops listening.
//
// Writing rule (the only write this module offers, writeSlotIfEmpty): back up
// every slot in this session first (downloadAll), write only to a slot that
// backup found empty, read it again right before writing (it must still be
// empty), and read it back after writing (it must be the same bytes).
// UNTESTED on a real pedal: the 45 00 slot write and its OK answer come from
// zoom-explorer's notes.

import {
  IDENTITY_REQUEST, parseIdentityReply, expectedReply, isCurrentPatchDump, isZoomOk, toHex,
} from './sysex.js';
import {
  requestCurrentPatch, requestBankInfo, isBankInfo, parseBankInfo, requestSlotPatch, parseSlotPatchDump,
  isSlotPatchDump, slotWriteMessage, parsePTCF, isEmptyPatch,
} from './patch.js';

export const REPLY_TIMEOUT_MS = 1000;
export const SLOW_REPLY_TIMEOUT_MS = 3000; // patch dumps and slot writes
const OPTIONAL_REPLY_TIMEOUT_MS = 300; // echoes came within ~70 ms on a real B2 FOUR
const EMPTY_SLOT_TIMEOUT_MS = 500;

const noLog = () => {};

// One open connection to one pedal. log(direction, bytes, note) is called for
// every message ('in', 'out') and for notes ('info', null, text), so an app can
// show a log its user can copy.
export class PedalConnection {
  constructor(transport, { log = noLog } = {}) {
    this.transport = transport;
    this.log = log;
    this.waiters = [];
    this.pedal = null; // KNOWN_PEDALS entry, set by connectPedal
    this.identity = null;
    this.onUnsolicited = null; // called with messages nobody was waiting for
    this.closed = false;
    transport.listen((data) => this.receive(data));
  }

  receive(data) {
    if (this.closed) return;
    this.log('in', data);
    const index = this.waiters.findIndex((w) => w.match(data));
    if (index !== -1) {
      const [waiter] = this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(data);
    } else if (this.onUnsolicited) {
      this.onUnsolicited(data);
    }
  }

  send(bytes, note) {
    if (this.closed) throw new Error('the connection is closed');
    this.log('out', bytes, note);
    this.transport.send(bytes);
  }

  // Send and wait for a reply that match(data) accepts. Resolves to null on timeout.
  request(bytes, match, note, timeoutMs = REPLY_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) this.waiters.splice(i, 1);
        resolve(null);
      }, timeoutMs);
      this.waiters.push(waiter);
      try {
        this.send(bytes, note);
      } catch (err) {
        clearTimeout(waiter.timer);
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        throw err;
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
    this.waiters = [];
    this.transport.close();
  }
}

// Try each transport with the Identity Request and keep the first that
// answers. transports: an array (put the likeliest first, as the transports in
// src/transports/ do). Returns { connection, identity }; connection.pedal is the
// KNOWN_PEDALS entry, or null for a Zoom unit this library doesn't know.
// Throws an Error with a sentence for the user when nothing answers.
export async function connectPedal(transports, { log = noLog, timeoutMs = REPLY_TIMEOUT_MS } = {}) {
  if (!transports.length) throw new Error('No MIDI ports found. Connect the pedal with USB and switch it on.');
  for (const transport of transports) {
    const connection = new PedalConnection(transport, { log });
    const reply = await connection.request(
      IDENTITY_REQUEST,
      (data) => parseIdentityReply(data) !== null,
      `Identity Request to "${transport.name}"`,
      timeoutMs,
    );
    if (reply) {
      const identity = parseIdentityReply(reply);
      connection.identity = identity;
      connection.pedal = identity.pedal;
      return { connection, identity };
    }
    connection.close();
  }
  throw new Error('No pedal answered the Identity Request. Check the USB cable and that the pedal is on.');
}

function needPedal(connection) {
  if (!connection.pedal) throw new Error('this pedal is not one msplus-kit knows, so it can\'t be read or written');
  return connection.pedal;
}

// Send messages from recipeToMessages() one at a time and wait for each
// answer (see expectedReply), so the pedal is not flooded. messages:
// [{ bytes, label, optional? }]. options.echoTimeout: how long to wait for an
// echo that may not come. Returns { sent, accepted, unchanged, failed, ok }:
// unchanged = no echo (the pedal had that value already); ok[i] is false only
// if messages[i] needed a reply and got none.
export async function sendMessages(connection, messages, onProgress = () => {}, options = {}) {
  const failed = [];
  const unchanged = [];
  const ok = [];
  let accepted = 0;
  for (const [i, { bytes, label, optional }] of messages.entries()) {
    const expected = expectedReply(bytes);
    const required = expected.required && !optional;
    const echoTimeout = options.echoTimeout ?? OPTIONAL_REPLY_TIMEOUT_MS;
    const timeout = optional ? EMPTY_SLOT_TIMEOUT_MS : expected.required ? REPLY_TIMEOUT_MS : echoTimeout;
    const reply = await connection.request(bytes, expected.match, label, timeout);
    if (reply) accepted += 1;
    else if (required) failed.push(label);
    else unchanged.push(label);
    ok.push(Boolean(reply) || !required);
    onProgress(i + 1, messages.length);
  }
  return { sent: messages.length, accepted, unchanged, failed, ok };
}

// Ask for the current patch (64 13). Resolves to the dump message (64 12), or null.
export function readCurrentPatch(connection) {
  return connection.request(
    requestCurrentPatch(needPedal(connection).deviceId), isCurrentPatchDump, 'Read current patch', SLOW_REPLY_TIMEOUT_MS,
  );
}

// Read one memory slot (46 00). Resolves to { bank, program, data, checksumOk }, or null.
export async function readSlot(connection, bank, program, note = `Read bank ${bank} program ${program}`) {
  const dump = await connection.request(
    requestSlotPatch(needPedal(connection).deviceId, bank, program),
    (data) => {
      if (!isSlotPatchDump(data)) return false;
      const p = parseSlotPatchDump(data);
      return p !== null && p.bank === bank && p.program === program;
    },
    note,
    SLOW_REPLY_TIMEOUT_MS,
  );
  return dump && parseSlotPatchDump(dump);
}

// Store data in a slot (45 00). NOT exported from the package: only
// writeSlotIfEmpty may call it.
async function writeSlot(connection, bank, program, data) {
  const reply = await connection.request(
    slotWriteMessage(needPedal(connection).deviceId, bank, program, data),
    isZoomOk,
    `Write bank ${bank} program ${program}`,
    SLOW_REPLY_TIMEOUT_MS,
  );
  return reply !== null;
}

// --- Patch numbers -------------------------------------------------------------

// Patch numbers count from 1, as on the pedal's screen; bank and program from 0.
export const slotNumber = (bank, program, patchesPerBank) => bank * patchesPerBank + program + 1;
export function slotPosition(number, patchesPerBank) {
  return { bank: Math.floor((number - 1) / patchesPerBank), program: (number - 1) % patchesPerBank };
}

// Is this PTCF data an empty slot? Unreadable data counts as not empty.
export function isEmptyData(data) {
  try {
    return isEmptyPatch(parsePTCF(data));
  } catch {
    return false;
  }
}

// The patch numbers of the empty slots in a list of { bank, program, data }.
export function emptySlotNumbers(patches, patchesPerBank) {
  return patches
    .filter((p) => isEmptyData(p.data))
    .map((p) => slotNumber(p.bank, p.program, patchesPerBank))
    .sort((a, b) => a - b);
}

// The first `count` consecutive numbers that are all in emptyNumbers, starting
// at `from` or later, or null.
export function findEmptyRun(emptyNumbers, count, from = 1) {
  if (count < 1) return null;
  const empty = new Set(emptyNumbers);
  const sorted = [...empty].filter((n) => n >= from).sort((a, b) => a - b);
  for (const start of sorted) {
    let ok = true;
    for (let k = 1; k < count && ok; k++) ok = empty.has(start + k);
    if (ok) return Array.from({ length: count }, (_, k) => start + k);
  }
  return null;
}

// --- Backup and the write session ------------------------------------------------

// Read every memory slot (nothing is written). Returns
// { info, patches: [{ bank, program, data }], failed: [number], session }.
// session is what writeSlotIfEmpty needs: the empty slots this backup saw,
// tied to this connection. Make the backup file from info and patches
// (makeBackup) before writing anything.
export async function downloadAll(connection, onProgress = () => {}) {
  const id = needPedal(connection).deviceId;
  const reply = await connection.request(requestBankInfo(id), isBankInfo, 'Bank/patch info');
  const info = reply && parseBankInfo(reply);
  if (!info || !info.patchCount || !info.patchesPerBank) {
    throw new Error('the pedal did not say how many patches it has');
  }
  const patches = [];
  const failed = [];
  for (let n = 0; n < info.patchCount; n++) {
    const { bank, program } = slotPosition(n + 1, info.patchesPerBank);
    const parsed = await readSlot(connection, bank, program, `Read patch ${n + 1}`);
    if (parsed && parsed.checksumOk) patches.push({ bank, program, data: parsed.data });
    else failed.push(n + 1);
    onProgress(n + 1, info.patchCount);
  }
  const session = {
    connection,
    patchesPerBank: info.patchesPerBank,
    empty: new Set(emptySlotNumbers(patches, info.patchesPerBank)),
  };
  return { info, patches, failed, session };
}

// The empty patch numbers a session still offers, in order.
export const sessionEmpty = (session) => [...session.empty].sort((a, b) => a - b);

// An error from writeSlotIfEmpty or loadSetlist. code says what went wrong:
// 'no-backup', 'not-empty-in-backup', 'read-failed', 'not-empty', 'no-confirm',
// 'readback-mismatch', 'no-room'. written is true only for 'readback-mismatch'
// (the pedal took the write but gave back different bytes).
export class PedalWriteError extends Error {
  constructor(code, message, number = null) {
    super(message);
    this.name = 'PedalWriteError';
    this.code = code;
    this.number = number;
    this.written = code === 'readback-mismatch';
  }
}

const sameBytes = (a, b) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);

// Write one patch, safely (see the rule at the top). build(template) gets the
// slot's current (empty) data and returns the new data, normally
//   (template) => buildPatch(template, recipe, effectsById, midiMap, name, rawValue, pedal.nameLength)
// Returns { number, bank, program, data } once the read-back matched. Throws a
// PedalWriteError otherwise. The slot leaves session.empty as soon as the pedal
// confirms the write.
export async function writeSlotIfEmpty(connection, session, number, build) {
  if (!session || session.connection !== connection) {
    throw new PedalWriteError('no-backup', 'back up all patches on this connection first', number);
  }
  if (!session.empty.has(number)) {
    throw new PedalWriteError('not-empty-in-backup', `patch ${number} was not empty in the backup, nothing was written`, number);
  }
  const { bank, program } = slotPosition(number, session.patchesPerBank);
  const before = await readSlot(connection, bank, program, `Check patch ${number} is still empty`);
  if (!before || !before.checksumOk) throw new PedalWriteError('read-failed', `could not read patch ${number}`, number);
  if (!isEmptyData(before.data)) {
    session.empty.delete(number);
    throw new PedalWriteError('not-empty', `patch ${number} is not empty any more, nothing was written`, number);
  }
  const data = Uint8Array.from(build(before.data));
  connection.log('info', null, `Writing patch ${number} (bank ${bank}, program ${program})`);
  if (!(await writeSlot(connection, bank, program, data))) {
    throw new PedalWriteError('no-confirm', `the pedal did not confirm the write to patch ${number}`, number);
  }
  session.empty.delete(number);
  const after = await readSlot(connection, bank, program, `Read back patch ${number}`);
  if (!after || !after.checksumOk || !sameBytes(after.data, data)) {
    throw new PedalWriteError('readback-mismatch', `patch ${number} read back different from what was written`, number);
  }
  return { number, bank, program, data };
}

// Write several patches into consecutive EMPTY slots, in order (a setlist).
// build(item, template, index) returns the data for items[index]. Stops at the
// first problem. options.from: the lowest patch number to use.
// onProgress(done, total, number). Returns { numbers, error }: numbers[i] is
// where items[i] went (null if it was not written), error a PedalWriteError or null.
export async function loadSetlist(connection, session, items, build, { from = 1, onProgress = () => {} } = {}) {
  const numbers = items.map(() => null);
  if (!session || session.connection !== connection) {
    return { numbers, error: new PedalWriteError('no-backup', 'back up all patches on this connection first') };
  }
  const run = findEmptyRun(session.empty, items.length, from);
  if (!run) {
    return {
      numbers,
      error: new PedalWriteError('no-room', `the pedal has no ${items.length} empty patches in a row; erase some, back up again and retry`),
    };
  }
  try {
    for (const [i, item] of items.entries()) {
      await writeSlotIfEmpty(connection, session, run[i], (template) => build(item, template, i));
      numbers[i] = run[i];
      onProgress(i + 1, items.length, run[i]);
    }
  } catch (err) {
    if (!(err instanceof PedalWriteError)) throw err;
    return { numbers, error: err };
  }
  return { numbers, error: null };
}

// --- Log ---------------------------------------------------------------------

const LOG_MAX_BYTES = 40; // patch dumps are ~1000 bytes; shorten them in the log

export function formatLogLine(direction, bytes, note, now = new Date()) {
  const time = now.toISOString().slice(11, 23);
  const arrow = direction === 'out' ? '→' : direction === 'in' ? '←' : '·';
  const parts = [time, arrow];
  if (bytes && bytes.length > LOG_MAX_BYTES) {
    parts.push(`${toHex(bytes.slice(0, 12))} … ${toHex(bytes.slice(-3))} [${bytes.length} bytes]`);
  } else if (bytes) {
    parts.push(toHex(bytes));
  }
  if (note) parts.push(`(${note})`);
  return parts.join(' ');
}
