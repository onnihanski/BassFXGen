// "Use my AI" switch and AI settings in Describe mode (#166). The logic is in
// js/ai-tone.js; this file reads and saves the settings and calls it.
//
// Saved: bassfxgen.ai (switch, provider, models, addresses; in backups) and
// bassfxgen.aiKeys (API keys; never in backups, only when "Remember" is ticked).

import {
  AI_PROVIDERS, AI_SETTINGS_KEY, AI_KEYS_KEY, cleanAiSettings, cleanAiKeys, aiConnection, aiProblem,
  askAi, testAi, AiError,
} from './ai-tone.js';

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved; it still works for this visit.
  }
}

// onSwitch(): called when "Use my AI" is turned on or off (the page updates labels).
export function initAi({ onSwitch = () => {} } = {}) {
  const $ = (id) => document.getElementById(id);
  const els = {
    use: $('describe-ai'),
    name: $('describe-ai-name'),
    settings: $('ai-settings'),
    provider: $('ai-provider'),
    model: $('ai-model'),
    urlField: $('ai-url-field'),
    url: $('ai-url'),
    keyField: $('ai-key-field'),
    key: $('ai-key'),
    rememberField: $('ai-remember-field'),
    remember: $('ai-remember'),
    keyHelp: $('ai-key-help'),
    keyPage: $('ai-key-page'),
    test: $('ai-test'),
    forget: $('ai-forget'),
    status: $('ai-status'),
  };
  if (!els.use) return null;

  let settings = cleanAiSettings(readJson(AI_SETTINGS_KEY));
  const storedKeys = readJson(AI_KEYS_KEY);
  let keys = cleanAiKeys(storedKeys);
  els.remember.checked = storedKeys === null || Object.keys(keys).length > 0;

  for (const origin of document.querySelectorAll('.ai-origin')) origin.textContent = location.origin;
  els.provider.replaceChildren(...Object.entries(AI_PROVIDERS).map(([id, p]) => new Option(p.label, id)));

  const connection = () => aiConnection(settings, keys);
  const say = (text, error = false) => {
    els.status.textContent = text;
    els.status.classList.toggle('error', error);
  };

  function saveSettings() {
    writeJson(AI_SETTINGS_KEY, settings);
  }

  function saveKeys() {
    writeJson(AI_KEYS_KEY, els.remember.checked && Object.keys(keys).length ? keys : null);
  }

  // The fields for the chosen provider.
  function fill() {
    const id = settings.provider;
    const provider = AI_PROVIDERS[id];
    const c = connection();
    els.provider.value = id;
    els.model.value = c.model;
    els.model.placeholder = provider.model || 'e.g. the model name the server lists';
    els.url.value = settings.urls[id] ?? '';
    els.url.placeholder = provider.url;
    // Cloud providers: the address only matters for a proxy, so it stays out of the way.
    els.urlField.hidden = id === 'claude' || id === 'openai';
    els.keyField.hidden = provider.key === 'none';
    els.rememberField.hidden = provider.key === 'none';
    els.forget.hidden = provider.key === 'none';
    els.key.value = keys[id] ?? '';
    els.key.placeholder = provider.keyHint ?? '';
    els.keyHelp.hidden = !provider.keyPage;
    if (provider.keyPage) {
      els.keyPage.href = provider.keyPage;
      els.keyPage.textContent = provider.keyPage.replace(/^https:\/\//, '');
    }
    els.use.checked = settings.use;
    updateName();
  }

  function updateName() {
    const c = connection();
    const problem = aiProblem(c);
    els.name.textContent = settings.use
      ? (problem ? 'Needs setting up' : `${AI_PROVIDERS[c.provider].label}, ${c.model}`)
      : '';
  }

  els.use.addEventListener('change', () => {
    settings.use = els.use.checked;
    saveSettings();
    updateName();
    if (settings.use && aiProblem(connection())) {
      els.settings.open = true;
      say(aiProblem(connection()), true);
    }
    onSwitch();
  });
  els.provider.addEventListener('change', () => {
    settings.provider = els.provider.value;
    saveSettings();
    say('');
    fill();
  });
  els.model.addEventListener('change', () => {
    const value = els.model.value.trim();
    if (value && value !== AI_PROVIDERS[settings.provider].model) settings.models[settings.provider] = value;
    else delete settings.models[settings.provider];
    saveSettings();
    fill();
  });
  els.url.addEventListener('change', () => {
    const value = els.url.value.trim();
    if (value) settings.urls[settings.provider] = value;
    else delete settings.urls[settings.provider];
    saveSettings();
    updateName();
  });
  els.key.addEventListener('change', () => {
    const value = els.key.value.trim();
    if (value) keys[settings.provider] = value;
    else delete keys[settings.provider];
    saveKeys();
    updateName();
    say(value ? 'Key saved.' : '');
  });
  els.remember.addEventListener('change', () => {
    saveKeys();
    say(els.remember.checked ? 'The key is kept in this browser.' : 'The key is kept only until you close this page.');
  });
  els.forget.addEventListener('click', () => {
    delete keys[settings.provider];
    saveKeys();
    fill();
    say('Key removed from this browser.');
  });
  els.test.addEventListener('click', async () => {
    els.test.disabled = true;
    say('Testing…');
    try {
      say(await testAi({ connection: connection(), fetch: window.fetch.bind(window), pageOrigin: location.origin }));
    } catch (err) {
      say(err instanceof AiError ? err.message : String(err), true);
    } finally {
      els.test.disabled = false;
    }
  });

  fill();

  let controller = null;
  return {
    isOn: () => settings.use,
    label: () => AI_PROVIDERS[connection().provider].label,
    // Asks the AI. effects: the usable ones; a newer ask stops an older one.
    async ask(text, effects, pedal) {
      controller?.abort();
      controller = new AbortController();
      try {
        return await askAi(text, {
          effects, pedal, connection: connection(), fetch: window.fetch.bind(window),
          pageOrigin: location.origin, signal: controller.signal,
        });
      } catch (err) {
        if (aiProblem(connection())) els.settings.open = true;
        throw err instanceof AiError ? err : new AiError(String(err?.message ?? err));
      }
    },
  };
}
