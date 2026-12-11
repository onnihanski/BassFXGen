// "Use my AI" for Describe mode (#166): the user's own AI reads the
// description and answers with a recipe. Pure, no DOM: the fetch function is
// passed in, so the whole round trip can be tested with a fake one.
//
// The request carries the current pedal's own effect list and knob ranges
// (msplus-kit data), and the answer is checked and repaired here with the chain
// rules, the knobs' real steps and the gain cap, so whatever the AI says, the
// recipe only has real effects and values the pedal takes. The page calls the
// provider straight from the browser with the user's key; nothing goes through
// a server of ours, and the key is never part of a backup or a share link.

import { categoryFits, categoryRank, sortByOrder } from './rules.js';
import { cappedParam, GAIN_CAP, GAIN_PARAMS } from './generator.js';
import { snapToGrid, linkValues } from './param-grid.js';

// Providers. url: the default server address (editable in the settings).
// key: 'required', 'optional' (some OpenAI-compatible servers want one) or 'none'.
// Model ids are only defaults; the user can type any model their account has.
export const AI_PROVIDERS = {
  claude: {
    label: 'Claude (Anthropic)',
    url: 'https://api.anthropic.com',
    model: 'claude-opus-5-5',
    key: 'required',
    keyHint: 'sk-ant-…',
    keyPage: 'https://console.anthropic.com/settings/keys',
  },
  openai: {
    label: 'OpenAI',
    url: 'https://api.openai.com/v1',
    model: 'gpt-6.2-sol',
    key: 'required',
    keyHint: 'sk-…',
    keyPage: 'https://platform.openai.com/api-keys',
  },
  ollama: {
    label: 'Ollama (on this computer)',
    url: 'http://localhost:11434',
    model: 'gpt-oss',
    key: 'none',
  },
  compatible: {
    label: 'Other (OpenAI-compatible server)',
    url: 'http://localhost:1234/v1',
    model: '',
    key: 'optional',
    keyHint: 'Only if the server asks for one',
  },
};

// use: the "Use my AI" switch in Describe mode.
export const DEFAULT_AI_SETTINGS = { use: false, provider: 'claude', models: {}, urls: {} };

// Settings as saved (bassfxgen.ai), cleaned: unknown providers and non-text
// values go. Keys are kept apart (AI_KEYS_KEY), so a backup never holds them.
export const AI_SETTINGS_KEY = 'bassfxgen.ai';
export const AI_KEYS_KEY = 'bassfxgen.aiKeys';

export function cleanAiSettings(raw) {
  const out = { use: false, provider: DEFAULT_AI_SETTINGS.provider, models: {}, urls: {} };
  if (!raw || typeof raw !== 'object') return out;
  out.use = raw.use === true;
  if (AI_PROVIDERS[raw.provider]) out.provider = raw.provider;
  for (const field of ['models', 'urls']) {
    for (const [id, value] of Object.entries(raw[field] ?? {})) {
      if (AI_PROVIDERS[id] && typeof value === 'string' && value.trim()) out[field][id] = value.trim().slice(0, 200);
    }
  }
  return out;
}

export function cleanAiKeys(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw)) {
    if (AI_PROVIDERS[id] && typeof value === 'string' && value.trim()) out[id] = value.trim();
  }
  return out;
}

// The provider, model, address and key a request uses.
export function aiConnection(settings, keys = {}) {
  const id = AI_PROVIDERS[settings?.provider] ? settings.provider : DEFAULT_AI_SETTINGS.provider;
  const provider = AI_PROVIDERS[id];
  return {
    provider: id,
    model: settings?.models?.[id] || provider.model,
    url: (settings?.urls?.[id] || provider.url).replace(/\/+$/, ''),
    key: keys[id] ?? '',
  };
}

// What is missing before the AI can be asked; '' when it is ready.
export function aiProblem(connection) {
  const provider = AI_PROVIDERS[connection.provider];
  if (provider.key === 'required' && !connection.key) return `Add your ${provider.label} API key in the AI settings.`;
  if (!connection.model) return 'Type a model name in the AI settings.';
  if (!/^https?:\/\/[^\s]+$/i.test(connection.url)) return 'The server address in the AI settings is not a web address.';
  return '';
}

