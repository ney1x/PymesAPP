/**
 * Ventas al mismo tiempo: no se vende más de lo que hay ni se descuenta el stock
 * en distinto orden (dos ventas que se esperan entre sí se bloquean). Sin base de
 * datos: la tabla de abajo aplica el `where` de cada descuento, como MySQL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const iaSync = require('../lib/iaSync');
const prediccionesService = require('./predicciones.service');
const facturasService = require('./facturas.service');
const ApiError = require('../utils/ApiError');
const { errorHandler } = require('../middlewares/error.middleware');

const PYME = 9001;
const DUENO = { id: -6, rol: 'COMERCIANTE' };
const PRODUCTOS = [1, 2, 3].map((id) => ({
  id, pymeId: PYME, sedeId: null, nombre: `Producto ${id}`, codigo: `P${id}`, precioVenta: 10, costo: 5,
  unidadesPorCaja: 6, precioCaja: 50, costoCaja: 30,
}));

let stock;
let facturas;
let descuentos;
let trasLeerStock;
test.beforeEach(() => {
  stock = { 1: 10, 2: 10 }; // el producto 3 no tiene inventario
  facturas = [];
  descuentos = [];
  trasLeerStock = () => {};
});

prisma.pyme.findMany = async () => [{ id: PYME }];
prisma.pyme_membresia.findMany = async () => [];
prisma.producto.findUnique = async ({ where }) => ({ ...PRODUCTOS.find((p) => p.id === where.id), pyme: { id: PYME, userId: DUENO.id } });
prisma.inventario.findUnique = async ({ where }) => {
  const actual = stock[where.productoId];
  trasLeerStock(where.productoId);
  return actual === undefined ? null : { productoId: where.productoId, stockActual: actual, producto: { pymeId: PYME } };
};
prisma.inventario.updateMany = async ({ where, data }) => {
  const actual = stock[where.productoId];
  descuentos.push(where.productoId);
  if (actual === undefined || (where.stockActual?.gte !== undefined && actual < where.stockActual.gte)) return { count: 0 };
  stock[where.productoId] = actual - data.stockActual.decrement;
  return { count: 1 };
};
prisma.factura.create = async ({ data }) => { facturas.push(data); return { id: facturas.length, ...data }; };
prisma.factura.findUnique = async ({ where }) => ({ ...facturas[where.id - 1], fecha: new Date(), ventas: [] });
prisma.venta.create = async ({ data }) => data;
prisma.stock_diario.upsert = async () => {};
// Como MySQL: si la transacción falla, el stock y las facturas vuelven atrás.
prisma.$transaction = async (fn) => {
  const antes = { stock: { ...stock }, facturas: facturas.length };
  try { return await fn(prisma); } catch (err) {
    stock = antes.stock;
    facturas.length = antes.facturas;
    throw err;
  }
};
iaSync.syncVenta = async () => {};
prediccionesService.generarParaProductoInterno = async () => {};

const vender = (...lineas) => facturasService.create(DUENO, {
  lineas: lineas.map(([productoId, cantidad, presentacion]) => ({ productoId, cantidad, presentacion })),
});
const agotado = (nombre, quedan) => ({ statusCode: 400, message: `Stock insuficiente de "${nombre}": quedan ${quedan}` });

test('si otra venta se lleva las últimas unidades, esta se rechaza sin descontar nada', async () => {
  trasLeerStock = (id) => { if (id === 2) { stock[2] = 1; trasLeerStock = () => {}; } };
  await assert.rejects(vender([1, 2], [2, 5]), agotado('Producto 2', '1 unidades'));
  assert.deepEqual(stock, { 1: 10, 2: 1 });
  assert.equal(facturas.length, 0);
});

test('30 ventas a la vez de un producto con 10 unidades: se venden 10', async () => {
  const r = await Promise.allSettled(Array.from({ length: 30 }, () => vender([1, 1])));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 10);
  assert.ok(r.every((x) => x.status === 'fulfilled' || x.reason.statusCode === 400));
  assert.equal(stock[1], 0);
});

test('los productos se descuentan siempre en el mismo orden y una sola vez cada uno', async () => {
  await vender([2, 1], [1, 1, 'CAJA'], [2, 3], [1, 2]);
  assert.deepEqual(descuentos, [1, 2]);
  assert.deepEqual(stock, { 1: 2, 2: 6 });
});

test('un producto sin inventario se sigue pudiendo vender', async () => {
  await vender([3, 5], [1, 1]);
  assert.equal(facturas.length, 1);
  assert.equal(stock[1], 9);
});

test('un error interno no muestra su detalle técnico; los avisos de la app, sí', () => {
  const responder = (err) => {
    const res = { status(c) { this.codigo = c; return this; }, json(b) { this.cuerpo = b; } };
    const original = console.error;
    console.error = () => {};
    try { errorHandler(err, {}, res, () => {}); } finally { console.error = original; }
    return [res.codigo, res.cuerpo.message];
  };
  assert.deepEqual(responder(new Error('Invalid `prisma.inventario.updateMany()` invocation')), [500, 'Error interno del servidor']);
  assert.deepEqual(responder(new ApiError(400, 'Stock insuficiente')), [400, 'Stock insuficiente']);
  assert.deepEqual(responder(new ApiError(500, 'No se pudo enviar el correo')), [500, 'No se pudo enviar el correo']);
});
