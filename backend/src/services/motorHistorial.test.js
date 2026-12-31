/**
 * Historial del motor guardado con las claves viejas (código + número de tienda).
 * Usa MySQL de verdad, en una base aparte que se crea y se borra aquí; sin MySQL
 * se omite.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const principal = require('../lib/prisma');
const { completarHistorial, reasignarHistorial } = require('../lib/motorHistorial');

const BASE = `pymes_test_motor_${process.pid}`;
const TABLAS = ['pyme', 'sede', 'producto', 'venta', 'productos', 'bodegas', 'precios', 'ventas'];
let db;

test.before(async () => {
  try {
    await principal.$executeRawUnsafe(`CREATE DATABASE ${BASE}`);
  } catch (err) {
    if (process.env.CI) throw err;
    return;
  }
  const [{ actual }] = await principal.$queryRaw`SELECT DATABASE() AS actual`;
  for (const t of TABLAS) await principal.$executeRawUnsafe(`CREATE TABLE ${BASE}.${t} LIKE \`${actual}\`.${t}`);
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${BASE}`;
  db = new PrismaClient({ datasources: { db: { url: url.href } } });
});
test.after(async () => {
  if (db) {
    await db.$disconnect();
    await principal.$executeRawUnsafe(`DROP DATABASE ${BASE}`);
  }
  await principal.$disconnect();
});

const pyme = (id) => db.pyme.create({ data: { id, nombre: `PYME ${id}`, userId: 1 } });
const sede = (id, pymeId) => db.sede.create({ data: { id, pymeId, nombre: `Sede ${id}` } });
const producto = (id, pymeId, sedeId, codigo) => db.producto.create({
  data: { id, pymeId, sedeId, codigo, nombre: `P${id}`, precioVenta: 10, costo: 5 },
});
const venta = (p, cantidad, dia, extra = {}) => db.venta.create({
  data: {
    productoId: p.id, pymeId: p.pymeId, sedeId: p.sedeId, cantidad, precioUnitario: 10, costoUnitario: 5, total: 10,
    fecha: new Date(2026, 5, dia, 12), ...extra,
  },
});
const fecha = (dia) => `2026-06-${String(dia).padStart(2, '0')}`;
const vieja = (codigo, tienda, dia, unidades) => db.$executeRaw`
  INSERT INTO ventas (item_id, store_id, fecha, unidades) VALUES (${codigo}, ${tienda}, ${fecha(dia)}, ${unidades})`;
const series = async () => {
  const filas = await db.$queryRaw`
    SELECT item_id, store_id, DAY(fecha) dia, unidades FROM ventas ORDER BY item_id, store_id, fecha`;
  return filas.map((f) => `${f.item_id} ${f.store_id} ${f.dia}: ${Number(f.unidades)}`);
};
const conMysql = (nombre, fn) => test(nombre, async (t) => {
  if (!db) return t.skip('sin MySQL');
  for (const tabla of TABLAS) await db.$executeRawUnsafe(`TRUNCATE TABLE ${tabla}`);
  return fn(t);
});

conMysql('una serie de un solo negocio se mueve completa, con precios y ventas que no están en la app', async () => {
  await pyme(5);
  const p = await producto(1, 5, null, 'ARZ');
  await venta(p, 2, 2);
  await vieja('ARZ', '5', 1, 100);
  await vieja('ARZ', '5', 2, 2);
  await vieja('producto-1', 'pyme-5', 2, 4); // ya se vendió con la clave nueva
  await db.$executeRaw`INSERT INTO precios (item_id, store_id, fecha_inicio, sell_price) VALUES ('ARZ', '5', '2026-06-01', 10)`;
  assert.deepEqual(await reasignarHistorial(db), { movidas: 1, separadas: 0, sinDueno: 0, fallidas: 0 });
  assert.deepEqual(await series(), ['producto-1 pyme-5 1: 100', 'producto-1 pyme-5 2: 6']);
  assert.deepEqual(await db.$queryRaw`SELECT item_id, store_id FROM precios`, [{ item_id: 'producto-1', store_id: 'pyme-5' }]);
});

conMysql('una serie que mezclaba dos negocios se separa con las ventas de cada uno y se archiva', async () => {
  await pyme(1); await pyme(5); await sede(5, 1);
  const a = await producto(1, 1, 5, '770');
  const b = await producto(2, 5, null, '770');
  await venta(a, 3, 1);
  await venta(a, 1, 1, { presentacion: 'CAJA', factorPresentacion: 6 });
  await venta(b, 40, 1);
  await venta(b, 7, 2);
  await vieja('770', '5', 1, 49);
  await vieja('770', '5', 2, 7);
  assert.deepEqual(await reasignarHistorial(db), { movidas: 0, separadas: 1, sinDueno: 0, fallidas: 0 });
  assert.deepEqual(await series(), [
    '770 anterior-5 1: 49', '770 anterior-5 2: 7',
    'producto-1 pyme-1-sede-5 1: 9', 'producto-2 pyme-5 1: 40', 'producto-2 pyme-5 2: 7',
  ]);
});

conMysql('un producto que cambió de sede cuenta como dueño de lo que vendió en la anterior', async () => {
  await pyme(1); await pyme(5); await sede(5, 1); await sede(6, 1);
  const a = await producto(1, 1, 5, '770');
  const b = await producto(2, 5, null, '770');
  await venta(a, 3, 1);
  await venta(b, 40, 1);
  await db.producto.update({ where: { id: 1 }, data: { sedeId: 6 } });
  await vieja('770', '5', 1, 43);
  await reasignarHistorial(db);
  assert.deepEqual(await series(), ['770 anterior-5 1: 43', 'producto-1 pyme-1-sede-5 1: 3', 'producto-2 pyme-5 1: 40']);
});

conMysql('no se hereda lo que vendió otro negocio que ya borró el producto, su sede o la PYME', async () => {
  // Quedan la PYME 5, con su producto, y una sede 6: la 5 existió y era de otro negocio.
  await pyme(1); await pyme(5); await sede(6, 1);
  await venta(await producto(1, 5, null, '770'), 2, 1);
  await vieja('770', '5', 1, 102);
  // Al revés: queda la sede 3 de la PYME 1, y la PYME 3 se borró.
  await sede(3, 1);
  await venta(await producto(2, 1, 3, '880'), 4, 1);
  await vieja('880', '3', 1, 104);
  assert.deepEqual(await reasignarHistorial(db), { movidas: 0, separadas: 2, sinDueno: 0, fallidas: 0 });
  assert.deepEqual(await series(), [
    '770 anterior-5 1: 102', '880 anterior-3 1: 104', 'producto-1 pyme-5 1: 2', 'producto-2 pyme-1-sede-3 1: 4',
  ]);
});

conMysql('lo que nadie vendió en la app no se le da a quien tenga hoy ese código, ni después', async () => {
  await pyme(5);
  await producto(1, 5, null, 'SIN-VENTAS');
  await vieja('SIN-VENTAS', '5', 1, 500);
  await vieja('LUEGO', '5', 1, 300);
  assert.deepEqual(await reasignarHistorial(db), { movidas: 0, separadas: 0, sinDueno: 2, fallidas: 0 });
  await venta(await producto(2, 5, null, 'LUEGO'), 1, 2);
  const esperado = ['LUEGO anterior-5 1: 300', 'SIN-VENTAS anterior-5 1: 500'];
  assert.deepEqual(await series(), esperado);
  assert.deepEqual(await reasignarHistorial(db), { movidas: 0, separadas: 0, sinDueno: 0, fallidas: 0 });
  assert.deepEqual(await series(), esperado);
});

conMysql('si una serie falla queda como estaba, las demás siguen y se reintenta', async () => {
  await pyme(5);
  await venta(await producto(1, 5, null, 'A'), 1, 1);
  await venta(await producto(2, 5, null, 'B'), 2, 1);
  await vieja('A', '5', 1, 1);
  await vieja('B', '5', 1, 2);
  // El último paso (mover el precio) falla cuando sus ventas ya se movieron.
  await db.$executeRaw`INSERT INTO precios (item_id, store_id, fecha_inicio, sell_price) VALUES ('A', '5', '2026-06-01', 10)`;
  await db.$executeRawUnsafe("ALTER TABLE precios ADD CONSTRAINT falla CHECK (item_id <> 'producto-1')");
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await reasignarHistorial(db), { movidas: 1, separadas: 0, sinDueno: 0, fallidas: 1 });
  } finally {
    console.error = original;
    await db.$executeRawUnsafe('ALTER TABLE precios DROP CHECK falla');
  }
  assert.deepEqual(await series(), ['A 5 1: 1', 'producto-2 pyme-5 1: 2']);
  await reasignarHistorial(db);
  assert.deepEqual(await series(), ['producto-1 pyme-5 1: 1', 'producto-2 pyme-5 1: 2']);
});

conMysql('completar llena las series vacías con las ventas de la app, solo las de esa PYME, y repetirlo no suma de más', async () => {
  await pyme(1); await pyme(2); await sede(6, 1);
  const a = await producto(1, 1, null, 'A');
  const b = await producto(2, 1, 6, 'B');
  await venta(a, 3, 1);
  await venta(a, 1, 1, { presentacion: 'CAJA', factorPresentacion: 6 });
  await venta(b, 4, 2);
  await venta(await producto(3, 2, null, 'C'), 9, 1);
  const esperado = ['producto-1 pyme-1 1: 9', 'producto-2 pyme-1-sede-6 2: 4'];
  assert.equal(await completarHistorial(1, db), 2);
  assert.deepEqual(await series(), esperado);
  assert.equal(await completarHistorial(1, db), 0);
  assert.deepEqual(await series(), esperado);
});

conMysql('completar no toca una serie que ya tiene historial', async () => {
  await pyme(1);
  await venta(await producto(1, 1, null, 'A'), 3, 1);
  await vieja('producto-1', 'pyme-1', 1, 50);
  assert.equal(await completarHistorial(1, db), 0);
  assert.deepEqual(await series(), ['producto-1 pyme-1 1: 50']);
});

conMysql('completar pasa antes el historial con claves viejas, para no contarlo dos veces', async () => {
  await pyme(5);
  await venta(await producto(1, 5, null, 'ARZ'), 3, 1);
  await vieja('ARZ', '5', 1, 3);
  assert.equal(await completarHistorial(5, db), 0);
  await reasignarHistorial(db);
  assert.deepEqual(await series(), ['producto-1 pyme-5 1: 3']);
});
