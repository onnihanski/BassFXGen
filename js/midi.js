// Web MIDI connection to a Zoom pedal. Browser only (uses navigator.requestMIDIAccess).
// The message formats are in zoom-sysex.js; this file only sends, receives and logs.

import { IDENTITY_REQUEST, parseIdentityReply, parseParamAck, toHex } from './zoom-sysex.js';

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

// Zoom's short "OK" reply: F0 52 00 <id> 00 00 F7
function isZoomOk(data) {
  return data.length === 7 && data[1] === 0x52 && data[4] === 0x00 && data[5] === 0x00;
}

// Send the messages from recipeToMessages() one at a time and wait for each
// answer, so the pedal is not flooded. A parameter edit is answered with an
// acknowledgement (64 20 01) when the pedal accepted the value.
// Returns { sent, accepted, failed: [label] }.
export async function sendMessages(connection, messages, onProgress = () => {}) {
  const failed = [];
  let accepted = 0;
  for (const [i, { bytes, label }] of messages.entries()) {
    const isParamEdit = bytes[4] === 0x64 && bytes[5] === 0x20;
    const match = isParamEdit
      ? (data) => {
        const ack = parseParamAck(data);
        return ack !== null && ack.slot === bytes[7] && ack.param === bytes[8];
      }
      : isZoomOk;
    const reply = await connection.request(bytes, match, label);
    if (reply) accepted += 1;
    else failed.push(label);
    onProgress(i + 1, messages.length);
  }
  return { sent: messages.length, accepted, failed };
}

export function formatLogLine(direction, bytes, note) {
  const time = new Date().toISOString().slice(11, 23);
  const arrow = direction === 'out' ? '→' : direction === 'in' ? '←' : '·';
  const parts = [time, arrow];
  if (bytes) parts.push(toHex(bytes));
  if (note) parts.push(`(${note})`);
  return parts.join(' ');
}
