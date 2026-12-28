/*
 * Cliente HTTP del modo demo. Reemplaza a src/api/client.js (axios) con la
 * misma interfaz: get/post/put/patch/delete que resuelven con el cuerpo de
 * la respuesta o rechazan con Error(message). En vez de ir a la red, le pasa
 * el request al backend real que corre dentro del navegador (server.js).
 */
import server from './server.js';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, data, config = {}) {
  // Latencia corta para que los estados de carga se vean como en la app real.
  await espera(url.startsWith('/chat') ? 450 : 60 + Math.random() * 90);
  const { status, body } = await server.dispatch({ method, url, params: config.params, data });
  if (status >= 400) {
    if (status === 401) {
      localStorage.removeItem('user');
      if (!window.location.hash.startsWith('#/login')) window.location.hash = '#/login';
    }
    throw Object.assign(new Error(body?.message || 'Error en el modo demo'), { status });
  }
  return body;
}

const client = {
  get: (url, config) => call('GET', url, undefined, config),
  delete: (url, config) => call('DELETE', url, undefined, config),
  post: (url, data, config) => call('POST', url, data, config),
  put: (url, data, config) => call('PUT', url, data, config),
  patch: (url, data, config) => call('PATCH', url, data, config),
  interceptors: { request: { use() {} }, response: { use() {} } },
  defaults: { headers: { common: {} } },
};

export default client;
export const demoServer = server;
