/**
 * Sugerencias de compra: a qué tienda del motor se consulta cada producto y
 * cuánto se espera por él. Sin base de datos ni motor real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const mlClient = require('../lib/mlClient');
const reordenService = require('./reorden.service');
const prediccionesService = require('./predicciones.service');

const ADMIN = { id: 1, rol: 'ADMIN' };
let lote = 0;
let productos;
let llamadas;
let activas;
let maximo;
// Productos distintos en cada test: las respuestas del motor se recuerdan un rato.
const preparar = (cuantos, responder, extra = {}) => {
  lote += 1;
  llamadas = []; activas = 0; maximo = 0;
  productos = Array.from({ length: cuantos }, (_, i) => ({
    id: lote * 1000 + i, codigo: `L${lote}-${i}`, nombre: `P${i}`, pymeId: 7, sedeId: 70, precioVenta: 10, costo: 5,
    leadTimeDias: 10, stockSeguridad: 0, inventario: { stockActual: 5 }, pyme: {}, ...extra,
  }));
  mlClient.predict = async (pedido) => {
    llamadas.push(pedido);
    activas += 1;
    maximo = Math.max(maximo, activas);
    try {
      await new Promise((r) => { setTimeout(r, 2); });
      return responder(pedido);
    } finally { activas -= 1; }
  };
};
// Lugar en `productos` del producto que pide una consulta al motor.
const posicion = ({ itemId }) => productos.findIndex((p) => itemId === `producto-${p.id}`);
const treinta = () => ({ demandaPredicha: 30, metodo: 'ml' });
prisma.producto.findMany = async () => productos;
prisma.producto.findUnique = async ({ where }) => productos.find((p) => p.id === where.id);
prisma.prediccion.create = async ({ data }) => ({ id: 1, ...data });
const enSilencio = async (fn) => {
  const original = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = original; }
};

test('consulta la sede del producto, donde se registran sus ventas', async () => {
  preparar(2, ({ storeId }) => (storeId === 'pyme-7' ? { demandaPredicha: 0, metodo: 'sin_datos' } : treinta()));
  productos[1].sedeId = null; // sin sede, sus ventas van a nombre de la PYME
  const [conSede, sinSede] = await reordenService.listar(ADMIN);
  assert.deepEqual(llamadas.map((l) => l.storeId).sort(), ['pyme-7', 'pyme-7-sede-70']);
  assert.deepEqual([conSede.producto.id, conSede.comprar, conSede.cantidad], [productos[0].id, true, 25]);
  assert.equal(sinSede.metodo, 'sin_datos');
  assert.equal((await reordenService.analizarProducto(productos[0])).cantidad, 25);
});

test('consulta varios productos a la vez, con un límite', async () => {
  preparar(40, treinta);
  assert.equal((await reordenService.listar(ADMIN)).length, 40);
  assert.equal(llamadas.length, 40);
  assert.ok(maximo > 1 && maximo <= 8, `simultáneas: ${maximo}`);
});

test('recuerda la demanda, pero usa siempre el stock actual', async () => {
  preparar(3, treinta);
  await reordenService.listar(ADMIN);
  productos[0].inventario.stockActual = 100;
  const r = await reordenService.listar(ADMIN);
  assert.equal(llamadas.length, 3);
  assert.deepEqual(r.find((x) => x.producto.id === productos[0].id).comprar, false);
  await reordenService.listar(ADMIN, { diasForecast: 7 }); // otro horizonte, otra predicción
  assert.equal(llamadas.length, 6);
});

test('si el motor no responde, deja de insistir y lo reintenta la próxima vez', async () => {
  let caido = true;
  preparar(100, () => { if (caido) throw new Error('timeout'); return treinta(); });
  const r = await enSilencio(() => reordenService.listar(ADMIN));
  assert.equal(r.length, 100);
  assert.ok(r.every((x) => x.metodo === 'sin_datos'));
  assert.ok(llamadas.length <= 16, `llamadas: ${llamadas.length}`);
  caido = false;
  assert.ok((await reordenService.listar(ADMIN)).every((x) => x.cantidad === 25));
});

test('un fallo aislado no afecta a los demás productos', async () => {
  preparar(30, (pedido) => { if (posicion(pedido) === 4) throw new Error('timeout'); return treinta(); });
  const r = await enSilencio(() => reordenService.listar(ADMIN));
  assert.deepEqual(r.filter((x) => x.metodo === 'sin_datos').map((x) => x.producto.id), [productos[4].id]);
});

test('si el motor responde con error en unos productos, sigue con los demás', async () => {
  preparar(50, (pedido) => {
    if (posicion(pedido) < 6) throw Object.assign(new Error('ML service responded 500'), { status: 500 });
    return treinta();
  });
  const r = await enSilencio(() => reordenService.listar(ADMIN));
  assert.equal(r.filter((x) => x.metodo === 'ml').length, 44);
});

test('un producto sin historial se vuelve a consultar: puede haberse vendido', async () => {
  preparar(1, () => ({ demandaPredicha: 0, metodo: 'sin_datos' }));
  await reordenService.listar(ADMIN);
  mlClient.predict = async () => treinta();
  assert.equal((await reordenService.listar(ADMIN))[0].cantidad, 25);
});

test('generar todas las predicciones también va en paralelo y sin perder ninguna', async () => {
  preparar(25, (pedido) => ({ demandaPredicha: posicion(pedido), metodo: 'ml' }));
  const r = await prediccionesService.generarTodo(ADMIN);
  assert.deepEqual(r.map((x) => x.producto.id), productos.map((p) => p.id).reverse());
  assert.ok(maximo > 1 && maximo <= 8, `simultáneas: ${maximo}`);
});
