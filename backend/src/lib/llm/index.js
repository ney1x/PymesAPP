const LLMProvider = require('./provider');
const OllamaProvider = require('./ollama');
const env = require('../../config/env');

let _cachedProvider = null;

function createLLMProvider() {
  if (_cachedProvider) return _cachedProvider;

  const providerName = env.llmProvider || 'ollama';

  // El chat lo trata como un modelo caído y sigue con sus respuestas fijas.
  if (providerName === 'ninguno') throw new Error('Chat sin modelo de lenguaje (LLM_PROVIDER=ninguno)');
  if (providerName !== 'ollama') {
    throw new Error(`Proveedor LLM no soportado: ${providerName}. Usa 'ollama' o 'ninguno'.`);
  }

  const baseUrl = env.ollamaUrl || 'http://ollama:11434/v1';
  const model = env.ollamaModel || 'qwen2.5:3b';

  _cachedProvider = new OllamaProvider(baseUrl, model);
  return _cachedProvider;
}

function getLLMProvider() {
  return _cachedProvider;
}

module.exports = { createLLMProvider, getLLMProvider, LLMProvider };