const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const {
  accesoCondiciones, accesoWhere, alcanceConCapacidad, cumpleAcceso, exigirCapacidadEnSede,
} = require('./acceso.util');
const { ocultarCosto } = require('./permisos');
const { registrarStock } = require('../lib/stockDiario.util');
const { factorBase } = require('../lib/unidades.util');
const { ACTIVO, esInactivo } = require('../lib/productoActivo.util');

const list = async (user, { alertas, pymeId, sedeId } = {}) => {
  const inventarios = await prisma.inventario.findMany({
    where: {
      ...(await accesoWhere(user, 'producto')),
      // El filtro se suma (AND) al acceso. Manda la sede actual del producto.
      producto: {
        ...ACTIVO,
        ...(pymeId ? { pymeId: Number(pymeId) } : {}),
        ...(sedeId ? { sedeId: Number(sedeId) } : {}),
      },
    },
    include: {
      producto: { include: { pyme: true } },
    },
    orderBy: [{ stockActual: 'asc' }],
  });

  const condicionesCosto = await accesoCondiciones(user, 'verCostoProducto');
  for (const { producto } of inventarios) {
    if (!cumpleAcceso(producto, condicionesCosto)) ocultarCosto(producto);
  }

  const withAlerta = inventarios.map((inv) => ({
    ...inv,
    alerta: inv.stockActual <= inv.stockMinimo,
  }));

  if (alertas === 'true') {
    return withAlerta.filter((inv) => inv.alerta);
  }

  return withAlerta;
};

// Guarda solo si el stock sigue siendo el que la persona vio al abrir el
// formulario. Si otra caja vendió mientras tanto, escribir la cantidad tecleada
// borraría ese descuento.
const guardarSiNoCambio = async (db, productoId, datos, stockAnterior) => {
  const { count } = await db.inventario.updateMany({
    where: { productoId, stockActual: Number(stockAnterior) },
    data: datos,
  });
  if (!count) {
    throw new ApiError(409, 'El stock cambió mientras editabas. Revisa la cantidad y guarda de nuevo.');
  }
};

const update = async (id, user, data) => {
  const inventario = await prisma.inventario.findUnique({
    where: { id: Number(id) },
    include: { producto: true },
  });

  if (!inventario || esInactivo(inventario.producto)) throw new ApiError(404, 'Inventario no encontrado');
  await exigirCapacidadEnSede(user, inventario.producto, 'modificarInventario');

  const datos = {
    stockActual: data.stockActual ?? undefined,
    stockMinimo: data.stockMinimo ?? undefined,
    stockMaximo: data.stockMaximo ?? undefined,
    ubicacion: data.ubicacion ?? undefined,
  };
  let updated;
  if (datos.stockActual !== undefined && data.stockAnterior !== undefined) {
    await guardarSiNoCambio(prisma, inventario.productoId, datos, data.stockAnterior);
    updated = await prisma.inventario.findUnique({ where: { id: inventario.id } });
  } else {
    updated = await prisma.inventario.update({ where: { id: inventario.id }, data: datos });
  }

  await registrarStock(prisma, [inventario.productoId]);

  return { ...updated, alerta: updated.stockActual <= updated.stockMinimo };
};

// Motivos de ajuste. Los de MERMA son pérdida de mercancía (lo que mide el
// panel de Rendimiento); CONTEO corrige el stock contra un conteo físico y
// ENTRADA suma mercancía recibida.
const MOTIVOS_MERMA = ['VENCIDO', 'DANADO', 'PERDIDA'];
const MOTIVOS_AJUSTE = [...MOTIVOS_MERMA, 'CONTEO', 'ENTRADA'];

// Costo por unidad base: en granel el costo es por unidadVenta (libra, kg…)
// y el stock está en gramos/mililitros.
const costoPorUnidadBase = (producto) => {
  if (producto.granel && producto.unidadVenta) {
    const f = factorBase(producto.unidadVenta);
    return f ? producto.costo / f : producto.costo;
  }
  return producto.costo;
};

// Cuánto cambia el stock con un ajuste, partiendo de `stockActual`.
const deltaDeAjuste = ({ motivo, cantidad, stockContado }, stockActual) => {
  if (motivo === 'CONTEO') {
    const contado = Math.round(Number(stockContado));
    if (!Number.isFinite(contado) || contado < 0) throw new ApiError(400, 'Stock contado inválido');
    if (contado === stockActual) throw new ApiError(400, 'El ajuste no cambia el stock');
    return contado - stockActual;
  }
  const n = Math.round(Number(cantidad));
  if (!Number.isFinite(n) || n <= 0) throw new ApiError(400, 'La cantidad debe ser mayor que cero');
  if (motivo === 'ENTRADA') return n;
  if (stockActual < n) throw new ApiError(400, `No hay tanto stock: quedan ${stockActual}`);
  return -n;
};

