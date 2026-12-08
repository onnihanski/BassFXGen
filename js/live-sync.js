// Live mode: keep the pedal's current patch in step with the recipe card by
// sending only what changed. Pure (no DOM, no MIDI), so it can be tested.
//
// "known" is what we believe the pedal has now: a Map from a parameter key
// ("slot:param", e.g. "2:5") to its value bytes as hex. null = we don't know
// (just connected, or the pedal switched patch), so everything is sent.

import { parseParamAck, PARAM_EFFECT_ID, NAME_SLOT } from './zoom-sysex.js';

// Parameter edits are F0 52 00 <id> 64 20 00 <slot> <param> <5 value bytes> F7.
function isParamEdit(b) {
  return b.length === 15 && b[4] === 0x64 && b[5] === 0x20 && b[6] === 0x00;
}

export function paramKey(bytes) {
  const b = Array.from(bytes);
  return isParamEdit(b) ? `${b[7]}:${b[8]}` : null;
}

function valueHex(bytes) {
  return Array.from(bytes).slice(9, 14).join(' ');
}

// The messages (from recipeToMessages) that must go out so the pedal matches.
// - A parameter is skipped when the pedal already has that value.
// - When a slot gets a new effect, the pedal resets that slot's knobs to the
//   effect's own defaults, so every later message for that slot is sent.
// - "Parameter edit enable" (not a parameter) is sent only when known is null.
export function liveDiff(messages, known) {
  const out = [];
  const resetSlots = new Set();
  for (const message of messages) {
    const key = paramKey(message.bytes);
    if (key === null) {
      if (known === null) out.push(message);
      continue;
    }
    const slot = Number(key.split(':')[0]);
    const param = Number(key.split(':')[1]);
    const same = known !== null && known.get(key) === valueHex(message.bytes);
    if (param === PARAM_EFFECT_ID && slot < NAME_SLOT && !same) resetSlots.add(slot);
    if (!same || resetSlots.has(slot)) out.push(message);
  }
  return out;
}

// The new "known" after sending: ok[i] says if messages[i] went through
// (a required reply came, or no reply was required).
export function applySent(known, messages, ok) {
  const next = new Map(known ?? []);
  messages.forEach((message, i) => {
    const key = paramKey(message.bytes);
    if (key === null) return;
    if (ok[i]) {
      next.set(key, valueHex(message.bytes));
    } else {
      // Not sure what the pedal has here, so send it again next time. A failed
      // effect change leaves the whole slot unknown.
      next.delete(key);
      const [slot, param] = key.split(':').map(Number);
      if (param === PARAM_EFFECT_ID) {
        for (const k of [...next.keys()]) if (k.startsWith(`${slot}:`)) next.delete(k);
      }
    }
  });
  return next;
}

// A message the pedal sent by itself (not an answer we waited for).
// Returns the new "known": a knob turned on the pedal updates it; a patch
// change on the pedal (MIDI Program Change) makes it unknown (null).
export function applyIncoming(known, data) {
  const d = Array.from(data);
  if ((d[0] & 0xf0) === 0xc0) return null;
  if (known === null) return null;
  const ack = parseParamAck(d);
  if (ack === null) return known;
  const next = new Map(known);
  next.set(`${ack.slot}:${ack.param}`, d.slice(9, 14).join(' '));
  return next;
}
