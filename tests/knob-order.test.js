// Share links store knob values by position (js/share-link.js), and list knobs
// by the position of their value. So the knob order and list values of every
// effect are pinned here: if this test fails, links that people have already
// shared (and gallery patches) would open with the wrong values or not at all.
//
// Safe changes: a new effect (no need to pin it), new values at the end of a list.
// Anything else (reordering, renaming, removing a knob, effect or list value)
// needs a new link version that converts old links first; only then update
// tests/fixtures/knob-order.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const pinned = read('tests/fixtures/knob-order.json');
const files = { b2four: 'vendor/msplus-kit/data/b2four/effects.json', g2four: 'vendor/msplus-kit/data/g2four/effects.json', ms60bplus: 'vendor/msplus-kit/data/ms60bplus/effects.json' };

for (const [pedal, file] of Object.entries(files)) {
  test(`${pedal}: every effect keeps the knob order shared links use`, () => {
    const effects = new Map(read(file).effects.map((e) => [e.id, e]));
    for (const [id, knobs] of Object.entries(pinned[pedal])) {
      const effect = effects.get(id);
      assert.ok(effect, `${id} was removed or renamed: old ${pedal} links with it no longer open`);
      assert.equal(effect.params.length, knobs.length, `${id}: number of knobs changed`);
      knobs.forEach((knob, i) => {
        const param = effect.params[i];
        const [name, values] = Array.isArray(knob) ? knob : [knob, null];
        assert.equal(param.name, name, `${id}: knob ${i + 1} was ${name}, is now ${param.name}`);
        if (values) {
          assert.equal(param.type, 'list', `${id} ${name}: was a list knob`);
          assert.deepEqual(param.values.slice(0, values.length), values,
            `${id} ${name}: list values were reordered or changed (adding at the end is fine)`);
        } else {
          assert.notEqual(param.type, 'list', `${id} ${name}: was a range knob`);
        }
      });
    }
  });
}
