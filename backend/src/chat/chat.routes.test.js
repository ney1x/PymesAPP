/**
 * Límites de POST /api/chat: largo del mensaje y frecuencia por usuario. No
 * necesita base de datos: el servicio del chat se sustituye.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const chatService = require('../services/chat.service');
const router = require('./chat.routes');
const { errorHandler } = require('../middlewares/error.middleware');
const { signToken } = require('../utils/jwt');

chatService.procesarMensaje = async () => 'ok';

let server;
let base;
test.before(async () => {
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/chat', router);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/chat`;
});
test.after(() => server.close());

const pedir = async (userId, mensaje, ruta = '', method = 'POST') => {
  const r = await fetch(base + ruta, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: `token=${signToken({ id: userId, rol: 'COMERCIANTE' })}` },
    ...(method === 'POST' ? { body: JSON.stringify({ mensaje }) } : {}),
  });
  return { status: r.status, body: await r.json() };
};

test('un mensaje de más de 500 caracteres se rechaza diciendo el motivo', async () => {
  assert.equal((await pedir(901, 'a'.repeat(500))).status, 200);
  const r = await pedir(901, 'a'.repeat(501));
  assert.equal(r.status, 400);
  assert.match(r.body.message, /500 caracteres/);
});

test('un mensaje vacío o que no es texto explica el motivo', async () => {
  for (const mensaje of ['', undefined, { contains: '' }]) {
    const r = await pedir(902, mensaje);
    assert.equal(r.status, 400);
    assert.equal(r.body.message, 'Mensaje requerido');
  }
});

test('20 mensajes por minuto por usuario; otro usuario no comparte contador', async () => {
  for (let i = 0; i < 20; i += 1) assert.equal((await pedir(903, 'hola')).status, 200, `mensaje ${i + 1}`);
  const r = await pedir(903, 'hola');
  assert.equal(r.status, 429);
  assert.match(r.body.message, /minuto/);
  assert.equal((await pedir(904, 'hola')).status, 200);
  // Borrar el historial no cuenta ni se bloquea.
  assert.equal((await pedir(903, null, '/historial', 'DELETE')).status, 200);
});

test('los botones y el producto creado llegan al cliente, y pymeId solo si es un número', async () => {
  const original = chatService.procesarMensaje;
  const recibidos = [];
  chatService.procesarMensaje = async (user, mensaje, signal, contexto) => {
    recibidos.push(contexto.pymeId);
    return { respuesta: 'Listo', opciones: [{ texto: 'Crear' }], productoCreado: true };
  };
  try {
    for (const pymeId of [3, '4', 'x', { gt: 0 }, -1]) {
      const r = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `token=${signToken({ id: 950, rol: 'COMERCIANTE' })}` },
        body: JSON.stringify({ mensaje: 'crear producto', pymeId }),
      });
      assert.deepEqual(await r.json(), { ok: true, respuesta: 'Listo', opciones: [{ texto: 'Crear' }], productoCreado: true });
    }
  } finally {
    chatService.procesarMensaje = original;
  }
  assert.deepEqual(recibidos, [3, 4, undefined, undefined, undefined]);
});
