/**
 * Ajustes y edición del stock mientras otra caja vende: ni stock negativo ni
 * descuentos perdidos. Sin base de datos: la tabla de abajo aplica el `where` de
 * cada UPDATE, como MySQL. `alLeer` simula lo que pasa justo después de leer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const inventarioService = require('./inventario.service');
const productosService = require('./productos.service');

const PYME = 9001;
const DUENO = { id: -6, rol: 'COMERCIANTE' };

let inv;
let producto;
let ajustes;
let alLeer;
test.beforeEach(() => {
  inv = { id: 1, productoId: 1, sedeId: null, stockActual: 10, stockMinimo: 2 };
  producto = { id: 1, pymeId: PYME, sedeId: null, nombre: 'Arroz', codigo: 'A1', precioVenta: 10, costo: 5 };
  ajustes = [];
  alLeer = [];
});

const cumple = (where) => Object.entries(where).every(([campo, v]) => (
  v?.gte !== undefined ? inv[campo] >= v.gte : inv[campo] === v
));
const aplicar = (data) => {
  for (const [campo, v] of Object.entries(data)) {
    if (v === undefined) continue;
    inv[campo] = v?.increment !== undefined ? inv[campo] + v.increment : v;
  }
  return { ...inv };
};
prisma.pyme.findMany = async () => [{ id: PYME }];
prisma.pyme_membresia.findMany = async () => [];
prisma.producto.findUnique = async () => ({ ...producto, pyme: { id: PYME, userId: DUENO.id } });
prisma.producto.update = async ({ data }) => { Object.assign(producto, data); return { ...producto }; };
prisma.inventario.findUnique = async () => {
  const leido = { ...inv, producto: { ...producto } };
  alLeer.shift()?.();
  return leido;
};
prisma.inventario.update = async ({ data }) => aplicar(data);
prisma.inventario.updateMany = async ({ where, data }) => {
  if (!cumple(where)) return { count: 0 };
  aplicar(data);
  return { count: 1 };
};
prisma.inventario.upsert = async ({ update }) => aplicar(update);
prisma.ajuste_inventario.create = async ({ data }) => { ajustes.push(data); return data; };
prisma.stock_diario.upsert = async () => {};
// Como MySQL: si la transacción falla, el producto y los ajustes vuelven atrás.
prisma.$transaction = async (fn) => {
  const antes = { producto: { ...producto }, ajustes: ajustes.length };
  try { return await fn(prisma); } catch (err) {
    producto = antes.producto;
    ajustes.length = antes.ajustes;
    throw err;
  }
};

const otraCajaVende = (n) => () => { inv.stockActual -= n; };
const ajustar = (motivo, datos) => inventarioService.crearAjuste(DUENO, { productoId: 1, motivo, ...datos });
const editar = (inventario, extra) => productosService.update(1, DUENO, { precioVenta: 20, ...extra, inventario });

// --- Ajustes ---
test('una merma no deja el stock en negativo si a la vez se vendió', async () => {
  alLeer = [otraCajaVende(8)];
  await assert.rejects(ajustar('VENCIDO', { cantidad: 5 }), { statusCode: 400, message: 'No hay tanto stock: quedan 2' });
  assert.equal(inv.stockActual, 2);
  assert.equal(ajustes.length, 0);
});

test('una merma que sí alcanza se suma a la venta simultánea', async () => {
  alLeer = [otraCajaVende(3)];
  const r = await ajustar('DANADO', { cantidad: 5 });
  assert.equal(r.stockActual, 2);
  assert.equal(ajustes[0].cantidad, -5);
});

test('un conteo deja lo contado y registra la diferencia real', async () => {
  alLeer = [otraCajaVende(3)];
  const r = await ajustar('CONTEO', { stockContado: 6 });
  assert.equal(r.stockActual, 6);
  assert.deepEqual(ajustes.map((a) => a.cantidad), [-1]);
});

test('una entrada suma aunque el stock cambie mientras tanto', async () => {
  alLeer = [otraCajaVende(10)];
  assert.equal((await ajustar('ENTRADA', { cantidad: 4 })).stockActual, 4);
  assert.deepEqual(ajustes.map((a) => a.cantidad), [4]);
});

test('un stock que ya estaba en negativo se puede corregir', async () => {
  inv.stockActual = -20;
  assert.equal((await ajustar('ENTRADA', { cantidad: 5 })).stockActual, -15);
  await assert.rejects(ajustar('PERDIDA', { cantidad: 1 }), { statusCode: 400 });
  assert.equal((await ajustar('CONTEO', { stockContado: 8 })).stockActual, 8);
  assert.deepEqual(ajustes.map((a) => a.cantidad), [5, 23]);
});

// --- Edición ---
test('editar el stock se rechaza si cambió con el formulario abierto, sin guardar nada', async () => {
  inv.stockActual = 7; // el formulario se abrió con 10 y se vendieron 3
  await assert.rejects(editar({ stockActual: 15, stockMinimo: 4, stockAnterior: 10 }), { statusCode: 409 });
  assert.deepEqual([inv.stockActual, inv.stockMinimo, producto.precioVenta], [7, 2, 10]);

  await assert.rejects(inventarioService.update(1, DUENO, { stockActual: 15, stockAnterior: 10 }), { statusCode: 409 });
  assert.equal(inv.stockActual, 7);
});

test('editar el stock guarda si nadie lo cambió', async () => {
  await editar({ stockActual: 15, stockMinimo: 4, stockAnterior: 10 });
  assert.deepEqual([inv.stockActual, inv.stockMinimo, producto.precioVenta], [15, 4, 20]);
  assert.ok(!('stockAnterior' in inv));
  assert.equal((await inventarioService.update(1, DUENO, { stockActual: 12, stockAnterior: 15 })).stockActual, 12);
});

test('cambiar solo el precio o el mínimo no toca el stock', async () => {
  inv.stockActual = 7;
  await editar({ stockMinimo: 4 });
  assert.deepEqual([inv.stockActual, inv.stockMinimo, producto.precioVenta], [7, 4, 20]);
});

test('sin stockAnterior se guarda como antes', async () => {
  inv.stockActual = 7;
  await editar({ stockActual: 15 });
  assert.equal(inv.stockActual, 15);
  assert.equal((await inventarioService.update(1, DUENO, { stockActual: 9 })).stockActual, 9);
});