// The effects a recipe may use, as in Random mode: ones with a place in the
// chain order, installed add-ons only, PEDAL effects only with an expression pedal.
export function usableEffects(effects, pedal, { includePedal = false, installedAddons = [] } = {}) {
  const installed = new Set(installedAddons);
  return effects.filter((e) => categoryRank(e.category, pedal) !== -1 &&
    (!e.addon || installed.has(e.id)) && (includePedal || e.category !== 'PEDAL'));
}

function knobText(param) {
  if (param.type === 'list') return `${param.name} [${param.values.join(', ')}]`;
  const capped = cappedParam(param);
  const step = param.step ?? (param.steps || param.stepsByMode ? null : 10 ** -(param.decimals ?? 0));
  const by = step && step !== 1 ? ` step ${step}` : '';
  const cap = capped.max !== param.max ? ` (keep ≤ ${capped.max})` : '';
  const mode = param.stepsByMode ? ` (ms; ${param.stepsByMode.param} follows it)` : '';
  return `${param.name} ${param.min}..${param.max}${by}${cap}${mode}`;
}

// One line per effect: id | NAME | CATEGORY | knobs. Compact, so the whole
// list fits a small local model too.
export function effectCatalog(effects) {
  return effects.map((e) => `${e.id} | ${e.name} | ${e.category} | ${e.params.map(knobText).join('; ')}`).join('\n');
}

// The JSON the AI answers with. Knob values are text, so list values and
// numbers fit one schema that every provider's structured output accepts.
export const RECIPE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'slots'],
  properties: {
    summary: { type: 'string' },
    slots: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['effect', 'why', 'knobs'],
        properties: {
          effect: { type: 'string' },
          why: { type: 'string' },
          knobs: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'value'],
              properties: { name: { type: 'string' }, value: { type: 'string' } },
            },
          },
        },
      },
    },
  },
};

// The system prompt (stable per pedal and effect set, so providers can cache
// it) and the user's request.
export function buildPrompt(text, effects, pedal) {
  const instrument = pedal.instrument === 'guitar' ? 'guitar' : 'bass';
  const limits = Object.entries(pedal.maxPerCategory).map(([c, n]) => `at most ${n} ${c}`).join(', ');
  const system = [
    `You design patches for the Zoom ${pedal.name}, a ${instrument} multi-effects pedal.`,
    `The player describes a sound; answer with a patch that gets close to it using only the effects listed below.`,
    '',
    'Rules:',
    `- 1 to ${pedal.maxEffects} effects (${limits}). Usually 2 to 4 is enough.`,
    `- Use the effect id from the list exactly. Each effect at most once.`,
    `- Put them in this order: ${pedal.categoryOrder.join(' → ')}.`,
    '- Give every knob of each effect a value: a number inside its range, or one of the listed words.',
    `- Gain-type knobs (${GAIN_PARAMS.join(', ')}) stay at or below ${GAIN_CAP}, as noted, to keep noise down.`,
    '- VOL / LEVEL around the middle unless the sound needs otherwise.',
    '- "summary": one or two sentences on how the patch gets the sound. "why": a short reason per effect.',
    '- If the description names a song, band or player, aim for the commonly described tone; it is only a starting point.',
    '- Answer with JSON only, in this shape:',
    '{"summary": "...", "slots": [{"effect": "<id>", "why": "...", "knobs": [{"name": "<KNOB>", "value": "<value>"}]}]}',
    '',
    `Effects (id | name | category | knobs with ranges or [choices]):`,
    effectCatalog(effects),
  ].join('\n');
  return { system, user: `Describe: ${String(text).trim()}` };
}

// Claude models that take the server-side refusal fallback (beta). Others get
// a plain request; a refusal is then shown as an error.
const FALLBACK_MODELS = /^claude-(fable-5|mythos-5|opus-5|sonnet-5-5)/;

