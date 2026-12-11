// "Use my AI" (#166): requests for each provider, reading answers, and the
// repair that keeps any AI answer inside the pedal's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PROVIDERS, cleanAiSettings, cleanAiKeys, aiConnection, aiProblem, usableEffects, effectCatalog,
  buildPrompt, buildRequest, replyText, parseAnswer, recipeFromAnswer, askAi, AiError, RECIPE_SCHEMA,
  buildTestRequest, ollamaHasModel, testAi,
} from '../js/ai-tone.js';
import { validateChain } from '../js/rules.js';
import { checkRecipe } from '../js/recipe.js';
import { GAIN_CAP, GAIN_PARAMS } from '../js/generator.js';
import { isSettingKey } from '../js/backup.js';
import { createRng } from '../js/random.js';
import { ALL_PEDAL_DATA } from './helpers/pedal-data.js';

const [B2] = ALL_PEDAL_DATA;
const b2 = usableEffects(B2.effects, B2.pedal);
const byId = (id) => B2.effects.find((e) => e.id === id);

const connection = (provider, extra = {}) => ({ ...aiConnection({ provider }, { [provider]: 'test-key' }), ...extra });

function assertValid(result, data) {
  const errors = validateChain(result.recipe.slots, data.byId, data.pedal);
  assert.deepEqual(errors, [], JSON.stringify(result.recipe));
  assert.ok(checkRecipe(result.recipe, data.byId, data.pedal).recipe);
  for (const slot of result.recipe.slots) {
    const effect = data.byId.get(slot.effectId);
    for (const param of effect.params) {
      const value = slot.values[param.name];
      if (GAIN_PARAMS.includes(param.name) && typeof value === 'number' && param.max > GAIN_CAP && param.min <= GAIN_CAP) {
        assert.ok(value <= GAIN_CAP, `${effect.id} ${param.name} ${value}`);
      }
    }
  }
}

test('settings and keys are cleaned, and the keys never go into a backup', () => {
  assert.deepEqual(cleanAiSettings({ provider: 'nope', models: { claude: ' m ', evil: 'x' }, urls: { ollama: 5 } }),
    { use: false, provider: 'claude', models: { claude: 'm' }, urls: {} });
  assert.deepEqual(cleanAiKeys({ claude: ' k ', other: 'x', openai: '' }), { claude: 'k' });
  assert.equal(isSettingKey('bassfxgen.aiKeys'), false);
  assert.equal(isSettingKey('bassfxgen.ai'), true);
});

test('connection uses the defaults until the user changes them', () => {
  const c = aiConnection({ provider: 'ollama', models: {}, urls: { ollama: 'http://127.0.0.1:11434/' } });
  assert.deepEqual(c, { provider: 'ollama', model: AI_PROVIDERS.ollama.model, url: 'http://127.0.0.1:11434', key: '' });
  assert.equal(aiProblem(c), '');
  assert.match(aiProblem(aiConnection({ provider: 'claude' })), /API key/);
  assert.match(aiProblem(aiConnection({ provider: 'compatible' })), /model/);
  assert.match(aiProblem({ ...c, url: 'localhost' }), /web address/);
});

test('the catalog lists every usable effect with its knobs, and no PEDAL effects by default', () => {
  const text = effectCatalog(b2);
  assert.equal(text.split('\n').length, b2.length);
  assert.ok(!b2.some((e) => e.category === 'PEDAL'));
  assert.ok(usableEffects(B2.effects, B2.pedal, { includePedal: true }).some((e) => e.category === 'PEDAL'));
  assert.match(text, /^dynamic-compressor \| DYNAMIC COMPRESSOR \| DYNAMICS \| SENSE 0\.\.10; ATTACK \[SLOW, FAST\]/m);
  const { system, user } = buildPrompt(' warm 80s chorus ', b2, B2.pedal);
  assert.match(system, /B2 Four, a bass/);
  assert.match(system, /at most 1 BASS AMP/);
  assert.equal(user, 'Describe: warm 80s chorus');
  // Small enough for a local model's context.
  assert.ok(system.length < 40000, `${system.length} characters`);
});

