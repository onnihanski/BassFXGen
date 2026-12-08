// Web MIDI connection to a Zoom pedal. Browser only (uses navigator.requestMIDIAccess).
// The message formats are in zoom-sysex.js; this file only sends, receives and logs.

import {
  IDENTITY_REQUEST, parseIdentityReply, expectedReply, isCurrentPatchDump, isZoomOk, toHex,
} from './zoom-sysex.js';
import {
  requestCurrentPatch, requestBankInfo, isBankInfo, parseBankInfo, requestSlotPatch, parseSlotPatchDump, isSlotPatchDump,
  slotWriteMessage,
} from './zoom-patch.js';

const REPLY_TIMEOUT_MS = 1000;

export function midiSupported() {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

// One open connection: an input and an output port of the same pedal.
// log(direction, bytes, note) is called for every message, so the page can
// show a log the user can copy (we need it to debug with a real pedal).
export class PedalConnection {
  constructor(input, output, log) {
    this.input = input;
    this.output = output;
    this.log = log;
    this.waiters = [];
    this.pedal = null;
    this.onUnsolicited = null; // called with messages nobody was waiting for
    this.input.onmidimessage = (event) => this.onMessage(event.data);
  }

  onMessage(data) {
    this.log('in', data);
    // Hand the message to the first waiter that wants it.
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
    this.log('out', bytes, note);
    this.output.send(bytes);
  }

  // Send and wait for a reply that match(data) accepts. Resolves to null on timeout.
  request(bytes, match, note, timeoutMs = REPLY_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        resolve(null);
      }, timeoutMs);
      this.waiters.push(waiter);
      this.send(bytes, note);
    });
  }

  close() {
    this.input.onmidimessage = null;
    for (const w of this.waiters) clearTimeout(w.timer);
    this.waiters = [];
  }
}

// Ask for MIDI access with SysEx, then try every input/output pair whose
// names look alike and keep the first that answers the Identity Request.
// Returns { connection, identity } or throws an Error with a message for the user.
export async function connectPedal(log) {
  if (!midiSupported()) {
    throw new Error('This browser has no Web MIDI. Use Firefox or Chrome.');
  }
  let access;
  try {
    access = await navigator.requestMIDIAccess({ sysex: true });
  } catch (err) {
    throw new Error(`MIDI access was refused (${err.name}). Allow MIDI for this page and try again.`);
  }
  const inputs = [...access.inputs.values()];
  const outputs = [...access.outputs.values()];
  log('info', null, `MIDI ports: in [${inputs.map((p) => p.name).join(', ')}], out [${outputs.map((p) => p.name).join(', ')}]`);
  if (inputs.length === 0 || outputs.length === 0) {
    throw new Error('No MIDI ports found. Connect the pedal with USB and switch it on.');
  }

  // Try pairs with the same name first (e.g. "ZOOM B2 FOUR"), then any pair.
  const pairs = [];
  for (const output of outputs) {
    for (const input of inputs) {
      pairs.push({ input, output, sameName: input.name === output.name });
    }
  }
  pairs.sort((a, b) => Number(b.sameName) - Number(a.sameName));

  for (const { input, output } of pairs) {
    const connection = new PedalConnection(input, output, log);
    const reply = await connection.request(
      IDENTITY_REQUEST,
      (data) => parseIdentityReply(data) !== null,
      `Identity Request to "${output.name}"`,
    );
    if (reply) {
      const identity = parseIdentityReply(reply);
      connection.pedal = identity.pedal;
      return { connection, identity };
    }
    connection.close();
  }
  throw new Error('No pedal answered the Identity Request. Check the USB cable and that the pedal is on.');
}

const OPTIONAL_REPLY_TIMEOUT_MS = 300; // echoes came within ~70 ms on a real pedal
const EMPTY_SLOT_TIMEOUT_MS = 500;

