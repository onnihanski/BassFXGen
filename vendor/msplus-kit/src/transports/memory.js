// A pretend pedal in memory, for tests and for trying an app without
// hardware. It answers the messages src/connection.js sends the way a B2 FOUR
// did (or, for the slot write, the way zoom-explorer says it does). It is NOT
// a model of the pedal's sound or of every message. Pure.
//
//   const fake = createMemoryPedal({ pedal: PEDALS.b2four, patches, patchesPerBank: 3 });
//   const { connection } = await connectPedal([fake.transport]);
//
// patches: one PTCF Uint8Array per memory slot. fake.patches is that list, live:
// a test may change a slot to pretend someone used the pedal meanwhile.
// fake.received lists every message the pedal got.
// options.faults: { writeOk: false } never confirms writes, { corruptWrites: true }
// stores a changed copy, { silent: true } answers nothing at all.

import { ZOOM_MANUFACTURER_ID } from '../sysex.js';
import { eightToSeven, zoomChecksum, slotWriteMessage, parseSlotPatchDump } from '../patch.js';

const lsbMsb = (n) => [n & 0x7f, (n >> 7) & 0x7f];
const checksum7 = (data) => {
  const sum = zoomChecksum(data);
  return [0, 7, 14, 21, 28].map((shift) => Math.floor(sum / 2 ** shift) & 0x7f);
};

export function createMemoryPedal({
  pedal, patches, patchesPerBank = 3, firmware = '1.00', current = 0, name = `ZOOM ${pedal.midiName}`, faults = {},
}) {
  if (!pedal.midi) throw new Error(`${pedal.name} has no MIDI identity`);
  const id = pedal.midi.deviceId;
  const state = {
    patches: patches.map((p) => Uint8Array.from(p)),
    current,
    received: [],
    listeners: [],
  };

  const zoom = (body) => [0xf0, ZOOM_MANUFACTURER_ID, 0x00, id, ...body, 0xf7];
  const identityReply = () => [
    0xf0, 0x7e, 0x00, 0x06, 0x02, ZOOM_MANUFACTURER_ID, ...pedal.midi.family, ...pedal.midi.model,
    ...Array.from(firmware.padEnd(4, ' ').slice(0, 4), (c) => c.charCodeAt(0)), 0xf7,
  ];
  const currentDump = () => {
    const data = state.patches[state.current];
    return zoom([0x64, 0x12, 0x00, ...lsbMsb(data.length), ...eightToSeven(data), ...checksum7(data)]);
  };
  const numberOf = (bank, program) => bank * patchesPerBank + program;

  function answer(m) {
    if (m[0] === 0xf0 && m[1] === 0x7e && m[3] === 0x06 && m[4] === 0x01) return [identityReply()];
    if (m[1] !== ZOOM_MANUFACTURER_ID || m[3] !== id) return [];
    const command = m[4];
    if (command === 0x50 || command === 0x51) return [zoom([0x00, 0x00])];
    if (command === 0x44) {
      const length = state.patches[0]?.length ?? 0;
      return [zoom([0x43, ...lsbMsb(state.patches.length), ...lsbMsb(length), 0, 0, ...lsbMsb(patchesPerBank), 0, 0])];
    }
    if (command === 0x46 && m[5] === 0x00) {
      const bank = m[7] | (m[8] << 7);
      const program = m[9] | (m[10] << 7);
      const data = state.patches[numberOf(bank, program)];
      if (program >= patchesPerBank || !data) return [];
      return [slotWriteMessage(id, bank, program, data)];
    }
    if (command === 0x45 && m[5] === 0x00) {
      const parsed = parseSlotPatchDump(m);
      const n = parsed ? numberOf(parsed.bank, parsed.program) : -1;
      if (!parsed || !parsed.checksumOk || parsed.program >= patchesPerBank || n >= state.patches.length) return [];
      const stored = Uint8Array.from(parsed.data);
      if (faults.corruptWrites) stored[stored.length - 1] ^= 1;
      state.patches[n] = stored;
      return faults.writeOk === false ? [] : [zoom([0x00, 0x00])];
    }
    if (command === 0x64 && m[5] === 0x13) return [currentDump()];
    if (command === 0x64 && m[5] === 0x20 && m[6] === 0x00) {
      // Effect ID changes answer with the whole patch, other edits are echoed.
      if (m[7] < 0x5f && m[8] === 1) return [currentDump()];
      return [zoom([0x64, 0x20, 0x01, ...m.slice(7, -1)])];
    }
    return [];
  }

  const transport = {
    name,
    send(bytes) {
      const m = Array.from(bytes);
      state.received.push(m);
      if (faults.silent) return;
      for (const reply of answer(m)) {
        setTimeout(() => { for (const listener of state.listeners) listener(Uint8Array.from(reply)); }, 0);
      }
    },
    listen(callback) {
      state.listeners.push(callback);
    },
    close() {
      state.listeners = [];
    },
  };

  return {
    transport,
    get patches() { return state.patches; },
    get received() { return state.received; },
    /** The pedal sends a message by itself (e.g. a knob turned on the pedal). */
    emit(bytes) { for (const listener of state.listeners) listener(Uint8Array.from(bytes)); },
  };
}