test('requests: Claude, OpenAI, Ollama and OpenAI-compatible', () => {
  const prompt = { system: 'S', user: 'U' };
  const claude = buildRequest(connection('claude'), prompt);
  assert.equal(claude.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(claude.init.headers['x-api-key'], 'test-key');
  assert.equal(claude.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(claude.init.headers['anthropic-version'], '2026-10-21');
  const cb = JSON.parse(claude.init.body);
  assert.equal(cb.model, 'claude-opus-5-5');
  assert.equal(cb.system[0].text, 'S');
  assert.deepEqual(cb.output_config.format, { type: 'json_schema', schema: RECIPE_SCHEMA });
  assert.equal(cb.fallbacks, 'default');
  assert.ok(!('temperature' in cb));
  const plain = buildRequest(connection('claude', { model: 'claude-haiku-4-5' }), prompt);
  assert.ok(!('anthropic-beta' in plain.init.headers));
  assert.ok(!('fallbacks' in JSON.parse(plain.init.body)));

  const openai = buildRequest(connection('openai'), prompt);
  assert.equal(openai.url, 'https://api.openai.com/v1/responses');
  assert.equal(openai.init.headers.authorization, 'Bearer test-key');
  assert.equal(JSON.parse(openai.init.body).text.format.type, 'json_schema');

  const ollama = buildRequest(connection('ollama'), prompt);
  assert.equal(ollama.url, 'http://localhost:11434/api/chat');
  const ob = JSON.parse(ollama.init.body);
  assert.equal(ob.stream, false);
  assert.deepEqual(ob.format, RECIPE_SCHEMA);
  assert.ok(!('authorization' in ollama.init.headers));

  const other = buildRequest({ provider: 'compatible', model: 'm', url: 'http://localhost:1234/v1', key: '' }, prompt);
  assert.equal(other.url, 'http://localhost:1234/v1/chat/completions');
  assert.ok(!('authorization' in other.init.headers));
});

test('answers are read from each provider\'s response shape', () => {
  const json = '{"summary":"s","slots":[]}';
  assert.equal(replyText('claude', { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: json }], stop_reason: 'end_turn' }), json);
  assert.throws(() => replyText('claude', { content: [], stop_reason: 'refusal' }), AiError);
  assert.equal(replyText('openai', { output: [{ type: 'message', content: [{ type: 'output_text', text: json }] }] }), json);
  assert.equal(replyText('ollama', { message: { content: json } }), json);
  assert.equal(replyText('compatible', { choices: [{ message: { content: json } }] }), json);
  assert.deepEqual(parseAnswer('Sure!\n```json\n{"a": 1}\n```'), { a: 1 });
  assert.throws(() => parseAnswer('no idea'), AiError);
  assert.throws(() => parseAnswer('{oops}'), AiError);
});

test('a good answer becomes the recipe, with the reasons', () => {
  const answer = {
    summary: 'Compressed, warm, chorused.',
    slots: [
      { effect: 'dynamic-compressor', why: 'evens out', knobs: [{ name: 'SENSE', value: '6' }, { name: 'ATTACK', value: 'fast' }, { name: 'TONE', value: '50' }, { name: 'VOL', value: '70' }] },
    ],
  };
  const result = recipeFromAnswer(answer, b2, B2.pedal, { provider: 'claude', model: 'm' });
  assert.deepEqual(result.recipe.slots[0].values, { SENSE: 6, ATTACK: 'FAST', TONE: 50, VOL: 70 });
  assert.equal(result.recipe.seed, null);
  assert.deepEqual(result.recipe.ai, { provider: 'claude', model: 'm' });
  assert.equal(result.summary, 'Compressed, warm, chorused.');
  assert.deepEqual(result.why, [{ name: 'DYNAMIC COMPRESSOR', text: 'evens out' }]);
  assert.deepEqual(result.fixes, []);
  assertValid(result, B2);
});

test('a bad answer is repaired: unknown effects, a second amp, range, gain cap, order, missing knobs', () => {
  const amps = b2.filter((e) => e.category === 'BASS AMP');
  const drive = b2.find((e) => e.category === 'DRIVE' && e.params.some((p) => GAIN_PARAMS.includes(p.name) && p.type === 'range' && p.max > GAIN_CAP));
  const gain = drive.params.find((p) => GAIN_PARAMS.includes(p.name));
  const reverb = b2.find((e) => e.category === 'REVERB');
  const answer = {
    slots: [
      { effect: reverb.name.toLowerCase(), knobs: {} },
      { effect: 'Unicorn Fuzz', knobs: [] },
      { effect: amps[0].id, knobs: [] },
      { effect: amps[1].id, knobs: [] },
      { effect: drive.id, knobs: [{ name: gain.name, value: '90' }] },
      { effect: drive.id, knobs: [] },
    ],
  };
  const result = recipeFromAnswer(answer, b2, B2.pedal);
  assert.deepEqual(result.recipe.slots.map((s) => s.effectId), [drive.id, amps[0].id, reverb.id]);
  assert.equal(result.recipe.slots[0].values[gain.name], GAIN_CAP);
  assert.ok(result.fixes.some((f) => f.includes('Unicorn Fuzz')));
  assert.ok(result.fixes.some((f) => f.includes('no room')));
  assert.ok(result.fixes.some((f) => f.includes('gain cap')));
  assert.ok(result.fixes.some((f) => f.includes('second')));
  assert.ok(result.fixes.includes('Put the effects in the usual chain order'));
  assertValid(result, B2);
  assert.throws(() => recipeFromAnswer({ slots: [{ effect: 'nothing' }] }, b2, B2.pedal), AiError);
  assert.throws(() => recipeFromAnswer(null, b2, B2.pedal), AiError);
});

