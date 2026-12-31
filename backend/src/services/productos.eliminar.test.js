/**
 * Eliminar un producto no puede borrar sus ventas: los ingresos y el margen de
 * meses ya cerrados cambiarían. Con ventas se desactiva; sin ventas se borra.
 * Usa MySQL de verdad (llaves foráneas, código único y sumas en SQL) con una
 * persona y una PYME propias, que se borran al final; sin MySQL se omite.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const mlClient = require('../lib/mlClient');
const iaSync = require('../lib/iaSync');

mlClient.predict = async () => ({ demandaPredicha: 7, nivelConfianza: 0.5, metodo: 'prueba' });
iaSync.syncVenta = async () => {};

const productos = require('./productos.service');
const inventario = require('./inventario.service');
const facturas = require('./facturas.service');
const contabilidad = require('./contabilidad.service');
const dashboard = require('./dashboard.service');
const predicciones = require('./predicciones.service');
const rendimiento = require('./rendimiento.service');
const reorden = require('./reorden.service');
const pymes = require('./pymes.service');

const NO_ENCONTRADO = { statusCode: 404 };
const generarReal = predicciones.generarParaProductoInterno;
let conBase = false;
let dueno;
let bodeguero;
let pymeId;
let vendido; // con una factura de $30: 2 suyos y 1 de `otro`
let otro;

const datos = (nombre, codigo, extra = {}) => ({
  pymeId, nombre, codigo, precioVenta: 10, costo: 4, inventario: { stockActual: 10, stockMinimo: 50 }, ...extra,
});

test.before(async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    conBase = true;
  } catch (err) {
    if (process.env.CI) throw err;
  }
});
test.after(() => prisma.$disconnect());

test.beforeEach(async () => {
  if (!conBase) return;
  // La predicción que sigue a cada venta corre sin esperarla: aquí estorbaría.
  predicciones.generarParaProductoInterno = async () => {};
  const persona = (n) => prisma.user.create({
    data: { nombre: n, email: `${n}-${process.pid}-${Date.now()}@prueba.test`, password: 'x' },
  });
  dueno = await persona('dueno');
  bodeguero = await persona('bodeguero');
  pymeId = (await prisma.pyme.create({ data: { nombre: 'Prueba', userId: dueno.id } })).id;
  await prisma.pyme_membresia.create({ data: { userId: bodeguero.id, pymeId, rol: 'INVENTARIO', estado: 'ACEPTADA' } });
  vendido = await productos.create(dueno, datos('Vendido', 'A1', { unidadesPorCaja: 6, codigoCaja: 'CAJA-A1' }));
  otro = await productos.create(dueno, datos('Otro', 'B1'));
  await facturas.create(dueno, {
    pymeId, lineas: [{ productoId: vendido.id, cantidad: 2 }, { productoId: otro.id, cantidad: 1 }],
  });
  for (const p of [vendido, otro]) await generarReal(dueno, p.id);
});
test.afterEach(async () => {
  if (!conBase) return;
  await prisma.pyme_membresia.deleteMany({ where: { pymeId } });
  await pymes.remove(pymeId, dueno);
  await prisma.user.deleteMany({ where: { id: { in: [dueno.id, bodeguero.id] } } });
});

const prueba = (nombre, fn) => test(nombre, async (t) => (conBase ? fn(t) : t.skip('sin MySQL')));
const ids = (lista) => lista.map((x) => x.productoId ?? x.producto?.id ?? x.id).sort((a, b) => a - b);

prueba('eliminar un producto con ventas no cambia ingresos, margen ni facturas', async () => {
  const medir = async () => {
    const c = await contabilidad.get(dueno, { pymeId, rango: 'este-mes' });
    const d = await dashboard.get(dueno, { pymeId });
    const r = await rendimiento.get(dueno, { pymeId });
    return {
      contabilidad: c.resumen, productos: c.rentabilidadProductos, top: d.topProductos,
      dashboard: [d.resumen.ingresos, d.resumen.margenBruto, d.resumen.unidadesVendidas], negocio: r.negocio.resumen,
    };
  };
  const antes = await medir();
  assert.deepEqual([antes.contabilidad.ingresos, antes.contabilidad.utilidadBruta], [30, 18]);

  await productos.remove(vendido.id, bodeguero);

  assert.deepEqual(await medir(), antes);
  const [f] = await facturas.list(dueno, { pymeId });
  assert.equal(f.ventas.reduce((s, v) => s + v.total, 0), f.total);
  assert.ok(f.ventas.some((v) => v.producto.nombre === 'Vendido'));
});

prueba('el producto con ventas queda inactivo y sale de las pantallas de trabajo', async () => {
  await productos.remove(vendido.id, dueno);
  assert.equal((await prisma.producto.findUnique({ where: { id: vendido.id } })).estado, 'INACTIVO');

  const soloOtro = [otro.id];
  const d = await dashboard.get(dueno, { pymeId });
  const c = await contabilidad.get(dueno, { pymeId, rango: 'este-mes' });
  const r = await rendimiento.get(dueno, { pymeId });
  assert.deepEqual({
    productos: ids(await productos.list(dueno, { pymeId })),
    inventario: ids(await inventario.list(dueno, { pymeId })),
    alertas: ids(await inventario.list(dueno, { pymeId, alertas: 'true' })),
    reorden: ids(await reorden.listar(dueno, { pymeId })),
    predicciones: ids(await predicciones.list(dueno, { pymeId })),
    generadas: ids(await predicciones.generarTodo(dueno, { pymeId })),
    bajoStock: ids(d.productosBajoStock),
    ranking: ids(d.rankingRentabilidad),
    pyme: ids((await pymes.getById(pymeId, dueno)).productos),
  }, {
    productos: soloOtro, inventario: soloOtro, alertas: soloOtro, reorden: soloOtro, predicciones: soloOtro,
    generadas: soloOtro, bajoStock: soloOtro, ranking: soloOtro, pyme: soloOtro,
  });
  assert.deepEqual([d.resumen.numeroProductos, d.resumen.alertasStock], [1, 1]);
  assert.deepEqual([c.inventario.unidades, c.proyeccion.productos], [9, 1]); // 10 menos 1 vendido
  assert.equal(r.inventario.resumen.productosConDato, 1); // sus días sin stock ya no cuentan
  const [p] = (await pymes.list(dueno)).filter((x) => x.id === pymeId);
  assert.deepEqual(p._count, { productos: 1, ventas: 2 });
});

prueba('un producto inactivo no se vende, edita, ajusta ni elimina otra vez', async () => {
  await productos.remove(vendido.id, dueno);
  const inv = await prisma.inventario.findUnique({ where: { productoId: vendido.id } });
  const intentos = {
    vender: () => facturas.create(dueno, { pymeId, lineas: [{ productoId: vendido.id, cantidad: 1 }] }),
    // Una pantalla abierta desde antes manda `estado: 'ACTIVO'`: no puede revivirlo.
    editar: () => productos.update(vendido.id, dueno, datos('Vendido', 'A1', { estado: 'ACTIVO' })),
    stock: () => inventario.update(inv.id, dueno, { stockActual: 99 }),
    ajustar: () => inventario.crearAjuste(dueno, { productoId: vendido.id, motivo: 'ENTRADA', cantidad: 1 }),
    sumar: () => inventario.ajustarStock(vendido.id, 1, dueno),
    predecir: () => predicciones.generarParaProducto(dueno, vendido.id),
    eliminar: () => productos.remove(vendido.id, dueno),
  };
  for (const [nombre, intento] of Object.entries(intentos)) {
    await assert.rejects(intento(), NO_ENCONTRADO, nombre);
  }
  const despues = await prisma.producto.findUnique({ where: { id: vendido.id }, include: { inventario: true } });
  assert.deepEqual([despues.estado, despues.inventario.stockActual], ['INACTIVO', inv.stockActual]);
});

prueba('el estado solo cambia al eliminar, no al crear ni al editar', async () => {
  await productos.update(otro.id, dueno, { pymeId, nombre: 'Otro 2', estado: 'INACTIVO' });
  const nuevo = await productos.create(dueno, datos('Nuevo', 'C1', { estado: 'INACTIVO' }));
  for (const [id, nombre] of [[otro.id, 'Otro 2'], [nuevo.id, 'Nuevo']]) {
    const p = await prisma.producto.findUnique({ where: { id } });
    assert.deepEqual([p.nombre, p.estado], [nombre, 'ACTIVO']);
  }
});

prueba('los códigos del producto eliminado quedan libres, aunque se repita', async () => {
  let id = vendido.id;
  for (let vez = 0; vez < 2; vez++) {
    await productos.remove(id, dueno);
    const nuevo = await productos.create(dueno, datos('Nuevo', 'A1', { unidadesPorCaja: 6, codigoCaja: 'CAJA-A1' }));
    assert.deepEqual([nuevo.codigo, nuevo.codigoCaja], ['A1', 'CAJA-A1']);
    await facturas.create(dueno, { pymeId, lineas: [{ productoId: nuevo.id, cantidad: 1 }] });
    id = nuevo.id;
  }
  // El de unidad también puede usar el que era de caja, y uno muy largo cabe.
  await productos.remove(id, dueno);
  await productos.create(dueno, datos('Suelto', 'CAJA-A1'));
  const largo = await productos.create(dueno, datos('Largo', 'L'.repeat(191)));
  await facturas.create(dueno, { pymeId, lineas: [{ productoId: largo.id, cantidad: 1 }] });
  await productos.remove(largo.id, dueno);
  assert.equal((await productos.create(dueno, datos('Largo', 'L'.repeat(191)))).codigo.length, 191);
});

prueba('sin ventas se borra del todo, con su inventario y predicciones', async () => {
  const nuevo = await productos.create(dueno, datos('Nuevo', 'C1'));
  await generarReal(dueno, nuevo.id);
  await productos.remove(nuevo.id, dueno);
  assert.equal(await prisma.producto.findUnique({ where: { id: nuevo.id } }), null);
  for (const tabla of ['inventario', 'prediccion', 'stock_diario']) {
    assert.equal(await prisma[tabla].count({ where: { productoId: nuevo.id } }), 0, tabla);
  }
});

prueba('una venta que entra justo antes de borrar no se pierde', async (t) => {
  const nuevo = await productos.create(dueno, datos('Nuevo', 'C1'));
  const contar = prisma.venta.count;
  t.after(() => { prisma.venta.count = contar; });
  prisma.venta.count = async (args) => {
    const n = await contar.call(prisma.venta, args);
    await facturas.create(dueno, { pymeId, lineas: [{ productoId: nuevo.id, cantidad: 3 }] });
    return n; // lo que se leyó antes de la venta: cero
  };
  await productos.remove(nuevo.id, dueno);
  prisma.venta.count = contar;
  const p = await prisma.producto.findUnique({ where: { id: nuevo.id }, include: { inventario: true, ventas: true } });
  assert.deepEqual([p.estado, p.inventario.stockActual, p.ventas.length], ['INACTIVO', 7, 1]);
});
