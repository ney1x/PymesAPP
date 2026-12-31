/**
 * Indexado de lecciones contra MySQL de verdad, en una base aparte que se crea y
 * se borra aquí; sin MySQL se omite.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const prisma = require('../lib/prisma');
const { crearIndexador } = require('../lib/rag/indexador');
const { crearEmbeddings, desdeBuffer } = require('../lib/rag/embeddings');
const { crearBuscador } = require('../lib/rag/busqueda');
const { crearLecciones } = require('./lecciones.service');

const BASE = `pymes_test_rag_${process.pid}`;
const TABLAS = ['leccion', 'fragmento', 'leccion_fragmento'];
let db;

test.before(async () => {
  try {
    await prisma.$executeRawUnsafe(`CREATE DATABASE ${BASE}`);
  } catch (err) {
    if (process.env.CI) throw err;
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${BASE}`;
  db = new PrismaClient({ datasources: { db: { url: url.href } } });
  // SHOW CREATE y no LIKE: LIKE no copia las claves foráneas.
  for (const t of TABLAS) {
    const [fila] = await prisma.$queryRawUnsafe(`SHOW CREATE TABLE ${t}`);
    await db.$executeRawUnsafe(Object.values(fila)[1]);
  }
});
test.after(async () => {
  if (db) {
    await db.$disconnect();
    await prisma.$executeRawUnsafe(`DROP DATABASE ${BASE}`);
  }
  await prisma.$disconnect();
});

const simulado = crearEmbeddings({ proveedor: 'simulado' });
// Registra los textos calculados y permite intervenir antes de responder.
function armar({ modelo = 'simulado', antes = async () => {} } = {}) {
  const calculados = [];
  let hora = new Date('2026-12-31T12:00:00Z');
  const indexador = crearIndexador({
    db,
    ahora: () => hora,
    embeddings: {
      modelo,
      embed: async (textos) => {
        await antes(textos);
        calculados.push(...textos);
        return simulado.embed(textos);
      },
    },
  });
  return {
    calculados,
    indexador,
    avanzar: (ms) => { hora = new Date(hora.getTime() + ms); },
    lecciones: crearLecciones({ db, alCambiar: () => {} }),
  };
}
const conMysql = (nombre, fn) => test(nombre, async (t) => {
  if (!db) return t.skip('sin MySQL');
  await db.leccion.deleteMany();
  await db.fragmento.deleteMany();
  return fn(t);
});
const textosDe = async (id) => (await db.leccion_fragmento.findMany({
  where: { leccionId: id }, orderBy: { orden: 'asc' }, include: { fragmento: true },
})).map((f) => f.fragmento.texto);
const leer = (id) => db.leccion.findUnique({ where: { id } });

const COMUN = '## Permisos\nSolo el dueño puede hacerlo.';
const publicada = (titulo, contenido) => ({ titulo, contenido, estado: 'PUBLICADA' });

conMysql('publicar indexa y vincula cada vector con su lección; el borrador no se indexa', async () => {
  const { lecciones, indexador, calculados } = armar();
  const l = await lecciones.crear(publicada('Facturas', `## Crear\nPaso uno.\n${COMUN}`));
  const b = await lecciones.crear({ titulo: 'Borrador', contenido: 'Secreto.' });
  await indexador.procesarPendientes();
  assert.deepEqual(await textosDe(l.id), ['## Crear\nPaso uno.', COMUN]);
  assert.equal((await leer(l.id)).indiceEstado, 'LISTO');
  assert.deepEqual(await textosDe(b.id), []);
  assert.equal(calculados.length, 2);
  const f = await db.fragmento.findFirst({ where: { texto: COMUN } });
  assert.equal(f.modelo, 'simulado');
  const [esperado] = await simulado.embed([COMUN]);
  assert.equal(f.dimension, esperado.length);
  assert.deepEqual(desdeBuffer(f.vector), esperado);
});

conMysql('dos lecciones comparten el fragmento repetido y borrar una no afecta a la otra', async () => {
  const { lecciones, indexador, calculados } = armar();
  const a = await lecciones.crear(publicada('A', `## Uno\nx\n${COMUN}`));
  const b = await lecciones.crear(publicada('B', `## Dos\ny\n${COMUN}`));
  await indexador.procesarPendientes();
  assert.equal(calculados.filter((t) => t === COMUN).length, 1);
  assert.equal(await db.fragmento.count({ where: { texto: COMUN } }), 1);
  await lecciones.eliminar(a.id);
  await indexador.procesarPendientes();
  assert.deepEqual(await textosDe(b.id), ['## Dos\ny', COMUN]);
  assert.equal(await db.fragmento.count(), 2, 'el fragmento que nadie usa se borra');
});

conMysql('editar calcula solo lo que cambió y conserva el orden nuevo', async () => {
  const { lecciones, indexador, calculados } = armar();
  const l = await lecciones.crear(publicada('A', `## Uno\nx\n${COMUN}`));
  await indexador.procesarPendientes();
  calculados.length = 0;
  await lecciones.actualizar(l.id, { contenido: `${COMUN}\n## Uno\nz` });
  await indexador.procesarPendientes();
  assert.deepEqual(calculados, ['## Uno\nz']);
  assert.deepEqual(await textosDe(l.id), [COMUN, '## Uno\nz']);
  await indexador.procesarPendientes();
  assert.equal(calculados.length, 1, 'sin cambios no recalcula');
});

conMysql('pasar a borrador la retira al momento, sin esperar al indexador', async () => {
  const { lecciones, indexador } = armar();
  const l = await lecciones.crear(publicada('A', 'x'));
  await indexador.procesarPendientes();
  await lecciones.actualizar(l.id, { estado: 'BORRADOR' });
  assert.deepEqual(await textosDe(l.id), []);
});

conMysql('si falla guarda el error, espera más cada vez y no bloquea a las demás', async () => {
  let caido = true;
  const { lecciones, indexador, avanzar } = armar({
    antes: async (textos) => { if (caido && textos[0].includes('falla')) throw new Error('Ollama caído'); },
  });
  const mala = await lecciones.crear(publicada('A', 'falla'));
  const buena = await lecciones.crear(publicada('B', 'bien'));
  await indexador.procesarPendientes();
  let estado = await leer(mala.id);
  assert.equal(estado.indiceEstado, 'ERROR');
  assert.match(estado.indiceError, /Ollama caído/);
  assert.equal((await leer(buena.id)).indiceEstado, 'LISTO');
  await indexador.procesarPendientes();
  assert.equal((await leer(mala.id)).indiceIntentos, 1, 'antes de tiempo no reintenta');
  avanzar(30_000);
  await indexador.procesarPendientes();
  estado = await leer(mala.id);
  assert.equal(estado.indiceIntentos, 2);
  avanzar(30_000);
  await indexador.procesarPendientes();
  assert.equal((await leer(mala.id)).indiceIntentos, 2, 'el segundo plazo es mayor');
  caido = false;
  avanzar(30_000);
  await indexador.procesarPendientes();
  estado = await leer(mala.id);
  assert.deepEqual([estado.indiceEstado, estado.indiceIntentos, estado.indiceError], ['LISTO', 0, null]);
});

conMysql('si el indexado de una edición falla, sigue activo el contenido anterior', async () => {
  let caido = false;
  const { lecciones, indexador } = armar({ antes: async () => { if (caido) throw new Error('caído'); } });
  const l = await lecciones.crear(publicada('A', '## S\nviejo'));
  await indexador.procesarPendientes();
  caido = true;
  await lecciones.actualizar(l.id, { contenido: '## S\nnuevo' });
  await indexador.procesarPendientes();
  assert.deepEqual(await textosDe(l.id), ['## S\nviejo']);
});

conMysql('una edición durante el cálculo no queda pisada por el texto viejo', async () => {
  let editar;
  const { lecciones, indexador } = armar({ antes: async () => { const e = editar; editar = null; if (e) await e(); } });
  const l = await lecciones.crear(publicada('A', '## S\nviejo'));
  editar = () => lecciones.actualizar(l.id, { contenido: '## S\nnuevo' });
  await indexador.procesarPendientes();
  assert.deepEqual(await textosDe(l.id), ['## S\nnuevo']);
  editar = () => lecciones.actualizar(l.id, { estado: 'BORRADOR' });
  await lecciones.actualizar(l.id, { contenido: '## S\notro' });
  await indexador.procesarPendientes();
  assert.deepEqual(await textosDe(l.id), [], 'retirada durante el cálculo');
});

conMysql('dos llamadas simultáneas no calculan dos veces', async () => {
  const { lecciones, indexador, calculados } = armar();
  await lecciones.crear(publicada('A', 'x'));
  await Promise.all([indexador.procesarPendientes(), indexador.procesarPendientes()]);
  assert.equal(calculados.length, 1);
});

conMysql('cambiar de modelo reindexa todo y borra los vectores viejos', async () => {
  const { lecciones, indexador } = armar();
  await lecciones.crear(publicada('A', 'x'));
  await indexador.procesarPendientes();
  await armar({ modelo: 'bge-m3' }).indexador.procesarPendientes();
  assert.deepEqual((await db.fragmento.findMany()).map((f) => f.modelo), ['bge-m3']);
});

conMysql('valida los datos, ignora campos ajenos y avisa tras cada cambio', async () => {
  let avisos = 0;
  const lecciones = crearLecciones({ db, alCambiar: () => { avisos += 1; } });
  await assert.rejects(lecciones.crear({ titulo: ' ', contenido: 'x' }), { statusCode: 400 });
  await assert.rejects(lecciones.crear(publicada('A', ' ')), { statusCode: 400 });
  await assert.rejects(lecciones.crear({ titulo: 'A', contenido: 'x', estado: 'OTRO' }), { statusCode: 400 });
  await assert.rejects(lecciones.actualizar(999999, { titulo: 'A' }), { statusCode: 404 });
  await assert.rejects(lecciones.eliminar(999999), { statusCode: 404 });
  assert.equal(avisos, 0);
  const l = await lecciones.crear({ titulo: ' A ', contenido: '', version: 50, indiceEstado: 'LISTO' });
  assert.deepEqual([l.titulo, l.estado, l.version, l.indiceEstado], ['A', 'BORRADOR', 1, 'PENDIENTE']);
  await assert.rejects(lecciones.actualizar(l.id, { estado: 'PUBLICADA' }), { statusCode: 400 });
  await lecciones.actualizar(l.id, { contenido: 'x', estado: 'PUBLICADA' });
  await lecciones.eliminar(l.id);
  assert.equal(avisos, 3);
});

conMysql('retirar y editar a la vez no vuelve a publicar la lección', async () => {
  const { lecciones } = armar();
  for (let i = 0; i < 20; i += 1) {
    const l = await lecciones.crear(publicada('A', 'x'));
    await Promise.all([
      lecciones.actualizar(l.id, { estado: 'BORRADOR' }),
      lecciones.actualizar(l.id, { contenido: 'y' }),
    ]);
    const { estado, contenido } = await leer(l.id);
    assert.deepEqual([estado, contenido], ['BORRADOR', 'y']);
  }
});

conMysql('si todas fallan la pasada termina aunque ya haya vencido el plazo', async () => {
  let intentos = 0;
  const { lecciones, indexador, avanzar } = armar({
    antes: async () => {
      intentos += 1;
      avanzar(2 * 60 * 60_000);
      if (intentos < 10) throw new Error('Ollama caído');
    },
  });
  await lecciones.crear(publicada('A', 'x'));
  await lecciones.crear(publicada('B', 'y'));
  await indexador.procesarPendientes();
  assert.equal(intentos, 2);
});

conMysql('busca solo en lo publicado y dice de qué lecciones sale cada fragmento', async () => {
  const { lecciones, indexador } = armar();
  await lecciones.crear(publicada('Ventas', '## Anular\nPara anular una factura entra en Ventas.\n## Permisos\nSolo el dueño puede.'));
  await lecciones.crear(publicada('Equipo', '## Invitar\nInvita vendedores desde Equipo.\n## Permisos\nSolo el dueño puede.'));
  const oculta = await lecciones.crear(publicada('Oculta', 'anular factura anular factura'));
  await indexador.procesarPendientes();
  await lecciones.actualizar(oculta.id, { estado: 'BORRADOR' });
  const { buscar } = crearBuscador({ db, embeddings: simulado });

  const [primero, ...resto] = await buscar('anular factura', { umbral: 0 });
  assert.match(primero.texto, /anular una factura/);
  assert.deepEqual(primero.lecciones.map((l) => l.titulo), ['Ventas']);
  assert.ok(!resto.some((f) => /anular factura anular/.test(f.texto)));

  const [comun] = await buscar('permisos: solo el dueño puede', { cantidad: 1, umbral: 0 });
  assert.deepEqual(comun.lecciones.map((l) => l.titulo).sort(), ['Equipo', 'Ventas']);

  // Una pregunta sobre dos temas trae un fragmento de cada uno.
  const dos = await buscar('anular factura e invitar vendedores', { cantidad: 2, umbral: 0 });
  assert.deepEqual(dos.map((f) => f.lecciones[0].titulo).sort(), ['Equipo', 'Ventas']);
  assert.deepEqual(await buscar('anular factura', { umbral: 0.99 }), []);
});

conMysql('no mezcla vectores de otro modelo ni calcula nada sin lecciones', async () => {
  const { lecciones, indexador } = armar();
  const sinLlamar = { modelo: 'otro', embed: async () => assert.fail('no debía calcular') };
  await lecciones.crear(publicada('A', 'x'));
  await indexador.procesarPendientes();
  assert.deepEqual(await crearBuscador({ db, embeddings: sinLlamar }).buscar('x'), []);
});

conMysql('la pregunta se convierte como consulta, no como documento', async () => {
  const { lecciones, indexador } = armar();
  await lecciones.crear(publicada('A', 'x'));
  await indexador.procesarPendientes();
  const tipos = [];
  const espia = { modelo: 'simulado', embed: (textos, tipo) => { tipos.push(tipo); return simulado.embed(textos); } };
  await crearBuscador({ db, embeddings: espia }).buscar('x');
  assert.deepEqual(tipos, ['consulta']);
});
