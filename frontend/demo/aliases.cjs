/*
 * Qué módulo del backend (o de Node) se reemplaza por qué shim en el modo
 * demo. Lo comparten la prueba en Node (test-node.cjs) y vite.demo.config.
 */
const path = require('path');

const SHIMS = path.join(__dirname, 'shims');
const BACKEND = path.join(__dirname, '..', '..', 'backend', 'src');

// Paquetes por nombre
const PAQUETES = {
  express: 'express.js',
  'express-validator': 'express-validator.js',
  bcryptjs: 'bcryptjs.js',
  jsonwebtoken: 'jsonwebtoken.js',
  crypto: 'crypto.js',
  fs: 'fs.js',
  path: 'path.js',
};

// Archivos del backend por ruta (relativa a backend/src)
const ARCHIVOS = {
  'lib/prisma.js': 'prisma.js',
  'lib/ventasAgregadas.js': 'ventasAgregadas.js',
  'lib/mlClient.js': 'mlClient.js',
  'lib/llm/index.js': 'llm.js',
  'lib/rag/respuesta.js': 'lecciones.js',
  'routes/lecciones.routes.js': 'leccionesRutas.js',
  'lib/iaSync.js': 'iaSync.js',
  'utils/mailer.js': 'mailer.js',
  'config/env.js': 'env.js',
  'middlewares/rateLimit.middleware.js': 'rateLimit.js',
};

const norm = (p) => path.resolve(p).toLowerCase();
const porArchivo = new Map(
  Object.entries(ARCHIVOS).map(([rel, shim]) => [norm(path.join(BACKEND, rel)), path.join(SHIMS, shim)])
);

const shimPara = (request, resueltoAbs) => {
  if (PAQUETES[request]) return path.join(SHIMS, PAQUETES[request]);
  if (resueltoAbs) {
    const hit = porArchivo.get(norm(resueltoAbs));
    if (hit) return hit;
  }
  return null;
};

module.exports = { shimPara, SHIMS, BACKEND, PAQUETES, ARCHIVOS };
