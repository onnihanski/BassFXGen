// Web MIDI connection to a Zoom pedal: msplus-kit's connection
// (vendor/msplus-kit/src/connection.js) over its Web MIDI transport. This file
// only keeps the names the pages use. Writing to a memory slot is
// writeSlotIfEmpty / loadSetlist: backup first, empty slots only, checked
// before and after (the raw slot write is not available here on purpose).

import { webMidiSupported, webMidiTransports } from '../vendor/msplus-kit/src/transports/webmidi.js';
import { connectPedal as connectTransports } from '../vendor/msplus-kit/src/connection.js';

export {
  PedalConnection, sendMessages, readCurrentPatch, readSlot, downloadAll, writeSlotIfEmpty, loadSetlist,
  PedalWriteError, slotNumber, slotPosition, sessionEmpty, findEmptyRun, formatLogLine,
} from '../vendor/msplus-kit/src/connection.js';
export { downloadAll as downloadAllPatches } from '../vendor/msplus-kit/src/connection.js';

export const midiSupported = webMidiSupported;

// Ask for MIDI access with SysEx, then try every input/output pair (same
// names first) and keep the first that answers the Identity Request.
// Returns { connection, identity } or throws an Error with a message for the user.
// log(direction, bytes, note) sees every message, for the copyable MIDI log.
export async function connectPedal(log) {
  const transports = await webMidiTransports({ log });
  return connectTransports(transports, { log });
}
