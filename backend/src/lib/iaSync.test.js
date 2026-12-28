/**
 * Dos negocios pueden vender el mismo código de barras, y el número de una sede
 * puede coincidir con el de otro negocio. El motor no debe confundirlos. Sin base
 * de datos: se guardan las filas que recibiría MySQL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('./prisma');
const mlClient = require('./mlClient');
const { syncVenta } = require('./iaSync');
const reordenService = require('../services/reorden.service');
const prediccionesService = require('../services/predicciones.service');

let filas;
prisma.$executeRaw = async (textos, ...valores) => {
  const tabla = textos.join('?').match(/INSERT INTO (\w+)/)[1];
  (filas[tabla] ??= []).push(valores);
};
prisma.$queryRaw = async () => [];
prisma.prediccion.create = async ({ data }) => ({ id: 1, ...data });
test.beforeEach(() => { filas = {}; });

const CODIGO = '7702189057884';
// El negocio A vende en su sede 5; el negocio B es el número 5 y no tiene sedes.
const deA = {
  id: 1, pymeId: 1, sedeId: 5, codigo: CODIGO, nombre: 'Papas', categoria: 'Snacks', precioVenta: 10, costo: 5,
  pyme: { id: 1, nombre: 'A' }, inventario: { stockActual: 5 },
};
const deB = { ...deA, id: 2, pymeId: 5, sedeId: null, categoria: 'Otros', pyme: { id: 5, nombre: 'B' } };
const vender = (producto, cantidad) => syncVenta({
  producto,
  pyme: producto.pyme,
  sede: producto.sedeId ? { id: producto.sedeId, nombre: 'Centro' } : null,
  cantidad,
  precioUnitario: 10,
  fecha: new Date(2026, 5, 1),
});
const claves = (tabla) => filas[tabla].map(([item, tienda]) => `${item}|${tienda}`);

test('el mismo código en dos negocios no comparte ventas, precios, producto ni tienda', async () => {
  await vender(deA, 3);
  await vender(deB, 40);
  for (const tabla of ['ventas', 'precios']) assert.equal(new Set(claves(tabla)).size, 2, tabla);
  for (const tabla of ['productos', 'bodegas']) assert.equal(new Set(filas[tabla].map(([id]) => id)).size, 2, tabla);
});

test('dos ventas del mismo producto van a la misma serie, aunque cambie su código', async () => {
  await vender(deA, 3);
  await vender({ ...deA, codigo: 'NUEVO' }, 4);
  assert.equal(new Set(claves('ventas')).size, 1);
});

test('cada consulta al motor usa la serie donde se guardaron las ventas de ese producto', async () => {
  const pedidos = [];
  mlClient.predict = async (pedido) => { pedidos.push(pedido); return { demandaPredicha: 1, metodo: 'ml' }; };
  prisma.producto.findUnique = async () => deB;
  await vender(deB, 40);
  await reordenService.analizarProducto(deB);
  await prediccionesService.generarParaProductoInterno({ id: 1, rol: 'ADMIN' }, deB.id);
  await prediccionesService.predecir(deB.id, deB.pymeId);
  assert.deepEqual(pedidos.map((p) => `${p.itemId}|${p.storeId}`), Array(3).fill(claves('ventas')[0]));
});

test('la demanda recordada de un negocio no se le da a otro', async () => {
  mlClient.predict = async ({ itemId }) => ({ demandaPredicha: itemId.endsWith('11') ? 30 : 300, metodo: 'ml' });
  const a = await reordenService.analizarProducto({ ...deA, id: 11 });
  const b = await reordenService.analizarProducto({ ...deB, id: 12 });
  assert.deepEqual([a.demandaPredicha, b.demandaPredicha], [30, 300]);
});
