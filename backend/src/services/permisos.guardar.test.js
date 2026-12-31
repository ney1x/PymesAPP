/**
 * Permisos al guardar: cada escritura exige la capacidad en la sede del registro
 * y en la sede de destino, contando todas las membresías de la persona. No
 * necesita base de datos: Prisma se responde desde las tablas de abajo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const iaSync = require('../lib/iaSync');
const prediccionesService = require('./predicciones.service');
const productosService = require('./productos.service');
const inventarioService = require('./inventario.service');
const facturasService = require('./facturas.service');
const gastosService = require('./gastos.service');

const PYME = 9001;
const OTRA_PYME = 9002;
const NORTE = 501;
const SUR = 502;
const AJENA = 601; // sede de OTRA_PYME
const EMPLEADO = { id: -5, rol: 'COMERCIANTE' };
const DUENO = { id: -6, rol: 'COMERCIANTE' };
const ADMIN = { id: -7, rol: 'ADMIN' };
const PROHIBIDO = { statusCode: 403 };

const PYMES = [
  { id: PYME, nombre: 'Tienda', userId: DUENO.id },
  { id: OTRA_PYME, nombre: 'Ajena', userId: -99 },
];
const SEDES = [
  { id: NORTE, pymeId: PYME, nombre: 'Norte' },
  { id: SUR, pymeId: PYME, nombre: 'Sur' },
  { id: AJENA, pymeId: OTRA_PYME, nombre: 'Ajena' },
];

let bd;
let membresias;
const mesPasado = () => { const h = new Date(); return new Date(h.getFullYear(), h.getMonth() - 1, 10); };

// Producto, inventario y gasto comparten id: 1 = Norte, 2 = Sur, 3 = sin sede.
const reiniciar = () => {
  const sedes = [[1, NORTE], [2, SUR], [3, null]];
  membresias = [];
  bd = {
    producto: sedes.map(([id, sedeId]) => ({
      id, sedeId, pymeId: PYME, nombre: `Producto ${id}`, codigo: `P${id}`, precioVenta: 10, costo: 5, estado: 'ACTIVO',
    })),
    inventario: sedes.map(([id, sedeId]) => ({ id, productoId: id, sedeId, stockActual: 10, stockMinimo: 2 })),
    gasto: sedes.map(([id, sedeId]) => ({
      id, sedeId, pymeId: PYME, categoria: 'OTRO', descripcion: `gasto ${id}`, monto: 5, fecha: mesPasado(),
    })),
    factura: [], venta: [], ajuste_inventario: [], prediccion: [], stock_diario: [],
  };
};
test.beforeEach(reiniciar);

const cumple = (fila, where = {}) => Object.entries(where).every(([campo, valor]) => {
  if (campo === 'OR') return valor.some((c) => cumple(fila, c));
  if (valor && typeof valor === 'object') {
    return (!valor.in || valor.in.includes(fila[campo]))
      && (!valor.gte || fila[campo] >= valor.gte)
      && (!valor.lt || fila[campo] < valor.lt);
  }
  return fila[campo] === valor;
});

const aplicar = (fila, data) => {
  for (const [campo, valor] of Object.entries(data)) {
    if (valor === undefined) continue;
    if (valor?.increment !== undefined) fila[campo] += valor.increment;
    else if (valor?.decrement !== undefined) fila[campo] -= valor.decrement;
    else fila[campo] = valor;
  }
  return fila;
};

const conRelaciones = (modelo, fila, include) => {
  if (!fila) return null;
  const copia = structuredClone(fila);
  if (include?.pyme) copia.pyme = structuredClone(PYMES.find((p) => p.id === fila.pymeId));
  if (include?.producto) {
    const p = bd.producto.find((x) => x.id === fila.productoId);
    copia.producto = conRelaciones('producto', p, include.producto.include);
  }
  if (include?.ventas) {
    copia.ventas = bd.venta.filter((v) => v.facturaId === fila.id)
      .map((v) => conRelaciones('venta', v, include.ventas.include));
  }
  return copia;
};

for (const modelo of ['producto', 'inventario', 'gasto', 'factura', 'venta', 'ajuste_inventario', 'prediccion', 'stock_diario']) {
  const buscar = (where) => bd[modelo].filter((f) => cumple(f, where));
  const crear = (data) => {
    const fila = { id: 100 + bd[modelo].length, ...data };
    bd[modelo].push(fila);
    return structuredClone(fila);
  };
  Object.assign(prisma[modelo], {
    findUnique: async ({ where, include }) => conRelaciones(modelo, buscar(where)[0], include),
    findFirst: async ({ where, include }) => conRelaciones(modelo, buscar(where)[0], include),
    findMany: async ({ where, include } = {}) => buscar(where).map((f) => conRelaciones(modelo, f, include)),
    create: async ({ data }) => crear(data),
    createMany: async ({ data }) => { data.forEach(crear); return { count: data.length }; },
    update: async ({ where, data }) => structuredClone(aplicar(buscar(where)[0], data)),
    updateMany: async ({ where, data }) => {
      const filas = buscar(where);
      filas.forEach((f) => aplicar(f, data));
      return { count: filas.length };
    },
    upsert: async ({ where, update, create }) => {
      const fila = modelo === 'stock_diario' ? null : buscar(where)[0];
      return fila ? structuredClone(aplicar(fila, update)) : crear(create);
    },
    count: async ({ where }) => buscar(where).length,
    delete: async ({ where }) => { bd[modelo] = bd[modelo].filter((f) => !cumple(f, where)); },
    deleteMany: async ({ where }) => { bd[modelo] = bd[modelo].filter((f) => !cumple(f, where)); },
  });
}
prisma.$transaction = async (t) => (typeof t === 'function' ? t(prisma) : Promise.all(t));
prisma.pyme.findMany = async ({ where }) => PYMES.filter((p) => cumple(p, where));
prisma.pyme.findUnique = async ({ where }) => PYMES.find((p) => p.id === where.id) ?? null;
prisma.sede.findUnique = async ({ where }) => SEDES.find((s) => cumple(s, where)) ?? null;
prisma.sede.findFirst = prisma.sede.findUnique;
const deEmpleado = (where) => (where.userId === EMPLEADO.id
  ? membresias.filter((m) => where.pymeId === undefined || m.pymeId === where.pymeId) : []);
prisma.pyme_membresia.findMany = async ({ where }) => deEmpleado(where);
prisma.pyme_membresia.findFirst = async ({ where }) => deEmpleado(where)[0] ?? null;
iaSync.syncVenta = async () => {};
prediccionesService.generarParaProductoInterno = async () => {};

const miembro = (rol, sedeId, extra = []) => ({ pymeId: PYME, sedeId, rol, rolesExtra: extra.map((r) => ({ rol: r })) });
const como = (...roles) => { membresias = roles; return EMPLEADO; };
// Los dos órdenes: el resultado no puede depender de cuál membresía sale primero.
const enAmbosOrdenes = async (roles, prueba) => {
  for (const orden of [roles, [...roles].reverse()]) {
    reiniciar();
    await prueba(como(...orden));
  }
};
const fila = (modelo, id) => bd[modelo].find((f) => f.id === id);
const datos = (extra) => ({ pymeId: PYME, nombre: 'Nuevo', codigo: 'N1', precioVenta: 10, costo: 5, ...extra });
const linea = (productoId) => ({ productoId, cantidad: 1, precioUnitario: 10 });

const INVENTARIO_SUR = [miembro('INVENTARIO', SUR), miembro('VENDEDOR', NORTE)];

// --- Inventario ---
const ESCRITURAS_STOCK = {
  crearAjuste: (user, id) => inventarioService.crearAjuste(user, { productoId: id, motivo: 'ENTRADA', cantidad: 5 }),
  update: (user, id) => inventarioService.update(id, user, { stockActual: 15 }),
  ajustarStock: (user, id) => inventarioService.ajustarStock(id, 5, user),
};

for (const [nombre, escribir] of Object.entries(ESCRITURAS_STOCK)) {
  test(`inventario.${nombre}: solo en la sede donde el rol modifica inventario`, async () => {
    await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
      await escribir(user, 2);
      assert.equal(fila('inventario', 2).stockActual, 15);
      for (const id of [1, 3]) {
        await assert.rejects(escribir(user, id), PROHIBIDO);
        assert.equal(fila('inventario', id).stockActual, 10);
      }
      assert.ok(bd.ajuste_inventario.every((a) => a.productoId === 2));
    });
  });

  test(`inventario.${nombre}: dueño, ADMIN y rol en toda la PYME siguen pudiendo`, async () => {
    for (const user of [DUENO, ADMIN, EMPLEADO]) {
      reiniciar();
      como(miembro('INVENTARIO', null));
      for (const id of [1, 2, 3]) {
        await escribir(user, id);
        assert.equal(fila('inventario', id).stockActual, 15);
      }
    }
  });
}

test('inventario: manda la sede actual del producto, no la que quedó en su inventario', async () => {
  fila('inventario', 1).sedeId = SUR; // el producto pasó de Sur a Norte
  await assert.rejects(ESCRITURAS_STOCK.crearAjuste(como(miembro('INVENTARIO', SUR)), 1), PROHIBIDO);
  await ESCRITURAS_STOCK.crearAjuste(como(miembro('INVENTARIO', NORTE)), 1);
  assert.equal(bd.ajuste_inventario[0].sedeId, NORTE);
});

// --- Facturas ---
test('facturas: vende solo productos de la sede donde el rol vende', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    const f = await facturasService.create(user, { lineas: [linea(1)] });
    assert.equal(f.sedeId, NORTE);
    assert.equal(fila('inventario', 1).stockActual, 9);
    for (const lineas of [[linea(2)], [linea(3)], [linea(1), linea(2)]]) {
      await assert.rejects(facturasService.create(user, { lineas }), PROHIBIDO);
    }
    assert.equal(bd.factura.length, 1);
    assert.equal(fila('inventario', 2).stockActual, 10);
  });
});

test('facturas: el sedeId del cliente debe ser una sede donde puede vender', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    await assert.rejects(facturasService.create(user, { sedeId: SUR, lineas: [linea(1)] }), PROHIBIDO);
    assert.equal(bd.factura.length, 0);
    assert.equal((await facturasService.create(user, { sedeId: String(NORTE), lineas: [linea(1)] })).sedeId, NORTE);
  });
});

test('facturas: ni el dueño ni el ADMIN pueden usar una sede de otra PYME', async () => {
  for (const user of [DUENO, ADMIN]) {
    reiniciar();
    await assert.rejects(facturasService.create(user, { sedeId: AJENA, lineas: [linea(1)] }), { statusCode: 400 });
    assert.equal(bd.factura.length, 0);
    assert.equal((await facturasService.create(user, { sedeId: SUR, lineas: [linea(1), linea(2), linea(3)] })).sedeId, SUR);
  }
});

// --- Productos ---
test('productos: crear va a la sede donde el rol gestiona productos', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    const p = await productosService.create(user, datos());
    assert.equal(p.sedeId, SUR);
    assert.equal(bd.inventario.at(-1).sedeId, SUR);
    await assert.rejects(productosService.create(user, datos({ sedeId: NORTE })), PROHIBIDO);
    assert.equal(bd.producto.length, 4);
  });
});

test('productos: con el mismo rol en dos sedes se puede elegir cualquiera', async () => {
  await enAmbosOrdenes([miembro('INVENTARIO', NORTE), miembro('INVENTARIO', SUR)], async (user) => {
    assert.equal((await productosService.create(user, datos({ sedeId: NORTE }))).sedeId, NORTE);
    assert.equal((await productosService.create(user, datos({ sedeId: SUR }))).sedeId, SUR);
  });
});

test('productos: importar va a la sede donde el rol gestiona productos', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    const r = await productosService.bulkCreate(user, { pymeId: PYME, productos: [{ nombre: 'X', precioVenta: 3, costo: 1 }] });
    assert.deepEqual(r, { creados: 1, errores: [] });
    assert.equal(bd.producto.at(-1).sedeId, SUR);
  });
  await assert.rejects(productosService.bulkCreate(como(miembro('VENDEDOR', null)), { pymeId: PYME, productos: [] }), PROHIBIDO);
});

test('productos: editar y borrar solo en la sede donde el rol lo permite', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    for (const id of [1, 3]) {
      await assert.rejects(productosService.update(id, user, datos()), PROHIBIDO);
      await assert.rejects(productosService.remove(id, user), PROHIBIDO);
      assert.equal(fila('producto', id).nombre, `Producto ${id}`);
    }
    await productosService.update(2, user, datos({ inventario: { stockActual: 7 } }));
    assert.equal(fila('producto', 2).nombre, 'Nuevo');
    assert.equal(fila('inventario', 2).stockActual, 7);
    await productosService.remove(2, user);
    assert.equal(fila('producto', 2), undefined);
  });
});

test('productos: editar no permite mover a una sede o PYME sin permiso', async () => {
  await enAmbosOrdenes(INVENTARIO_SUR, async (user) => {
    for (const destino of [{ sedeId: NORTE }, { sedeId: null }, { pymeId: OTRA_PYME }]) {
      await assert.rejects(productosService.update(2, user, datos(destino)), PROHIBIDO);
    }
    assert.equal(fila('producto', 2).sedeId, SUR);
    assert.equal(fila('producto', 2).pymeId, PYME);
  });
  await assert.rejects(productosService.update(2, DUENO, datos({ sedeId: AJENA })), { statusCode: 400 });
  await assert.rejects(productosService.create(DUENO, datos({ sedeId: AJENA })), { statusCode: 400 });
  await productosService.update(2, DUENO, datos({ sedeId: NORTE }));
  assert.equal(fila('producto', 2).sedeId, NORTE);
});

test('productos: los campos que no son del formulario se ignoran', async () => {
  const user = como(miembro('INVENTARIO', SUR));
  const extra = {
    id: 77, ventas: { create: { total: 1 } }, pyme: { update: { nombre: 'X' } },
    inventario: { stockActual: 7, productoId: 1, sedeId: NORTE, producto: { update: { costo: 0 } } },
  };
  await productosService.update(2, user, datos(extra));
  const creado = await productosService.create(user, datos({ ...extra, codigo: 'N2' }));
  for (const p of [bd.producto[1], creado]) {
    assert.ok(!('ventas' in p) && !('pyme' in p) && p.id !== 77);
  }
  const inv = fila('inventario', 2);
  assert.deepEqual([inv.productoId, inv.sedeId, inv.stockActual, 'producto' in inv], [2, SUR, 7, false]);
});

// --- Gastos ---
const ANALISTA_SUR = [miembro('ANALISTA', SUR), miembro('VENDEDOR', NORTE)];
const gasto = (extra) => ({ pymeId: PYME, categoria: 'OTRO', monto: 9, ...extra });

test('gastos: crear solo en la sede donde el rol gestiona gastos', async () => {
  await enAmbosOrdenes(ANALISTA_SUR, async (user) => {
    assert.equal((await gastosService.create(user, gasto())).sedeId, SUR);
    assert.equal((await gastosService.create(user, gasto({ sedeId: SUR }))).sedeId, SUR);
    await assert.rejects(gastosService.create(user, gasto({ sedeId: NORTE })), PROHIBIDO);
    assert.equal(bd.gasto.length, 5);
  });
  await assert.rejects(gastosService.create(DUENO, gasto({ sedeId: AJENA })), { statusCode: 400 });
  assert.equal((await gastosService.create(DUENO, gasto())).sedeId, null);
});

test('gastos: editar y borrar solo en la sede donde el rol lo permite', async () => {
  await enAmbosOrdenes(ANALISTA_SUR, async (user) => {
    for (const id of [1, 3]) {
      await assert.rejects(gastosService.update(id, user, { monto: 1 }), PROHIBIDO);
      await assert.rejects(gastosService.remove(id, user), PROHIBIDO);
      assert.equal(fila('gasto', id).monto, 5);
    }
    await gastosService.update(2, user, { monto: 8, sedeId: SUR });
    assert.equal(fila('gasto', 2).monto, 8);
    await gastosService.remove(2, user);
    assert.equal(fila('gasto', 2), undefined);
  });
});

test('gastos: editar no permite mover a una sede sin permiso', async () => {
  await enAmbosOrdenes(ANALISTA_SUR, async (user) => {
    for (const sedeId of [NORTE, null]) {
      await assert.rejects(gastosService.update(2, user, { sedeId }), PROHIBIDO);
    }
    assert.equal(fila('gasto', 2).sedeId, SUR);
  });
  await assert.rejects(gastosService.update(2, DUENO, { sedeId: AJENA }), { statusCode: 400 });
  await gastosService.update(2, DUENO, { sedeId: null });
  assert.equal(fila('gasto', 2).sedeId, null);
});

test('gastos: duplicar el mes copia solo los de la sede permitida', async () => {
  await enAmbosOrdenes(ANALISTA_SUR, async (user) => {
    assert.deepEqual(await gastosService.duplicarMesAnterior(user, { pymeId: PYME }), { creados: 1 });
    assert.equal(bd.gasto.at(-1).sedeId, SUR);
    await assert.rejects(gastosService.duplicarMesAnterior(user, { pymeId: PYME, sedeId: NORTE }), PROHIBIDO);
  });
  reiniciar();
  assert.deepEqual(await gastosService.duplicarMesAnterior(DUENO, { pymeId: PYME }), { creados: 3 });
});

test('una sede "0" o vacía de tipo raro no evita la validación', async () => {
  for (const sedeId of ['0', []]) {
    const invalida = { statusCode: 400 };
    await assert.rejects(facturasService.create(DUENO, { sedeId, lineas: [linea(1)] }), invalida);
    await assert.rejects(gastosService.create(DUENO, gasto({ sedeId })), invalida);
    await assert.rejects(gastosService.update(2, DUENO, { sedeId }), invalida);
    await assert.rejects(productosService.create(DUENO, datos({ sedeId })), invalida);
    await assert.rejects(productosService.update(2, DUENO, datos({ sedeId })), invalida);
  }
  assert.equal(bd.factura.length, 0);
  assert.equal(bd.gasto.length, 3);
});
