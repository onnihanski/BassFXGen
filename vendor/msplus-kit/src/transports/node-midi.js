// Transports for Node or Electron, using a MIDI module with the node-midi API
// (the `@julusian/midi` or `midi` npm package; msplus-kit does not depend on
// either, so the app installs one and passes it in). Every input/output pair is
// offered, pairs with the same name first. NOT tried with a real pedal yet.
//
//   import midi from '@julusian/midi';
//   const { connection } = await connectPedal(nodeMidiTransports(midi), { log });

export function nodeMidiTransports(midi, { log = () => {} } = {}) {
  const probeIn = new midi.Input();
  const probeOut = new midi.Output();
  const names = (port) => Array.from({ length: port.getPortCount() }, (_, i) => port.getPortName(i));
  const inNames = names(probeIn);
  const outNames = names(probeOut);
  probeIn.closePort?.();
  probeOut.closePort?.();
  log('info', null, `MIDI ports: in [${inNames.join(', ')}], out [${outNames.join(', ')}]`);
  const pairs = [];
  outNames.forEach((outName, o) => inNames.forEach((inName, i) => pairs.push({ i, o, name: outName, sameName: inName === outName })));
  pairs.sort((a, b) => Number(b.sameName) - Number(a.sameName));
  return pairs.map(({ i, o, name }) => {
    let input = null;
    let output = null;
    const open = () => {
      if (output) return;
      output = new midi.Output();
      output.openPort(o);
    };
    return {
      name,
      send(bytes) {
        open();
        output.sendMessage(Array.from(bytes));
      },
      listen(callback) {
        input = new midi.Input();
        input.ignoreTypes(false, true, true); // keep SysEx, drop timing and active sensing
        input.on('message', (_deltaTime, message) => callback(Uint8Array.from(message)));
        input.openPort(i);
      },
      close() {
        input?.closePort();
        output?.closePort();
        input = null;
        output = null;
      },
    };
  });
}
