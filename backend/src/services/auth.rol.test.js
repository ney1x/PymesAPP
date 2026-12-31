/**
 * Nadie elige su propio rol: ni al registrarse ni al editar el perfil. Las
 * peticiones pasan por las rutas reales. No necesita base de datos ni correo:
 * Prisma y el envío se responden desde abajo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// Antes de cargar el servicio, que toma la función al importarse: con
// credenciales de Gmail en el .env, la prueba mandaría correos de verdad.
const mailer = require('../utils/mailer');
mailer.sendVerificationEmail = async () => {};

const prisma = require('../lib/prisma');
const { signToken } = require('../utils/jwt');
const authRoutes = require('../routes/auth.routes');

const DATOS = { nombre: 'Ana', email: 'ana@example.com', password: 'clave-de-prueba', telefono: '300' };

let usuario;
prisma.user.findUnique = async ({ where }) => (
  usuario && (where.id === usuario.id || where.email === usuario.email) ? usuario : null
);
// Como en el esquema: sin rol, la base pone COMERCIANTE.
prisma.user.create = async ({ data }) => {
  usuario = { id: 1, emailVerificado: false, ...data, rol: data.rol ?? 'COMERCIANTE' };
  return usuario;
};
prisma.user.update = async ({ data }) => { usuario = { ...usuario, ...data }; return usuario; };

let servidor;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use(require('cookie-parser')());
  app.use('/auth', authRoutes);
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ message: err.message }));
  await new Promise((listo) => { servidor = app.listen(0, '127.0.0.1', listo); });
});
test.after(() => servidor.close());
test.beforeEach(() => { usuario = null; });

const enviar = (metodo, ruta, cuerpo, headers = {}) => fetch(`http://127.0.0.1:${servidor.address().port}/auth${ruta}`, {
  method: metodo,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(cuerpo),
});

test('registro: enviar rol ADMIN crea un COMERCIANTE', async () => {
  const res = await enviar('POST', '/register', { ...DATOS, rol: 'ADMIN' });
  assert.equal(res.status, 201);
  assert.equal(usuario.rol, 'COMERCIANTE');
});

test('registro: un rol desconocido se ignora, no se guarda ni da error', async () => {
  const res = await enviar('POST', '/register', { ...DATOS, rol: 'OTRO' });
  assert.equal(res.status, 201);
  assert.equal(usuario.rol, 'COMERCIANTE');
});

test('registro: sin rol sigue creando la cuenta con sus datos', async () => {
  const res = await enviar('POST', '/register', DATOS);
  assert.equal(res.status, 201);
  const { nombre, email, telefono, rol, emailVerificado } = usuario;
  assert.deepEqual(
    { nombre, email, telefono, rol, emailVerificado },
    { nombre: 'Ana', email: 'ana@example.com', telefono: '300', rol: 'COMERCIANTE', emailVerificado: false },
  );
});

test('registro: reintentar una cuenta sin verificar le quita el rol ADMIN', async () => {
  usuario = { id: 1, ...DATOS, rol: 'ADMIN', emailVerificado: false };
  const res = await enviar('POST', '/register', { ...DATOS, rol: 'ADMIN' });
  assert.equal(res.status, 201);
  assert.equal(usuario.rol, 'COMERCIANTE');
});

test('registro: no toca a un ADMIN ya verificado', async () => {
  usuario = { id: 1, ...DATOS, rol: 'ADMIN', emailVerificado: true };
  const antes = { ...usuario };
  const res = await enviar('POST', '/register', DATOS);
  assert.equal(res.status, 409);
  assert.deepEqual(usuario, antes);
});

test('perfil: enviar rol no lo cambia', async () => {
  usuario = { id: 1, ...DATOS, rol: 'COMERCIANTE', emailVerificado: true };
  const token = signToken({ id: 1, rol: 'COMERCIANTE', email: DATOS.email });
  const res = await enviar('PUT', '/me', { nombre: 'Ana María', rol: 'ADMIN' }, { Cookie: `token=${token}` });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.rol, 'COMERCIANTE');
  assert.equal(usuario.rol, 'COMERCIANTE');
  assert.equal(usuario.nombre, 'Ana María');
});