test('delay TIME and MODE stay consistent', () => {
  const delay = B2.effects.find((e) => e.params.some((p) => p.stepsByMode));
  if (!delay) return;
  const time = delay.params.find((p) => p.stepsByMode);
  const result = recipeFromAnswer({ slots: [{ effect: delay.id, knobs: [{ name: time.name, value: '1234' }, { name: time.stepsByMode.param, value: 'SHORT' }] }] }, b2, B2.pedal);
  assertValid(result, B2);
});

test('random answers on every pedal always give a valid recipe or a clear error', () => {
  for (const data of ALL_PEDAL_DATA) {
    const effects = usableEffects(data.effects, data.pedal);
    const rng = createRng(166);
    for (let i = 0; i < 200; i++) {
      const slots = Array.from({ length: rng.int(0, 8) }, () => {
        const effect = rng.pick(effects);
        return {
          effect: rng.next() < 0.1 ? 'made-up' : rng.next() < 0.3 ? effect.name : effect.id,
          knobs: effect.params.filter(() => rng.next() < 0.8).map((p) => ({
            name: rng.next() < 0.2 ? p.name.toLowerCase() : p.name,
            value: p.type === 'list' ? rng.pick([...p.values, 'banana', '']) : String(rng.int(-50, 2000) / (rng.next() < 0.3 ? 10 : 1)),
          })),
        };
      });
      try {
        assertValid(recipeFromAnswer({ slots }, effects, data.pedal), data);
      } catch (err) {
        if (!(err instanceof AiError)) throw err;
      }
    }
  }
});

function fakeFetch(responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { ok: next.status < 300, status: next.status, text: async () => JSON.stringify(next.body) };
  };
  return { fetch, calls };
}

const goodBody = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const goodJson = JSON.stringify({ summary: 'ok', slots: [{ effect: 'dynamic-compressor', why: '', knobs: [] }] });

test('askAi: a full round trip with a fake fetch', async () => {
  const { fetch, calls } = fakeFetch([{ status: 200, body: goodBody(goodJson) }]);
  const result = await askAi('tight funk', { effects: b2, pedal: B2.pedal, connection: connection('claude'), fetch });
  assert.equal(calls.length, 1);
  assert.equal(result.recipe.slots[0].effectId, 'dynamic-compressor');
  assertValid(result, B2);
});

test('askAi: retries without the refusal fallback if Claude turns it down', async () => {
  const { fetch, calls } = fakeFetch([{ status: 400, body: { error: { message: 'unknown beta' } } }, { status: 200, body: goodBody(goodJson) }]);
  await askAi('x', { effects: b2, pedal: B2.pedal, connection: connection('claude'), fetch });
  assert.equal(calls.length, 2);
  assert.ok(!('anthropic-beta' in calls[1].init.headers));
});

test('askAi: clear messages for a missing key, a bad key, and an unreachable Ollama', async () => {
  const ctx = { effects: b2, pedal: B2.pedal };
  await assert.rejects(askAi('x', { ...ctx, connection: aiConnection({ provider: 'openai' }), fetch: () => assert.fail() }), /API key/);
  const bad = fakeFetch([{ status: 401, body: { error: { message: 'invalid x-api-key' } } }]);
  await assert.rejects(askAi('x', { ...ctx, connection: connection('openai'), fetch: bad.fetch }), /did not accept the API key.*invalid x-api-key/);
  const down = fakeFetch([new TypeError('NetworkError')]);
  await assert.rejects(
    askAi('x', { ...ctx, connection: connection('ollama'), fetch: down.fetch, pageOrigin: 'https://onnihanski.github.io' }),
    /OLLAMA_ORIGINS to https:\/\/onnihanski\.github\.io/);
});

test('Test connection: free requests, and Ollama checks the model is installed', async () => {
  assert.equal(buildTestRequest(connection('claude')).url, 'https://api.anthropic.com/v1/models/claude-opus-5-5');
  assert.equal(buildTestRequest(connection('openai')).url, 'https://api.openai.com/v1/models/gpt-6.2-sol');
  assert.equal(buildTestRequest(connection('ollama')).url, 'http://localhost:11434/api/tags');
  assert.ok(ollamaHasModel({ models: [{ name: 'gpt-oss:latest' }] }, 'gpt-oss'));
  assert.ok(!ollamaHasModel({ models: [{ name: 'gpt-oss:20b' }] }, 'gpt-oss'));
  assert.ok(ollamaHasModel({ models: [{ name: 'gpt-oss:20b' }] }, 'gpt-oss:20b'));
  const ok = fakeFetch([{ status: 200, body: { models: [{ name: 'gpt-oss:latest' }] } }]);
  assert.match(await testAi({ connection: connection('ollama'), fetch: ok.fetch }), /Connected to Ollama/);
  const missing = fakeFetch([{ status: 200, body: { models: [] } }]);
  await assert.rejects(testAi({ connection: connection('ollama'), fetch: missing.fetch }), /ollama pull gpt-oss/);
});
