/* Stubs pequeños para módulos de Node que el backend importa. */
const enc = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
const dec = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));

const bcryptjs = {
  hash: async (pw) => `demo$${pw}`,
  hashSync: (pw) => `demo$${pw}`,
  compare: async (pw, hash) => hash === `demo$${pw}`,
  compareSync: (pw, hash) => hash === `demo$${pw}`,
  genSalt: async () => 'demo',
};

const jsonwebtoken = {
  sign: (payload) => `demo.${enc({ ...payload, iat: Date.now() })}`,
  verify: (token) => {
    if (!token || !String(token).startsWith('demo.')) throw new Error('token inválido');
    return dec(String(token).slice(5));
  },
};

const crypto = {
  randomInt: (min, max) => {
    if (max === undefined) {
      max = min;
      min = 0;
    }
    return Math.floor(min + Math.random() * (max - min));
  },
  randomUUID: () =>
    (globalThis.crypto?.randomUUID?.() ||
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      })),
  randomBytes: (n) => ({ toString: () => Array.from({ length: n }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('') }),
};

const fs = { readFileSync: () => '', existsSync: () => false, writeFileSync: () => {} };
const path = {
  join: (...p) => p.filter(Boolean).join('/'),
  resolve: (...p) => p.filter(Boolean).join('/'),
  dirname: (p) => String(p).split('/').slice(0, -1).join('/'),
  basename: (p) => String(p).split('/').pop(),
  sep: '/',
};

const env = {
  port: 4000,
  nodeEnv: 'demo',
  jwtSecret: 'demo',
  jwtExpiresIn: '7d',
  mlServiceUrl: 'demo://ml',
  corsOrigin: '*',
  llmProvider: 'demo',
  ollamaUrl: '',
  ollamaModel: '',
  gmailUser: undefined,
  gmailAppPassword: undefined,
};

// Los correos (código de verificación / recuperación) se muestran en
// pantalla en vez de enviarse: el demo dispara un evento que la UI escucha.
const avisarCodigo = (tipo, destinatario, codigo) => {
  try {
    window.dispatchEvent(new CustomEvent('pymesapp-demo-codigo', { detail: { tipo, destinatario, codigo } }));
  } catch {
    /* fuera del navegador */
  }
};
const mailer = {
  sendResetCodeEmail: async (d, c) => avisarCodigo('recuperación', d, c),
  sendVerificationEmail: async (d, c) => avisarCodigo('verificación', d, c),
};

const llm = {
  createLLMProvider: () => ({
    chat: async () => {
      throw new Error('Modelo de lenguaje no disponible en el modo demo');
    },
  }),
  getLLMProvider: () => llm.createLLMProvider(),
  LLMProvider: class {},
};

const iaSync = { syncVenta: async () => {} };

const passthrough = (_req, _res, next) => next();
const rateLimit = new Proxy({}, { get: () => passthrough });

module.exports = { bcryptjs, jsonwebtoken, crypto, fs, path, env, mailer, llm, iaSync, rateLimit };