const INTENTOS_AJUSTE = 5;

const crearAjuste = async (user, { productoId, motivo, cantidad, stockContado, nota } = {}) => {
  if (!MOTIVOS_AJUSTE.includes(motivo)) throw new ApiError(400, 'Motivo de ajuste inválido');

  const inventario = await prisma.inventario.findUnique({
    where: { productoId: Number(productoId) },
    include: { producto: true },
  });
  if (!inventario || esInactivo(inventario.producto)) throw new ApiError(404, 'Inventario no encontrado para el producto');
  await exigirCapacidadEnSede(user, inventario.producto, 'modificarInventario');

  // La condición va en el mismo UPDATE, como en las ventas: una merma necesita que
  // alcance el stock; un conteo, que siga siendo el leído, porque de él sale la
  // diferencia. Si otra caja vendió en medio, se vuelve a leer y a calcular.
  const intentar = (stockLeido) => prisma.$transaction(async (tx) => {
    const delta = deltaDeAjuste({ motivo, cantidad, stockContado }, stockLeido);
    let condicion = {}; // una entrada siempre se puede sumar
    if (motivo === 'CONTEO') condicion = { stockActual: stockLeido };
    else if (delta < 0) condicion = { stockActual: { gte: -delta } };
    const { count } = await tx.inventario.updateMany({
      where: { id: inventario.id, ...condicion },
      data: { stockActual: { increment: delta } },
    });
    if (!count) return null;
    return tx.ajuste_inventario.create({
      data: {
        pymeId: inventario.producto.pymeId,
        sedeId: inventario.producto.sedeId ?? null,
        productoId: inventario.productoId,
        cantidad: delta,
        motivo,
        nota: nota ? String(nota).slice(0, 255) : null,
        costoUnitario: costoPorUnidadBase(inventario.producto),
        registradoPorId: user.id ?? null,
      },
    });
  });

  let ajuste = await intentar(inventario.stockActual);
  for (let i = 1; !ajuste && i < INTENTOS_AJUSTE; i++) {
    const actual = await prisma.inventario.findUnique({ where: { id: inventario.id } });
    if (!actual) throw new ApiError(404, 'Inventario no encontrado para el producto');
    ajuste = await intentar(actual.stockActual);
  }
  if (!ajuste) throw new ApiError(409, 'El stock está cambiando en este momento. Intenta de nuevo.');

  await registrarStock(prisma, [inventario.productoId]);
  const actualizado = await prisma.inventario.findUnique({ where: { id: inventario.id } });
  return { ajuste, stockActual: actualizado.stockActual };
};

const listAjustes = async (user, { pymeId, desde, hasta } = {}) => {
  if (!pymeId) throw new ApiError(400, 'pymeId es requerido');
  return prisma.ajuste_inventario.findMany({
    where: {
      ...(await alcanceConCapacidad(user, 'verInventario', { pymeId })),
      ...(desde || hasta
        ? { fecha: { ...(desde ? { gte: new Date(desde) } : {}), ...(hasta ? { lte: new Date(hasta) } : {}) } }
        : {}),
    },
    include: { producto: { select: { id: true, nombre: true, codigo: true } } },
    orderBy: { fecha: 'desc' },
  });
};

const ajustarStock = async (productoId, cantidad, user) => {
  const inventario = await prisma.inventario.findUnique({
    where: { productoId: Number(productoId) },
    include: { producto: true },
  });

  if (!inventario || esInactivo(inventario.producto)) throw new ApiError(404, 'Inventario no encontrado para el producto');
  await exigirCapacidadEnSede(user, inventario.producto, 'modificarInventario');

  const actualizado = await prisma.inventario.update({
    where: { id: inventario.id },
    data: { stockActual: { increment: cantidad } },
  });
  await registrarStock(prisma, [inventario.productoId]);
  return actualizado;
};

module.exports = {
  list, update, guardarSiNoCambio, ajustarStock, crearAjuste, listAjustes, costoPorUnidadBase, MOTIVOS_AJUSTE, MOTIVOS_MERMA,
};
