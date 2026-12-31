/**
 * Productos a granel: el stock y las ventas están en gramos o mililitros, y el
 * precio y el costo van por libra, litro… Cada cálculo debe convertir antes de
 * multiplicar o sumar. No necesita base de datos.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const mlClient = require('../lib/mlClient');
const iaSync = require('../lib/iaSync');
const ventasAgregadas = require('../lib/ventasAgregadas');
Object.assign(ventasAgregadas, require('../lib/ventasAgregadas.memoria')(prisma)); // sin SQL
const contabilidadService = require('./contabilidad.service');
const ventasService = require('./ventas.service');
const rendimientoService = require('./rendimiento.service');
const reordenService = require('./reorden.service');
const productosService = require('./productos.service');

const ADMIN = { id: 1, rol: 'ADMIN' };
const PYME = 9001;
const DIA_MS = 24 * 60 * 60 * 1000;
const hace = (dias) => new Date(Date.now() - dias * DIA_MS);

const base = { pymeId: PYME, sedeId: null, categoria: 'Granos', leadTimeDias: 10, stockSeguridad: 0, pyme: {} };
const ARROZ = { ...base, id: 1, nombre: 'Arroz a granel', codigo: 'A', precioVenta: 2800, costo: 2100, granel: true, unidadVenta: 'lb', inventario: { stockActual: 30000 } };
const ACEITE = { ...base, id: 2, nombre: 'Aceite a granel', codigo: 'B', precioVenta: 12500, costo: 9800, granel: true, unidadVenta: 'L', inventario: { stockActual: 20000 } };
const PANELA = { ...base, id: 3, nombre: 'Panela', codigo: 'C', precioVenta: 9000, costo: 7400, granel: false, unidadVenta: null, inventario: { stockActual: 25 } };
const PRODUCTOS = [ARROZ, ACEITE, PANELA];

const venta = (producto, cantidad, dias) => {
  const f = { lb: 500, L: 1000 }[producto.unidadVenta] ?? 1;
  return {
    productoId: producto.id, producto, pymeId: PYME, sedeId: null, facturaId: null, cantidad, factorPresentacion: 1,
    presentacion: producto.granel ? 'GRANEL' : 'UNIDAD', precioUnitario: producto.precioVenta / f, costoUnitario: producto.costo / f,
    total: (producto.precioVenta / f) * cantidad, fecha: hace(dias),
  };
};
const VENTAS = [venta(ARROZ, 5000, 5), venta(PANELA, 10, 5)]; // 10 lb y 10 panelas
const AJUSTES = [
  { productoId: ARROZ.id, motivo: 'VENCIDO', cantidad: -1000, costoUnitario: 2100 / 500, fecha: hace(5) }, // 2 lb
  { productoId: PANELA.id, motivo: 'DANADO', cantidad: -3, costoUnitario: 7400, fecha: hace(5) },
];
const PREDICCIONES = [
  { productoId: ARROZ.id, createdAt: hace(10), demandaPredicha: 5000, horizonteDias: 7, metodo: 'ml' }, // acertó: 10 lb
  { productoId: PANELA.id, createdAt: hace(10), demandaPredicha: 20, horizonteDias: 7, metodo: 'ml' }, // predijo el doble
];

const enRango = ({ fecha }, where = {}) => (!where.fecha?.gte || fecha >= where.fecha.gte) && (!where.fecha?.lte || fecha <= where.fecha.lte);
prisma.producto.findMany = async () => PRODUCTOS;
prisma.producto.findUnique = async ({ where }) => PRODUCTOS.find((p) => p.id === where.id);
prisma.venta.findMany = async ({ where }) => VENTAS.filter((v) => enRango(v, where));
prisma.inventario.findMany = async () => PRODUCTOS.map((p) => ({ stockActual: p.inventario.stockActual, producto: p }));
prisma.prediccion.findMany = async () => PREDICCIONES;
prisma.gasto.findMany = async () => [];
prisma.sede.findMany = async () => [];
prisma.sede.findUnique = async () => null;
prisma.stock_diario.findMany = async () => [];
prisma.ajuste_inventario.findMany = async () => AJUSTES;
prisma.pyme.findUnique = async () => ({ id: PYME, nombre: 'Tienda', userId: 1, pilotoInicio: null });

const contabilidad = () => contabilidadService.get(ADMIN, { desde: hace(20).toISOString(), hasta: new Date().toISOString() });

test('contabilidad: el capital inmovilizado usa el costo por gramo o mililitro', async () => {
  const { inventario } = await contabilidad();
  // 60 lb × 2100 + 20 L × 9800 + 25 × 7400
  assert.equal(inventario.capitalInmovilizado, 126000 + 196000 + 185000);
});

test('contabilidad: el conteo de unidades no suma gramos; el granel se cuenta aparte', async () => {
  const { inventario, rentabilidadCategorias } = await contabilidad();
  assert.equal(inventario.unidades, 25);
  assert.equal(inventario.granel, 2);
  assert.equal(rentabilidadCategorias[0].unidades, 10);
});

test('contabilidad: cada producto trae con qué unidad mostrar lo vendido', async () => {
  const { rentabilidadProductos } = await contabilidad();
  const de = (p) => rentabilidadProductos.find((r) => r.id === p.id);
  assert.deepEqual([de(ARROZ).unidades, de(ARROZ).granel, de(ARROZ).unidadVenta], [5000, true, 'lb']);
  assert.deepEqual([de(PANELA).unidades, de(PANELA).granel, de(PANELA).unidadVenta], [10, false, null]);
  assert.equal(de(ARROZ).ingresos, 28000);
});

test('comparativa entre sedes: las unidades no incluyen gramos', async () => {
  const [sede] = await ventasService.comparativaSedes(ADMIN, { pymeId: PYME });
  assert.equal(sede.unidades, 10);
  assert.equal(sede.ingresos, 28000 + 90000);
  assert.equal(sede.porDiaSemana.reduce((a, d) => a + d.unidades, 0), 10);
});

test('rendimiento: el error global no lo domina el producto que se mide en gramos', async () => {
  const { pronostico, datos } = await rendimientoService.get(ADMIN, { pymeId: PYME, detalle: '1' });
  // |10 lb − 10 lb| + |20 − 10| sobre 20 vendidos
  assert.equal(pronostico.resumen.wapePct, 50);
  const arroz = pronostico.porProducto.find((p) => p.productoId === ARROZ.id);
  assert.deepEqual([arroz.unidadesReales, arroz.unidadesPredichas, arroz.wapePct, arroz.unidad], [10, 10, 0, 'lb']);
  assert.deepEqual(datos.predicciones.map((f) => f.unidad).sort(), ['lb', 'uds']);
});

test('rendimiento: la merma en unidades no suma gramos y su costo no cambia', async () => {
  const { inventario, negocio, datos } = await rendimientoService.get(ADMIN, { pymeId: PYME, detalle: '1' });
  assert.equal(inventario.resumen.mermaUnid, 3);
  assert.equal(inventario.resumen.mermaGranel, 1);
  assert.equal(inventario.resumen.mermaCosto, 2 * 2100 + 3 * 7400);
  assert.equal(negocio.resumen.merma, 2 * 2100 + 3 * 7400);
  const arroz = inventario.porProducto.find((p) => p.productoId === ARROZ.id);
  assert.deepEqual([arroz.mermaUnid, arroz.mermaCosto, arroz.unidad], [2, 4200, 'lb']);
  // Los datos crudos siguen en la unidad en que se guardan, ahora indicada.
  assert.deepEqual(datos.ajustes.map((a) => [a.cantidad, a.unidad]), [[-1000, 'g'], [-3, 'uds']]);
  assert.deepEqual(datos.ventas.map((v) => [v.unidadesBase, v.unidad]), [[5000, 'g'], [10, 'uds']]);
});

test('reorden: el orden compara libras y litros, no gramos; la cantidad sigue en unidad base', async () => {
  const demanda = { [ARROZ.id]: 40000, [PANELA.id]: 200 };
  mlClient.predict = async ({ itemId }) => ({ demandaPredicha: demanda[Number(String(itemId).split('-').pop())] ?? 0, metodo: 'ml' });
  const original = [ARROZ.inventario.stockActual, PANELA.inventario.stockActual];
  ARROZ.inventario.stockActual = 5000;
  try {
    const compras = (await reordenService.listar(ADMIN)).filter((r) => r.comprar);
    assert.deepEqual(compras.map((r) => [r.producto.id, r.cantidad]), [[PANELA.id, 175], [ARROZ.id, 35000]]); // 35000 g = 70 lb
  } finally {
    [ARROZ.inventario.stockActual, PANELA.inventario.stockActual] = original;
  }
});

// --- Importación ---
const importar = async (fila) => {
  const creado = {};
  prisma.$transaction = async (fn) => fn(prisma);
  prisma.producto.findFirst = async () => null;
  prisma.producto.create = async ({ data }) => { creado.producto = data; return { id: 99, ...data }; };
  prisma.inventario.create = async ({ data }) => { creado.inventario = data; };
  prisma.inventario.findUnique = async () => null;
  prisma.venta.create = async ({ data }) => { creado.venta = data; };
  iaSync.syncVenta = async (v) => { creado.motor = v; };
  creado.resultado = await productosService.bulkCreate(ADMIN, { pymeId: PYME, productos: [{ nombre: 'X', precioVenta: 2800, costo: 2100, ...fila }] });
  return creado;
};

test('importar granel: el stock y las ventas del archivo van en la unidad de venta', async () => {
  const r = await importar({ granel: 'si', unidadVenta: 'lb', stockActual: 60.5, stockMinimo: 10, ventas: 4 });
  assert.equal(r.resultado.creados, 1);
  assert.deepEqual([r.inventario.stockActual, r.inventario.stockMinimo], [30250, 5000]);
  assert.deepEqual([r.venta.cantidad, r.venta.presentacion, r.venta.total], [2000, 'GRANEL', 11200]);
  assert.deepEqual([r.venta.precioUnitario, r.venta.costoUnitario], [5.6, 4.2]);
  assert.deepEqual([r.motor.cantidad, r.motor.precioUnitario], [2000, 5.6]);
});

test('importar granel sin unidad válida es un error, no un producto por unidad', async () => {
  const { resultado, producto } = await importar({ granel: 'si', unidadVenta: 'arroba', stockActual: 5 });
  assert.equal(producto, undefined);
  assert.match(resultado.errores[0].motivo, /unidadVenta inválida/);
});

test('importar por unidad no cambia', async () => {
  const r = await importar({ stockActual: 50, stockMinimo: 10, ventas: 4 });
  assert.deepEqual([r.inventario.stockActual, r.inventario.stockMinimo], [50, 10]);
  assert.deepEqual([r.venta.cantidad, r.venta.precioUnitario, r.venta.total], [4, 2800, 11200]);
  assert.deepEqual([r.motor.cantidad, r.motor.precioUnitario], [4, 2800]);
});
