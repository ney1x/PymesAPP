/**
 * Lecciones y preguntas sin respuesta a través de las rutas reales, contra una base
 * MySQL propia que se crea y se borra aquí; sin MySQL se omite.
 */
// Estas pruebas parten de las lecciones apagadas, diga lo que diga el .env local.
process.env.RAG_HABILITADO = 'false';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');

const BASE = `pymes_test_lecciones_${process.pid}`;
const TABLAS = ['leccion', 'fragmento', 'leccion_fragmento', 'pregunta_sin_respuesta'];
const principal = new PrismaClient();
let prisma;
let preguntas;
let servidor;
let tokens;

test.before(async () => {
  try {
    await principal.$executeRawUnsafe(`CREATE DATABASE ${BASE}`);
  } catch (err) {
    if (process.env.CI) throw err;
    return;
  }
  const tablas = [];
  for (const t of TABLAS) tablas.push(Object.values((await principal.$queryRawUnsafe(`SHOW CREATE TABLE ${t}`))[0])[1]);
  // Antes de cargar las rutas: el cliente compartido lee la dirección al crearse.
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${BASE}`;
  process.env.DATABASE_URL = url.href;
  process.env.EMBEDDING_PROVIDER = 'simulado';
  process.env.OLLAMA_URL = 'http://127.0.0.1:1/v1';
  prisma = require('../lib/prisma');
  for (const sql of tablas) await prisma.$executeRawUnsafe(sql);
  preguntas = require('../services/preguntas.service');
  const { signToken } = require('../utils/jwt');
  tokens = { ADMIN: signToken({ id: 1, rol: 'ADMIN' }), COMERCIANTE: signToken({ id: 2, rol: 'COMERCIANTE' }) };
  await new Promise((listo) => { servidor = require('../app').listen(0, '127.0.0.1', listo); });
});
test.after(async () => {
  if (servidor) {
    servidor.close();
    await prisma.$disconnect();
    await principal.$executeRawUnsafe(`DROP DATABASE ${BASE}`);
  }
  await principal.$disconnect();
});

async function pedir(metodo, ruta, cuerpo, rol = 'ADMIN') {
  const r = await fetch(`http://127.0.0.1:${servidor.address().port}/api/lecciones${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(rol && { cookie: `token=${tokens[rol]}` }) },
    body: cuerpo && JSON.stringify(cuerpo),
  });
  return { status: r.status, ...(await r.json()) };
}
const conMysql = (nombre, fn) => test(nombre, async (t) => {
  if (!prisma) return t.skip('sin MySQL');
  await prisma.leccion.deleteMany();
  await prisma.fragmento.deleteMany();
  await prisma.pregunta_sin_respuesta.deleteMany();
  return fn(t);
});
const esperar = async (condicion) => {
  for (let i = 0; i < 100; i += 1) {
    if (await condicion()) return;
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.fail('no se cumplió a tiempo');
};

conMysql('todas las rutas exigen el ADMIN global', async () => {
  for (const [metodo, ruta] of [
    ['GET', '/'], ['POST', '/'], ['PUT', '/1'], ['DELETE', '/1'], ['POST', '/probar'], ['GET', '/preguntas'], ['DELETE', '/preguntas/1'],
  ]) {
    const cuerpo = metodo === 'GET' ? undefined : {};
    assert.equal((await pedir(metodo, ruta, cuerpo, 'COMERCIANTE')).status, 403, `${metodo} ${ruta}`);
    assert.equal((await pedir(metodo, ruta, cuerpo, null)).status, 401, `${metodo} ${ruta}`);
  }
});

conMysql('crear, publicar, listar con su índice, editar y eliminar', async () => {
  const creada = await pedir('POST', '/', { titulo: 'Facturas', contenido: '## Anular\nAsí.' });
  assert.equal(creada.status, 201);
  assert.equal(creada.leccion.estado, 'BORRADOR');
  const { id } = creada.leccion;
  assert.equal((await pedir('PUT', `/${id}`, { estado: 'PUBLICADA' })).status, 200);
  await esperar(async () => (await pedir('GET', '/')).lecciones[0].indiceEstado === 'LISTO');
  const lista = await pedir('GET', '/');
  assert.equal(lista.lecciones[0].fragmentos, 1);
  assert.equal(lista.lecciones[0].contenido, '## Anular\nAsí.');
  assert.deepEqual(lista.configuracion, { habilitado: false, modelo: 'simulado', umbral: 0.5 });
  assert.equal((await pedir('DELETE', `/${id}`)).status, 200);
  assert.equal((await pedir('PUT', `/${id}`, { titulo: 'x' })).status, 404);
  assert.equal((await pedir('PUT', '/abc', { titulo: 'x' })).status, 400);
  assert.equal((await pedir('POST', '/', { titulo: '' })).status, 400);
});

conMysql('probar muestra los fragmentos con su puntaje, lleguen o no al umbral', async () => {
  const { leccion } = await pedir('POST', '/', { titulo: 'Facturas', contenido: '## Anular\nAnular factura.', estado: 'PUBLICADA' });
  await esperar(async () => (await pedir('GET', '/')).lecciones[0].indiceEstado === 'LISTO');
  const buena = await pedir('POST', '/probar', { pregunta: 'anular factura' });
  assert.equal(buena.status, 200);
  assert.deepEqual(buena.fragmentos[0].lecciones, [{ id: leccion.id, titulo: 'Facturas' }]);
  assert.equal(buena.fragmentos[0].supera, true);
  // Sin modelo de chat se entrega la lección tal cual.
  assert.deepEqual(buena.respuesta, { estado: 'respondida', texto: 'Anular\nAnular factura.' });
  const mala = await pedir('POST', '/probar', { pregunta: 'receta pizza' });
  assert.equal(mala.fragmentos.length, 1);
  assert.equal(mala.fragmentos[0].supera, false);
  assert.deepEqual(mala.respuesta, { estado: 'sin_leccion' });
  assert.equal((await pedir('POST', '/probar', { pregunta: ' ' })).status, 400);
  assert.equal((await pedir('GET', '/preguntas')).preguntas.length, 0, 'probar no registra preguntas');
});

conMysql('las preguntas se guardan sin datos personales y las repetidas se cuentan', async () => {
  await preguntas.registrar('¿Le escribo a ana.perez@correo.com o al +57 300 123 4567?');
  await preguntas.registrar('¿Se puede fiar?');
  await preguntas.registrar('  se puede FIAR ');
  await preguntas.registrar('x'.repeat(2000));
  const { preguntas: lista } = await pedir('GET', '/preguntas');
  assert.equal(lista[0].texto, '¿Se puede fiar?');
  assert.equal(lista[0].veces, 2);
  const textos = lista.map((p) => p.texto);
  assert.ok(textos.includes('¿Le escribo a [correo] o al [teléfono]?'));
  assert.ok(textos.every((t) => t.length <= 500));
  assert.deepEqual(Object.keys(lista[0]).sort(), ['createdAt', 'id', 'texto', 'ultimaVez', 'veces']);
  assert.equal((await pedir('DELETE', `/preguntas/${lista[0].id}`)).status, 200);
  assert.equal((await pedir('GET', '/preguntas')).preguntas.length, 2);
  assert.equal((await pedir('DELETE', `/preguntas/${lista[0].id}`)).status, 404);
});

conMysql('conserva las cifras que no son teléfonos', async () => {
  await preguntas.registrar('¿A cuánto vendo algo de $3.000 si compré 24?');
  assert.equal((await pedir('GET', '/preguntas')).preguntas[0].texto, '¿A cuánto vendo algo de $3.000 si compré 24?');
});

conMysql('a los 90 días se borran', async () => {
  await preguntas.registrar('vieja');
  await preguntas.registrar('reciente');
  const hace = (dias) => new Date(Date.now() - dias * 86_400_000);
  await prisma.pregunta_sin_respuesta.updateMany({ where: { texto: 'vieja' }, data: { ultimaVez: hace(91) } });
  await prisma.pregunta_sin_respuesta.updateMany({ where: { texto: 'reciente' }, data: { ultimaVez: hace(89) } });
  await preguntas.purgar();
  assert.deepEqual((await prisma.pregunta_sin_respuesta.findMany()).map((p) => p.texto), ['reciente']);
});