// { url, init } for fetch. connection: from aiConnection.
// options.fallback: false leaves the refusal fallback out (askAi retries
// without it if a model or account turns it down).
export function buildRequest(connection, prompt, { fallback: allowFallback = true } = {}) {
  const { provider, model, url, key } = connection;
  const json = (headers, body) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (provider === 'claude') {
    const fallback = allowFallback && FALLBACK_MODELS.test(model);
    return {
      url: `${url}/v1/messages`,
      init: json({
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        // Needed for a call straight from a web page; the key is the user's own.
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
      }, {
        model,
        max_tokens: 16000,
        system: [{ type: 'text', text: prompt.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: prompt.user }],
        output_config: { format: { type: 'json_schema', schema: RECIPE_SCHEMA } },
        ...(fallback ? { fallbacks: 'default' } : {}),
      }),
    };
  }
  if (provider === 'openai') {
    return {
      url: `${url}/responses`,
      init: json({ authorization: `Bearer ${key}` }, {
        model,
        instructions: prompt.system,
        input: prompt.user,
        text: { format: { type: 'json_schema', name: 'recipe', schema: RECIPE_SCHEMA, strict: true } },
      }),
    };
  }
  if (provider === 'ollama') {
    return {
      url: `${url}/api/chat`,
      init: json({}, {
        model,
        stream: false,
        format: RECIPE_SCHEMA,
        messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
      }),
    };
  }
  // Any OpenAI-compatible server (LM Studio, OpenRouter, llama.cpp, …): Chat Completions.
  return {
    url: `${url}/chat/completions`,
    init: json(key ? { authorization: `Bearer ${key}` } : {}, {
      model,
      messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
      response_format: { type: 'json_schema', json_schema: { name: 'recipe', schema: RECIPE_SCHEMA, strict: true } },
    }),
  };
}

// "Test connection": a request that costs nothing (lists models, sends no prompt).
export function buildTestRequest(connection) {
  const { provider, model, url, key } = connection;
  if (provider === 'claude') {
    return {
      url: `${url}/v1/models/${encodeURIComponent(model)}`,
      init: { headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' } },
    };
  }
  if (provider === 'openai') return { url: `${url}/models/${encodeURIComponent(model)}`, init: { headers: { authorization: `Bearer ${key}` } } };
  if (provider === 'ollama') return { url: `${url}/api/tags`, init: {} };
  return { url: `${url}/models`, init: { headers: key ? { authorization: `Bearer ${key}` } : {} } };
}

// Ollama's installed models; true when the chosen one is there (a name with
// no tag means :latest).
export function ollamaHasModel(tags, model) {
  const want = model.includes(':') ? model : `${model}:latest`;
  return (tags?.models ?? []).some((m) => m.name === want || m.model === want || m.name === model);
}

// Runs the test. Returns a message for the page; throws AiError when it fails.
export async function testAi(ctx) {
  const { connection } = ctx;
  const problem = aiProblem(connection);
  if (problem) throw new AiError(problem);
  const { url, init } = buildTestRequest(connection);
  let response;
  try {
    response = await ctx.fetch(url, init);
  } catch {
    throw new AiError(networkMessage(connection, ctx.pageOrigin));
  }
  const bodyText = await response.text();
  if (!response.ok) throw new AiError(errorMessage(connection, response.status, bodyText));
  const label = AI_PROVIDERS[connection.provider].label;
  if (connection.provider === 'ollama') {
    let tags = null;
    try { tags = JSON.parse(bodyText); } catch { /* checked below */ }
    if (!ollamaHasModel(tags, connection.model)) {
      throw new AiError(`Ollama is running, but the model "${connection.model}" is not installed. Run: ollama pull ${connection.model}`);
    }
  }
  return `Connected to ${label}, model ${connection.model}.`;
}

export class AiError extends Error {}

// The answer's text from a provider's response body.
export function replyText(provider, body) {
  if (provider === 'claude') {
    if (body?.stop_reason === 'refusal') throw new AiError('The AI declined this request. Try describing the sound in other words.');
    const text = (body?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (body?.stop_reason === 'max_tokens' && !text.trim().endsWith('}')) throw new AiError('The AI answer was cut off.');
    return text;
  }
  if (provider === 'openai') {
    if (typeof body?.output_text === 'string') return body.output_text;
    const parts = [];
    for (const item of body?.output ?? []) {
      for (const c of item.content ?? []) {
        if (c.type === 'refusal') throw new AiError('The AI declined this request. Try describing the sound in other words.');
        if (c.type === 'output_text') parts.push(c.text);
      }
    }
    return parts.join('');
  }
  if (provider === 'ollama') return body?.message?.content ?? '';
  const message = body?.choices?.[0]?.message;
  if (message?.refusal) throw new AiError('The AI declined this request. Try describing the sound in other words.');
  return message?.content ?? '';
}

// The JSON object in the answer, also when a model wraps it in ``` fences or words.
export function parseAnswer(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new AiError('The AI did not answer with a recipe.');
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    throw new AiError('The AI answer was not readable JSON.');
  }
}

const norm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

function findEffect(ref, effects) {
  const key = String(ref ?? '').trim();
  return effects.find((e) => e.id === key) ??
    effects.find((e) => e.id === key.toLowerCase()) ??
    effects.find((e) => norm(e.name) === norm(key));
}

// knobs: [{ name, value }] (the schema) or { NAME: value } (what some models write).
function knobMap(knobs) {
  const map = new Map();
  if (Array.isArray(knobs)) {
    for (const k of knobs) if (k && typeof k === 'object') map.set(norm(k.name), k.value);
  } else if (knobs && typeof knobs === 'object') {
    for (const [name, value] of Object.entries(knobs)) map.set(norm(name), value);
  }
  return map;
}

function middle(list) {
  return list[Math.floor((list.length - 1) / 2)];
}

// One knob's value: the AI's, made valid; or the middle when it gave none.
// Returns { value, note, missing } (note: what was changed, or '').
function knobValue(effect, param, raw) {
  const label = `${effect.name} ${param.name}`;
  if (param.type === 'list') {
    const values = cappedParam(param).values;
    if (raw === undefined || raw === null || raw === '') return { value: middle(values), note: '', missing: true };
    const exact = values.find((v) => norm(v) === norm(raw));
    if (exact !== undefined) return { value: exact, note: '' };
    const n = Number(raw);
    if (Number.isFinite(n) && values.some((v) => Number.isFinite(Number(v)))) {
      const numeric = values.filter((v) => Number.isFinite(Number(v)));
      const near = numeric.reduce((a, b) => (Math.abs(Number(b) - n) < Math.abs(Number(a) - n) ? b : a));
      return { value: near, note: `${label} ${raw} → ${near}` };
    }
    return { value: middle(values), note: `${label} "${raw}" is not a choice, set to ${middle(values)}` };
  }
  const capped = cappedParam(param);
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(n)) {
    const mid = snapToGrid(param, (capped.min + capped.max) / 2);
    const missing = raw === undefined || raw === null || raw === '';
    return { value: mid, note: missing ? '' : `${label} "${raw}" is not a number, set to ${mid}`, missing };
  }
  const clamped = Math.min(capped.max, Math.max(capped.min, n));
  const value = snapToGrid(param, clamped);
  let note = '';
  if (n > capped.max && capped.max < param.max) note = `${label} ${n} → ${value} (gain cap)`;
  else if (clamped !== n) note = `${label} ${n} is out of range, set to ${value}`;
  return { value, note };
}

