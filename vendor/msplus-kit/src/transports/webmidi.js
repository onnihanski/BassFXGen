// Web MIDI transports for connectPedal (browsers; Firefox needs its site
// permission add-on, Chrome asks once). Every input/output pair is offered,
// pairs with the same name (e.g. "ZOOM B2 FOUR") first.
//
//   const transports = await webMidiTransports({ log });
//   const { connection } = await connectPedal(transports, { log });

export function webMidiSupported() {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

// access: a MIDIAccess object, if the app already has one. Throws an Error
// with a sentence for the user when MIDI is missing or refused.
export async function webMidiTransports({ access, log = () => {} } = {}) {
  if (!access) {
    if (!webMidiSupported()) throw new Error('This browser has no Web MIDI. Use Firefox or Chrome.');
    try {
      access = await navigator.requestMIDIAccess({ sysex: true });
    } catch (err) {
      throw new Error(`MIDI access was refused (${err.name}). Allow MIDI for this page and try again.`);
    }
  }
  return midiAccessPairs(access, log);
}

// The transports for a MIDIAccess-like object ({ inputs, outputs } maps of
// ports with name, send(), onmidimessage). Separate so tests can pass a fake.
export function midiAccessPairs(access, log = () => {}) {
  const inputs = [...access.inputs.values()];
  const outputs = [...access.outputs.values()];
  log('info', null, `MIDI ports: in [${inputs.map((p) => p.name).join(', ')}], out [${outputs.map((p) => p.name).join(', ')}]`);
  const pairs = [];
  for (const output of outputs) {
    for (const input of inputs) pairs.push({ input, output, sameName: input.name === output.name });
  }
  pairs.sort((a, b) => Number(b.sameName) - Number(a.sameName));
  return pairs.map(({ input, output }) => ({
    name: output.name,
    send: (bytes) => output.send(bytes),
    listen: (callback) => { input.onmidimessage = (event) => callback(event.data); },
    close: () => { input.onmidimessage = null; },
  }));
}
