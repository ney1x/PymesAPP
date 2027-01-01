/**
 * Permisos por sede: cada consulta incluye solo las sedes donde el rol del
 * usuario le da la capacidad. No necesita base de datos: las lecturas de Prisma se responden desde los arreglos de abajo,
 * aplicando de verdad el `where` que arma cada servicio.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const mlClient = require('../lib/mlClient');
const ventasAgregadas = require('../lib/ventasAgregadas');
Object.assign(ventasAgregadas, require('../lib/ventasAgregadas.memoria')(prisma)); // sin SQL
const chatService = require('./chat.service');
const ventasService = require('./ventas.service');
const facturasService = require('./facturas.service');
const dashboardService = require('./dashboard.service');
const contabilidadService = require('./contabilidad.service');
const prediccionesService = require('./predicciones.service');
const productosService = require('./productos.service');
const inventarioService = require('./inventario.service');
const rendimientoService = require('./rendimiento.service');
const pymesService = require('./pymes.service');

const PYME = 9001;
const NORTE = 501;
const SUR = 502;
const EMPLEADO = { id: -5, rol: 'COMERCIANTE' };
const DUENO = { id: -6, rol: 'COMERCIANTE' };
const SIN_PERMISO = 'Tu rol no tiene permiso para ver esa información. Escribe «¿qué puedo hacer?» y te digo qué puedes consultar.';

const producto = (id, nombre, sedeId) => ({
  id, nombre, codigo: `P${id}`, categoria: null, pymeId: PYME, sedeId, precioVenta: 10, costo: 5, costoCaja: 50, estado: 'ACTIVO', inventario: null,
});
const PRODUCTOS = [producto(1, 'Gaseosa', NORTE), producto(2, 'Jabon', SUR)];

const venta = (id, productoId, sedeId, cantidad) => ({
  id, productoId, sedeId, cantidad, pymeId: PYME, facturaId: null, factorPresentacion: 1,
  precioUnitario: 10, costoUnitario: 5, total: cantidad * 10, fecha: new Date(),
  producto: PRODUCTOS.find((p) => p.id === productoId),
});
const VENTAS = [
  venta(1, 1, NORTE, 3),
  venta(2, 1, SUR, 100), // la gaseosa se vendía en Sur antes de pasar a Norte
  venta(3, 2, SUR, 7),
];

const deSede = (id, sedeId, extra) => ({ id, pymeId: PYME, sedeId, fecha: new Date(), ...extra });
const FACTURAS = [NORTE, SUR].map((sedeId, i) => deSede(i + 1, sedeId, {
  ventas: [{ ...VENTAS[i === 0 ? 0 : 2], producto: { ...PRODUCTOS[i] } }],
}));
const GASTOS = [
  deSede(1, NORTE, { monto: 5, categoria: 'OTRO', descripcion: 'gasto norte' }),
  deSede(2, SUR, { monto: 50, categoria: 'NOMINA', descripcion: 'gasto sur' }),
];
const INVENTARIOS = PRODUCTOS.map((p) => ({ id: p.id, productoId: p.id, sedeId: p.sedeId, stockActual: 10, stockMinimo: 20, producto: p }));
const PREDICCIONES = PRODUCTOS.map((p) => ({
  id: p.id, productoId: p.id, demandaPredicha: 7, rentabilidadPredicha: 35, nivelConfianza: 0.5,
  horizonteDias: 7, createdAt: new Date(), producto: p,
}));
const AJUSTES = PRODUCTOS.map((p) => deSede(p.id, p.sedeId, {
  productoId: p.id, cantidad: -1, motivo: 'VENCIDO', costoUnitario: 5, producto: p,
}));

const cumple = (fila, where = {}) => Object.entries(where).every(([campo, valor]) => {
  if (campo === 'OR') return valor.some((c) => cumple(fila, c));
  if (campo === 'producto') return cumple(fila.producto, valor);
  if (valor && typeof valor === 'object' && !(valor instanceof Date)) {
    return (!valor.in || valor.in.includes(fila[campo]))
      && (!valor.gte || fila[campo] >= valor.gte)
      && (!valor.lte || fila[campo] <= valor.lte);
  }
  return fila[campo] === valor;
});

let membresias = [];
// Copias en cada lectura: los servicios borran costos sobre el objeto recibido.
const tabla = (filas) => async ({ where }) => filas.filter((f) => cumple(f, where)).map((f) => structuredClone(f));
prisma.pyme.findMany = async ({ where }) => (where.userId === DUENO.id ? [{ id: PYME }] : []);
prisma.pyme.findUnique = async ({ include }) => ({
  id: PYME, nombre: 'Tienda', userId: DUENO.id, pilotoInicio: null,
  ...(include?.productos ? { productos: structuredClone(PRODUCTOS) } : {}),
});
prisma.pyme_membresia.findMany = async ({ where }) => (where.userId === EMPLEADO.id ? membresias : []);
prisma.pyme_membresia.findFirst = async ({ where }) => (where.userId === EMPLEADO.id ? membresias[0] ?? null : null);
prisma.sede.findMany = async () => [{ id: NORTE, nombre: 'Norte' }, { id: SUR, nombre: 'Sur' }];
prisma.stock_diario.findMany = async () => [];
prisma.producto.findMany = tabla(PRODUCTOS);
prisma.venta.findMany = tabla(VENTAS);
prisma.factura.findMany = tabla(FACTURAS);
prisma.gasto.findMany = tabla(GASTOS);
prisma.inventario.findMany = tabla(INVENTARIOS);
prisma.prediccion.findMany = tabla(PREDICCIONES);
prisma.ajuste_inventario.findMany = tabla(AJUSTES);

const miembro = (rol, sedeId, extra = []) => ({
  pymeId: PYME, sedeId, rol, rolesExtra: extra.map((r) => ({ rol: r })),
});

async function preguntar(mensaje, ...roles) {
  membresias = roles;
  chatService.limpiarHistorial(EMPLEADO.id);
  chatService.llm = { chat: async () => { throw new Error('no debe usar el modelo'); } };
  return chatService.procesarMensaje(EMPLEADO, mensaje);
}

test('un vendedor de una sede no ve las ventas que ese producto tuvo en otra', async () => {
  const r = await preguntar('cuanto he vendido de gaseosa', miembro('VENDEDOR', NORTE));
  assert.match(r, /se vendieron 3 unidades de Gaseosa, por un total de \$30\./);
});

test('un vendedor de toda la PYME sigue viendo la suma de sus sedes', async () => {
  const r = await preguntar('cuanto he vendido de gaseosa', miembro('VENDEDOR', null));
  assert.match(r, /se vendieron 103 unidades de Gaseosa, por un total de \$1030\./);
});

test('un administrador ve las ventas de todas las sedes', async () => {
  const ventas = await ventasService.historialProducto({ id: 1, rol: 'ADMIN' }, 1);
  assert.equal(ventas.reduce((s, v) => s + v.cantidad, 0), 103);
});

test('analista en una sede y vendedor en otra: los márgenes son solo de la primera', async () => {
  const r = await preguntar('cual es el producto mas rentable', miembro('ANALISTA', NORTE), miembro('VENDEDOR', SUR));
  assert.match(r, /Gaseosa, con un margen de \$15 /);
  assert.doesNotMatch(r, /Jabon/);
});

test('vendedor en una sede e inventario en otra: las ventas son solo de la primera', async () => {
  const roles = [miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR)];
  assert.equal(await preguntar('cuanto vendi hoy', ...roles), 'Hoy vendiste $30 en 1 venta.');
  assert.equal(await preguntar('cuanto he vendido de jabon', ...roles), SIN_PERMISO);
  assert.doesNotMatch(await preguntar('cual es el producto mas vendido', ...roles), /Jabon/);
});

test('un rol extra también da acceso a las ventas de su sede', async () => {
  const r = await preguntar('cuanto he vendido de jabon', miembro('INVENTARIO', SUR, ['VENDEDOR']));
  assert.match(r, /se vendieron 7 unidades de Jabon/);
});

// --- Pantallas ---
const como = (...roles) => { membresias = roles; return EMPLEADO; };
const sedesDe = (filas) => filas.map((f) => f.sedeId).sort();
const ANALISTA_NORTE = [miembro('ANALISTA', NORTE), miembro('VENDEDOR', SUR)];

test('Dashboard: solo las sedes donde el rol lo permite', async () => {
  for (const filtro of [{}, { pymeId: PYME }]) {
    const d = await dashboardService.get(como(...ANALISTA_NORTE), filtro);
    assert.equal(d.resumen.ingresos, 30);
    assert.equal(d.resumen.numeroProductos, 1);
    assert.deepEqual(d.productosBajoStock.map((p) => p.nombre), ['Gaseosa']);
    assert.deepEqual(d.rankingRentabilidad.map((p) => p.nombre), ['Gaseosa']);
  }
  const dueno = await dashboardService.get(DUENO, { pymeId: PYME });
  assert.equal(dueno.resumen.ingresos, 1100);
});

test('Contabilidad: ingresos, gastos e inventario solo de las sedes permitidas', async () => {
  for (const filtro of [{}, { pymeId: PYME }]) {
    const c = await contabilidadService.get(como(...ANALISTA_NORTE), { ...filtro, desde: new Date(Date.now() - 86400000) });
    assert.equal(c.resumen.ingresos, 30);
    assert.equal(c.resumen.gastos, 5);
    assert.equal(c.inventario.capitalInmovilizado, 50);
  }
  const dueno = await contabilidadService.get(DUENO, { pymeId: PYME, desde: new Date(Date.now() - 86400000) });
  assert.equal(dueno.resumen.ingresos, 1100);
  assert.equal(dueno.resumen.gastos, 55);
});

test('los resúmenes del asistente usan ese mismo alcance', async () => {
  assert.match(await preguntar('resumen del negocio', ...ANALISTA_NORTE), /ingresos \$30, /);
  assert.match(await preguntar('cuanto gane este mes', ...ANALISTA_NORTE), /Ingresos \$30 .* gastos \$5\./);
});

test('historial de ventas: solo las sedes con verVentas', async () => {
  const user = como(miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR));
  assert.deepEqual(sedesDe(await facturasService.list(user)), [NORTE]);
  assert.deepEqual(sedesDe(await ventasService.list(user)), [NORTE]);
  assert.equal((await facturasService.list(DUENO, { pymeId: PYME })).length, 2);
  assert.equal((await ventasService.list(DUENO, { pymeId: PYME })).length, 3);
});

test('el listado de ventas exige verVentas', async () => {
  const user = como(miembro('INVENTARIO', null));
  assert.deepEqual(await ventasService.list(user), []);
  await assert.rejects(ventasService.list(user, { pymeId: PYME }), { statusCode: 403 });
});

test('el costo se oculta en las sedes donde el rol no lo ve', async () => {
  const user = como(...ANALISTA_NORTE);
  const costoPorSede = (filas, costo) => Object.fromEntries(filas.map((f) => [f.sedeId, costo(f) !== undefined]));
  const esperado = { [NORTE]: true, [SUR]: false };
  assert.deepEqual(costoPorSede(await facturasService.list(user), (f) => f.ventas[0].costoUnitario), esperado);
  assert.deepEqual(costoPorSede(await ventasService.list(user), (v) => v.costoUnitario), esperado);
  assert.deepEqual(costoPorSede(await productosService.list(user), (p) => p.costo), esperado);
  assert.ok((await productosService.list(DUENO, { pymeId: PYME })).every((p) => p.costo === 5));
});

test('comparativa entre sedes: solo las que el analista puede ver', async () => {
  const sedes = await ventasService.comparativaSedes(como(...ANALISTA_NORTE), { pymeId: PYME });
  assert.deepEqual(sedes.map((s) => [s.nombre, s.ingresos]), [['Norte', 30]]);
  assert.equal((await ventasService.comparativaSedes(DUENO, { pymeId: PYME })).length, 2);
});

test('predicciones: solo las sedes con verPredicciones', async () => {
  const p = await prediccionesService.list(como(...ANALISTA_NORTE));
  assert.deepEqual(p.map((x) => [x.producto.nombre, x.rentabilidadPredicha]), [['Gaseosa', 35]]);
  assert.equal((await prediccionesService.list(DUENO, { pymeId: PYME })).length, 2);
});

test('Rendimiento: un analista de una sede no ve los datos de las demás', async () => {
  const r = await rendimientoService.get(como(miembro('ANALISTA', NORTE)), { pymeId: PYME, detalle: '1' });
  assert.equal(r.negocio.resumen.ingresos, 30);
  assert.equal(r.negocio.resumen.gastos, 5);
  assert.equal(r.uso.productos, 1);
  assert.equal(r.uso.prediccionesGeneradas, 1);
  assert.deepEqual(r.datos.gastos.map((g) => g.descripcion), ['gasto norte']);
  assert.deepEqual(r.datos.ajustes.map((a) => a.producto), ['Gaseosa']);

  const dueno = await rendimientoService.get(DUENO, { pymeId: PYME });
  assert.equal(dueno.negocio.resumen.ingresos, 1100);
  assert.equal(dueno.uso.productos, 2);
});

test('ajustes de inventario: solo los de la sede del empleado', async () => {
  const user = como(miembro('INVENTARIO', NORTE));
  assert.deepEqual(sedesDe(await inventarioService.listAjustes(user, { pymeId: PYME })), [NORTE]);
  assert.equal((await inventarioService.listAjustes(DUENO, { pymeId: PYME })).length, 2);
});

test('con el mismo rol en dos sedes se ven las dos, también al elegir la PYME', async () => {
  const user = como(miembro('ANALISTA', NORTE), miembro('ANALISTA', SUR));
  const filtro = { pymeId: PYME };
  assert.equal((await ventasService.comparativaSedes(user, filtro)).length, 2);
  assert.equal((await dashboardService.get(user, filtro)).resumen.ingresos, 1100);
  assert.equal((await rendimientoService.get(user, filtro)).uso.productos, 2);
  assert.equal((await inventarioService.listAjustes(user, filtro)).length, 2);
  assert.deepEqual(sedesDe(await facturasService.list(user, filtro)), [NORTE, SUR]);
});

test('al elegir la PYME no importa el orden de las membresías', async () => {
  const user = como(...[...ANALISTA_NORTE].reverse());
  const filtro = { pymeId: PYME };
  assert.equal((await dashboardService.get(user, filtro)).resumen.ingresos, 30);
  assert.deepEqual((await ventasService.comparativaSedes(user, filtro)).map((s) => s.nombre), ['Norte']);
  assert.equal((await rendimientoService.get(user, filtro)).negocio.resumen.ingresos, 30);
});

test('pedir una sede sin permiso devuelve vacío, no los datos de otra sede', async () => {
  const user = como(miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR));
  for (const filtro of [{ sedeId: SUR }, { pymeId: PYME, sedeId: SUR }]) {
    assert.deepEqual(await facturasService.list(user, filtro), []);
  }
  assert.deepEqual(sedesDe(await facturasService.list(user, { pymeId: PYME, sedeId: String(NORTE) })), [NORTE]);
});

// --- Costo de los productos ---
const COSTOS = ['costo', 'costoCaja', 'margen'];
const conCosto = (producto) => COSTOS.some((campo) => campo in producto);

test('un vendedor no recibe el costo en el inventario ni en el detalle de la PYME', async () => {
  const user = como(miembro('VENDEDOR', null));
  const inventarios = await inventarioService.list(user, { pymeId: PYME });
  assert.equal(inventarios.length, 2);
  assert.ok(inventarios.every((i) => !conCosto(i.producto) && i.producto.precioVenta === 10 && i.stockActual === 10));

  const alertas = await inventarioService.list(user, { alertas: 'true' });
  assert.ok(alertas.length === 2 && alertas.every((i) => !conCosto(i.producto)));

  const { productos } = await pymesService.getById(PYME, user);
  assert.equal(productos.length, 2);
  assert.ok(productos.every((x) => !conCosto(x) && x.precioVenta === 10));
});

test('quien edita productos o lleva las cuentas sigue viendo el costo', async () => {
  for (const user of [DUENO, { id: 1, rol: 'ADMIN' }]) {
    assert.ok((await inventarioService.list(user)).every((i) => i.producto.costo === 5));
    assert.ok((await pymesService.getById(PYME, user)).productos.every((x) => x.costo === 5 && x.costoCaja === 50));
  }
  for (const rol of ['INVENTARIO', 'ANALISTA']) {
    const user = como(miembro(rol, null));
    assert.ok((await inventarioService.list(user)).every((i) => i.producto.costo === 5), rol);
    assert.ok((await pymesService.getById(PYME, user)).productos.every((x) => x.costo === 5), rol);
  }
});

test('el detalle de la PYME solo trae los productos de las sedes del empleado', async () => {
  const { productos } = await pymesService.getById(PYME, como(miembro('INVENTARIO', NORTE)));
  assert.deepEqual(productos.map((x) => x.nombre), ['Gaseosa']);
});

test('con roles distintos por sede, el costo se ve solo donde corresponde', async () => {
  const user = como(...ANALISTA_NORTE);
  const esperado = { Gaseosa: true, Jabon: false };
  const costos = (productos) => Object.fromEntries(productos.map((x) => [x.nombre, conCosto(x)]));
  assert.deepEqual(costos((await inventarioService.list(user)).map((i) => i.producto)), esperado);
  assert.deepEqual(costos((await pymesService.getById(PYME, user)).productos), esperado);
});

test('una factura registrada en otra sede no revela el costo de sus productos', async () => {
  const deSur = { ...VENTAS[2], producto: { ...PRODUCTOS[1] } };
  FACTURAS.push(deSede(3, NORTE, { ventas: [deSur] }));
  try {
    const user = como(...ANALISTA_NORTE);
    const [linea] = (await facturasService.list(user)).find((f) => f.id === 3).ventas;
    assert.equal(linea.costoUnitario, undefined);
    assert.ok(!conCosto(linea.producto));
    const [completa] = (await facturasService.list(DUENO)).find((f) => f.id === 3).ventas;
    assert.equal(completa.costoUnitario, 5);
  } finally {
    FACTURAS.pop();
  }
});

test('una venta antigua no revela el costo de un producto que cambió de sede', async () => {
  VENTAS.push(venta(4, 2, NORTE, 1)); // el jabón, hoy en Sur, se vendió en Norte
  try {
    const antigua = (await ventasService.list(como(...ANALISTA_NORTE))).find((v) => v.id === 4);
    assert.equal(antigua.total, 10);
    assert.ok(!conCosto(antigua.producto));
  } finally {
    VENTAS.pop();
  }
});

test('el detalle de un producto sin sede oculta el costo si ningún rol lo permite ahí', async () => {
  prisma.producto.findUnique = async () => ({ ...producto(3, 'Escoba', null), pyme: { userId: DUENO.id } });
  assert.ok(!conCosto(await productosService.getById(3, como(...ANALISTA_NORTE))));
  assert.equal((await productosService.getById(3, DUENO)).costo, 5);
  assert.equal((await productosService.getById(3, como(miembro('ANALISTA', null)))).costo, 5);
});

test('inventario y productos: con dos sedes se ven las dos, y el filtro respeta la elegida', async () => {
  for (const roles of [[NORTE, SUR], [SUR, NORTE]]) {
    const user = como(...roles.map((sedeId) => miembro('INVENTARIO', sedeId)));
    for (const listar of [inventarioService.list, productosService.list]) {
      assert.deepEqual(sedesDe(await listar(user, { pymeId: PYME })), [NORTE, SUR]);
      assert.deepEqual(sedesDe(await listar(user, { pymeId: PYME, sedeId: String(SUR) })), [SUR]);
      assert.deepEqual(sedesDe(await listar(user, { sedeId: NORTE })), [NORTE]);
    }
  }
});

test('inventario y productos: pedir una sede ajena no muestra sus datos', async () => {
  const user = como(miembro('INVENTARIO', NORTE));
  for (const listar of [inventarioService.list, productosService.list]) {
    assert.deepEqual(sedesDe(await listar(user, { pymeId: PYME })), [NORTE]);
    assert.deepEqual(await listar(user, { pymeId: PYME, sedeId: SUR }), []);
    assert.deepEqual(sedesDe(await listar(DUENO, { pymeId: PYME, sedeId: SUR })), [SUR]);
  }
});

// --- Detalle y predicción de un producto ---
const AJENO = { ...producto(9, 'De otra PYME', 601), pymeId: 9002, pyme: { userId: -99 } };
const conProductos = () => {
  const filas = [...PRODUCTOS.map((p) => ({ ...p, pyme: { userId: DUENO.id } })), AJENO];
  prisma.producto.findUnique = async ({ where }) => structuredClone(filas.find((p) => p.id === where.id) ?? null);
  const guardadas = [];
  prisma.prediccion.create = async ({ data }) => { guardadas.push(data.productoId); return { id: 1, ...data }; };
  mlClient.predict = async () => ({ demandaPredicha: 7, nivelConfianza: 0.5 });
  return guardadas;
};
const enAmbosOrdenes = async (roles, prueba) => {
  for (const orden of [roles, [...roles].reverse()]) await prueba(como(...orden));
};

test('el detalle de un producto se abre en cualquiera de las sedes de la persona', async () => {
  conProductos();
  await enAmbosOrdenes([miembro('INVENTARIO', NORTE), miembro('INVENTARIO', SUR)], async (user) => {
    assert.equal((await productosService.getById(1, user)).nombre, 'Gaseosa');
    assert.equal((await productosService.getById(2, user)).nombre, 'Jabon');
  });
  await enAmbosOrdenes(ANALISTA_NORTE, async (user) => {
    assert.ok(conCosto(await productosService.getById(1, user)));
    assert.ok(!conCosto(await productosService.getById(2, user)));
  });
});

test('el detalle de un producto sigue cerrado fuera de las sedes de la persona', async () => {
  conProductos();
  const prohibido = { statusCode: 403 };
  await assert.rejects(productosService.getById(2, como(miembro('INVENTARIO', NORTE))), prohibido);
  await assert.rejects(productosService.getById(1, como()), prohibido);
  for (const user of [como(miembro('INVENTARIO', null)), DUENO]) {
    assert.equal((await productosService.getById(2, user)).nombre, 'Jabon');
    await assert.rejects(productosService.getById(9, user), prohibido);
  }
  assert.equal((await productosService.getById(9, { id: 1, rol: 'ADMIN' })).id, 9);
});

test('tras una venta, la predicción se actualiza en cualquiera de las sedes del vendedor', async () => {
  const guardadas = conProductos();
  await enAmbosOrdenes([miembro('VENDEDOR', NORTE), miembro('VENDEDOR', SUR)], async (user) => {
    for (const id of [1, 2]) await prediccionesService.generarParaProductoInterno(user, id);
  });
  assert.deepEqual(guardadas, [1, 2, 1, 2]);
  await assert.rejects(prediccionesService.generarParaProductoInterno(como(miembro('VENDEDOR', NORTE)), 2), { statusCode: 403 });
});

test('generar la predicción de un producto exige la capacidad en su sede', async () => {
  const guardadas = conProductos();
  await enAmbosOrdenes([miembro('OWNER', SUR), miembro('VENDEDOR', NORTE)], async (user) => {
    await prediccionesService.generarParaProducto(user, 2);
    await assert.rejects(prediccionesService.generarParaProducto(user, 1), { statusCode: 403 });
  });
  await prediccionesService.generarParaProducto(DUENO, 1);
  assert.deepEqual(guardadas, [2, 2, 1]);
});