// Send the messages from recipeToMessages() one at a time and wait for each
// answer (see expectedReply), so the pedal is not flooded.
// Returns { sent, accepted, unchanged: [label], failed: [label] }:
// unchanged = no echo, which the pedal does when it already had that value.
// options.echoTimeout: how long to wait for an echo that may not come (live
// mode waits less, as echoes come within ~70 ms). Returns { sent, accepted,
// unchanged, failed, ok }, where ok[i] is false only if messages[i] needed a reply and got none.
export async function sendMessages(connection, messages, onProgress = () => {}, options = {}) {
  const failed = [];
  const unchanged = [];
  const ok = [];
  let accepted = 0;
  for (const [i, { bytes, label, optional }] of messages.entries()) {
    const expected = expectedReply(bytes);
    const required = expected.required && !optional;
    // A real effect change answers with a patch dump in ~100 ms; an optional one
    // (emptying a slot that may be empty already) gets a medium wait.
    const echoTimeout = options.echoTimeout ?? OPTIONAL_REPLY_TIMEOUT_MS;
    const timeout = optional ? EMPTY_SLOT_TIMEOUT_MS : expected.required ? undefined : echoTimeout;
    const reply = await connection.request(bytes, expected.match, label, timeout);
    if (reply) accepted += 1;
    else if (required) failed.push(label);
    else unchanged.push(label);
    ok.push(Boolean(reply) || !required);
    onProgress(i + 1, messages.length);
  }
  return { sent: messages.length, accepted, unchanged, failed, ok };
}

// Ask for the current patch (64 13) and wait for the dump (64 12).
// Resolves to the dump message, or null if the pedal did not answer.
export function readCurrentPatch(connection) {
  return connection.request(
    requestCurrentPatch(connection.pedal.deviceId),
    isCurrentPatchDump,
    'Read current patch',
    3000,
  );
}

// Read one memory slot. Resolves to parseSlotPatchDump()'s result, or null.
export async function readSlot(connection, bank, program, note = `Read bank ${bank} program ${program}`) {
  const dump = await connection.request(
    requestSlotPatch(connection.pedal.deviceId, bank, program),
    (data) => {
      if (!isSlotPatchDump(data)) return false;
      const p = parseSlotPatchDump(data);
      return p !== null && p.bank === bank && p.program === program;
    },
    note,
    3000,
  );
  return dump && parseSlotPatchDump(dump);
}

// Store patch data in a memory slot (45 00). Resolves to true when the pedal
// answers OK. This WRITES to the pedal: callers check the slot is empty first.
export async function writeSlot(connection, bank, program, data) {
  const reply = await connection.request(
    slotWriteMessage(connection.pedal.deviceId, bank, program, data),
    isZoomOk,
    `Write bank ${bank} program ${program}`,
    3000,
  );
  return reply !== null;
}

// Download every memory slot (read only, nothing is written to the pedal).
// Returns { info, patches: [{ bank, program, data }], failed: [number] }.
export async function downloadAllPatches(connection, onProgress = () => {}) {
  const id = connection.pedal.deviceId;
  const reply = await connection.request(requestBankInfo(id), isBankInfo, 'Bank/patch info');
  const info = reply && parseBankInfo(reply);
  if (!info || !info.patchCount || !info.patchesPerBank) {
    throw new Error('the pedal did not say how many patches it has');
  }
  const patches = [];
  const failed = [];
  for (let n = 0; n < info.patchCount; n++) {
    const bank = Math.floor(n / info.patchesPerBank);
    const program = n % info.patchesPerBank;
    const parsed = await readSlot(connection, bank, program, `Read patch ${n + 1}`);
    if (parsed && parsed.checksumOk) patches.push({ bank, program, data: parsed.data });
    else failed.push(n + 1);
    onProgress(n + 1, info.patchCount);
  }
  return { info, patches, failed };
}

const LOG_MAX_BYTES = 40; // patch dumps are ~1000 bytes; shorten them in the log

export function formatLogLine(direction, bytes, note) {
  const time = new Date().toISOString().slice(11, 23);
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
