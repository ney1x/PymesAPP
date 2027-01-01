const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../../config/env');
const { createLLMProvider } = require('./index');

test('LLM_PROVIDER: "ninguno" y uno desconocido fallan con su motivo; "ollama" sigue igual', () => {
  const original = env.llmProvider;
  try {
    env.llmProvider = 'ninguno';
    assert.throws(createLLMProvider, /sin modelo de lenguaje/);
    env.llmProvider = 'otro';
    assert.throws(createLLMProvider, /no soportado: otro/);
    env.llmProvider = 'ollama';
    assert.equal(createLLMProvider().constructor.name, 'OllamaProvider');
  } finally {
    env.llmProvider = original;
  }
});
