/*
 * "Servidor" del modo demo: corre las rutas Express reales del backend
 * dentro del navegador, sobre la base en memoria (shims/prisma.js).
 * El cliente HTTP del frontend (demo/client.js) llama a dispatch() en
 * lugar de hacer requests de red.
 */
const prisma = require('./shims/prisma');
const seedDemo = require('./seed');
const routes = require('../../backend/src/routes');
const { errorHandler } = require('../../backend/src/middlewares/error.middleware');
const ApiError = require('../../backend/src/utils/ApiError');
const prediccionesService = require('../../backend/src/services/predicciones.service');

const TOKEN_KEY = 'pymesapp_demo_token';
let memToken = null;
let seededNow = false;
let readyPromise = null;

prisma.$demo.onEmpty((p) => {
  seedDemo(p);
  seededNow = true;
});

const storage = () => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};
const getToken = () => storage()?.getItem(TOKEN_KEY) ?? memToken;
const setToken = (t) => {
  memToken = t;
  const s = storage();
  if (!s) return;
  if (t) s.setItem(TOKEN_KEY, t);
  else s.removeItem(TOKEN_KEY);
};

// Primera carga: si la base estaba vacía se siembra y se generan las
// predicciones iniciales con el mismo servicio que usa el botón "Generar".
const ready = () => {
  if (!readyPromise) {
    readyPromise = (async () => {
      prisma.$demo.stats();
      if (seededNow) {
        seededNow = false;
        const owner = { id: 1, rol: 'COMERCIANTE', email: 'dueno@pymesapp.demo' };
        const productos = await prisma.producto.findMany({});
        for (const p of productos) {
          await prediccionesService.generarParaProductoInterno(owner, p.id, 7);
        }
        prisma.$demo.save();
      }
    })();
  }
  return readyPromise;
};

const dispatch = async ({ method = 'GET', url, params, data }) => {
  await ready();
  const [pathPart, qs] = String(url).split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') query[k] = String(v);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (status, body) => {
      if (done) return;
      done = true;
      resolve({ status, body: body === undefined ? null : JSON.parse(JSON.stringify(body)) });
    };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        finish(this.statusCode, body);
        return this;
      },
      send(body) {
        finish(this.statusCode, body);
        return this;
      },
      end() {
        finish(this.statusCode, null);
        return this;
      },
      cookie(_name, value) {
        setToken(value);
        return this;
      },
      clearCookie() {
        setToken(null);
        return this;
      },
      on() {},
      setHeader() {},
      set() {},
    };
    const req = {
      method: method.toUpperCase(),
      path: `/${pathPart.replace(/^\/+/, '')}`,
      originalUrl: `/api${url}`,
      url,
      baseUrl: '',
      query,
      params: {},
      body: data === undefined || data === null ? {} : JSON.parse(JSON.stringify(data)),
      cookies: { token: getToken() },
      headers: {},
      get: () => undefined,
      on() {},
      ip: '127.0.0.1',
    };
    const fail = (err) => {
      const e = err || new ApiError(404, `Ruta no encontrada: ${req.method} ${req.originalUrl}`);
      if ((e.statusCode || 500) >= 500) console.error('[demo]', e);
      // errorHandler registra cada error con console.error; en el demo los
      // 4xx son parte del flujo normal (p. ej. "stock insuficiente").
      const original = console.error;
      console.error = () => {};
      try {
        errorHandler(e, req, res, () => {});
      } finally {
        console.error = original;
      }
    };
    try {
      routes(req, res, fail);
    } catch (err) {
      fail(err);
    }
  });
};

const reset = () => {
  setToken(null);
  storage()?.removeItem('user');
  readyPromise = null;
  prisma.$demo.reset();
};

module.exports = { dispatch, reset, ready, prisma };
