require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'secret-dev',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  mlServiceUrl: process.env.ML_SERVICE_URL || 'http://localhost:8000',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  llmProvider: process.env.LLM_PROVIDER || 'ollama',
  ollamaUrl: process.env.OLLAMA_URL || 'http://ollama:11434/v1',
  ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5:3b',
  embeddingProvider: process.env.EMBEDDING_PROVIDER || 'ollama',
  embeddingModel: process.env.EMBEDDING_MODEL || 'qwen3-embedding:0.6b',
  ragHabilitado: process.env.RAG_HABILITADO === 'true',
  ragUmbral: parseFloat(process.env.RAG_UMBRAL || '0.5'),
  // Parecido desde el que la lección se muestra sin advertir que puede no ser la correcta.
  ragSeguro: parseFloat(process.env.RAG_SEGURO || '0.65'),
  ragRedaccion: process.env.RAG_REDACCION === 'modelo' ? 'modelo' : 'literal',
  gmailUser: process.env.GMAIL_USER,
  gmailAppPassword: process.env.GMAIL_APP_PASSWORD,
};