// The AI's answer as a recipe for the card. effects: the usable ones
// (usableEffects). Returns { recipe, summary, why: [{ name, text }], fixes: [text] }.
// Throws AiError when no usable effect is left.
export function recipeFromAnswer(answer, effects, pedal, meta = {}) {
  const fixes = [];
  const chosen = [];
  const slots = Array.isArray(answer?.slots) ? answer.slots : [];
  for (const slot of slots) {
    const effect = findEffect(slot?.effect ?? slot?.effectId ?? slot?.id ?? slot?.name, effects);
    if (!effect) {
      fixes.push(`Left out "${String(slot?.effect ?? '?').slice(0, 40)}": not an effect this pedal can use here`);
      continue;
    }
    if (chosen.some((c) => c.effect.id === effect.id)) {
      fixes.push(`Left out a second ${effect.name}`);
      continue;
    }
    if (!categoryFits(effect.category, chosen.map((c) => c.category), pedal)) {
      fixes.push(`Left out ${effect.name}: no room for it (${pedal.name} limits)`);
      continue;
    }
    const given = knobMap(slot.knobs ?? slot.values);
    const values = {};
    let missing = 0;
    for (const param of effect.params) {
      const knob = knobValue(effect, param, given.get(norm(param.name)));
      values[param.name] = knob.value;
      if (knob.note) fixes.push(knob.note);
      if (knob.missing) missing++;
    }
    if (missing) fixes.push(`${effect.name}: ${missing === effect.params.length ? 'no knobs given, all' : `${missing} knob${missing > 1 ? 's' : ''} not given,`} set to the middle`);
    chosen.push({
      effect,
      category: effect.category,
      values: linkValues(effect, values),
      why: typeof slot.why === 'string' ? slot.why.trim().slice(0, 300) : '',
    });
  }
  if (!chosen.length) throw new AiError('The AI answer had no effects this pedal can use.');

  const ordered = sortByOrder(chosen, pedal);
  if (ordered.some((c, i) => c !== chosen[i])) fixes.push('Put the effects in the usual chain order');
  return {
    recipe: {
      pedal: pedal.id,
      seed: null,
      ai: { provider: meta.provider ?? '', model: meta.model ?? '' },
      slots: ordered.map((c) => ({
        effectId: c.effect.id, name: c.effect.name, category: c.effect.category, values: c.values, locked: false,
      })),
    },
    summary: typeof answer?.summary === 'string' ? answer.summary.trim().slice(0, 600) : '',
    why: ordered.filter((c) => c.why).map((c) => ({ name: c.effect.name, text: c.why })),
    fixes,
  };
}

// A short, useful message for a failed call.
export function errorMessage(connection, status, bodyText = '') {
  const label = AI_PROVIDERS[connection.provider].label;
  let detail = '';
  try {
    const body = JSON.parse(bodyText);
    detail = body?.error?.message ?? body?.error ?? body?.message ?? '';
    if (typeof detail !== 'string') detail = '';
  } catch { /* not JSON */ }
  detail = detail.slice(0, 200);
  if (status === 401 || status === 403) return `${label} did not accept the API key. Check it in the AI settings.${detail ? ` (${detail})` : ''}`;
  if (status === 404) return `${label} does not know the model "${connection.model}", or the address is wrong.${detail ? ` (${detail})` : ''}`;
  if (status === 429) return `${label} says too many requests or no credit left. Try again later.${detail ? ` (${detail})` : ''}`;
  return `${label} answered with an error ${status}.${detail ? ` ${detail}` : ''}`;
}

// When fetch itself fails (no answer at all): for a local server the usual
// cause is that it isn't running or doesn't allow this page (OLLAMA_ORIGINS).
export function networkMessage(connection, pageOrigin = '') {
  if (connection.provider === 'ollama') {
    return `Could not reach Ollama at ${connection.url}. Is it running? It also has to allow this page: ` +
      `set OLLAMA_ORIGINS${pageOrigin ? ` to ${pageOrigin}` : ''} and restart Ollama (see "Using Ollama" in the AI settings).`;
  }
  if (connection.provider === 'compatible') {
    return `Could not reach ${connection.url}. Is the server running, and does it allow requests from this page (CORS)?`;
  }
  return `Could not reach ${AI_PROVIDERS[connection.provider].label}. Check your connection.`;
}

// The whole round trip. ctx: { effects (usable), pedal, connection, fetch, pageOrigin, signal }.
// Returns recipeFromAnswer's result; throws AiError with a message for the page.
export async function askAi(text, ctx) {
  const { connection } = ctx;
  const problem = aiProblem(connection);
  if (problem) throw new AiError(problem);
  const prompt = buildPrompt(text, ctx.effects, ctx.pedal);
  const send = async (options) => {
    const { url, init } = buildRequest(connection, prompt, options);
    try {
      const response = await ctx.fetch(url, { ...init, signal: ctx.signal });
      return { response, bodyText: await response.text(), init };
    } catch (err) {
      if (err?.name === 'AbortError') throw new AiError('Stopped.');
      throw new AiError(networkMessage(connection, ctx.pageOrigin));
    }
  };
  let { response, bodyText, init } = await send();
  if (response.status === 400 && 'anthropic-beta' in init.headers) ({ response, bodyText } = await send({ fallback: false }));
  if (!response.ok) throw new AiError(errorMessage(connection, response.status, bodyText));
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    throw new AiError('The AI server sent something that is not JSON.');
  }
  const answer = parseAnswer(replyText(connection.provider, body));
  return recipeFromAnswer(answer, ctx.effects, ctx.pedal, { provider: connection.provider, model: connection.model });
}
