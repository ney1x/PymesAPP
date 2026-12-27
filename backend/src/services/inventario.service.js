const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const {
  accesoCondiciones, accesoWhere, alcanceConCapacidad, cumpleAcceso, tieneAcceso, resolverSedeId,
} = require('./acceso.util');
const { exigirCapacidad, ocultarCosto } = require('./permisos');
const { registrarStock } = require('../lib/stockDiario.util');
const { factorBase } = require('../lib/unidades.util');

const list = async (user, { alertas, pymeId, sedeId } = {}) => {
  const sedeIdFinal = await resolverSedeId(pymeId, user, sedeId);

  const inventarios = await prisma.inventario.findMany({
    where: {
      ...(await accesoWhere(user, 'producto')),
      ...(pymeId ? { producto: { pymeId: Number(pymeId) } } : {}),
      ...(sedeIdFinal ? { sedeId: sedeIdFinal } : {}),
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

const update = async (id, user, data) => {
  const inventario = await prisma.inventario.findUnique({
    where: { id: Number(id) },
    include: { producto: { include: { pyme: true } } },
  });

  if (!inventario) throw new ApiError(404, 'Inventario no encontrado');
  const acceso = { pymeId: inventario.producto.pymeId, sedeId: inventario.sedeId, pyme: inventario.producto.pyme };
  if (!(await tieneAcceso(acceso, user))) {
    throw new ApiError(403, 'No tiene acceso a este inventario');
  }
  await exigirCapacidad(user, inventario.producto.pymeId, 'modificarInventario');

  const updated = await prisma.inventario.update({
    where: { id: inventario.id },
    data: {
      stockActual: data.stockActual ?? undefined,
      stockMinimo: data.stockMinimo ?? undefined,
      stockMaximo: data.stockMaximo ?? undefined,
      ubicacion: data.ubicacion ?? undefined,
    },
  });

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

const crearAjuste = async (user, { productoId, motivo, cantidad, stockContado, nota } = {}) => {
  if (!MOTIVOS_AJUSTE.includes(motivo)) throw new ApiError(400, 'Motivo de ajuste inválido');

  const inventario = await prisma.inventario.findUnique({
    where: { productoId: Number(productoId) },
    include: { producto: { include: { pyme: true } } },
  });
  if (!inventario) throw new ApiError(404, 'Inventario no encontrado para el producto');
  const acceso = { pymeId: inventario.producto.pymeId, sedeId: inventario.sedeId, pyme: inventario.producto.pyme };
  if (!(await tieneAcceso(acceso, user))) {
    throw new ApiError(403, 'No tiene acceso a este inventario');
  }
  await exigirCapacidad(user, inventario.producto.pymeId, 'modificarInventario');

  let delta;
  if (motivo === 'CONTEO') {
    const contado = Math.round(Number(stockContado));
    if (!Number.isFinite(contado) || contado < 0) throw new ApiError(400, 'Stock contado inválido');
    delta = contado - inventario.stockActual;
  } else {
    const n = Math.round(Number(cantidad));
    if (!Number.isFinite(n) || n <= 0) throw new ApiError(400, 'La cantidad debe ser mayor que cero');
    delta = motivo === 'ENTRADA' ? n : -n;
    if (inventario.stockActual + delta < 0) {
      throw new ApiError(400, `No hay tanto stock: quedan ${inventario.stockActual}`);
    }
  }
  if (delta === 0) throw new ApiError(400, 'El ajuste no cambia el stock');

  const ajuste = await prisma.$transaction(async (tx) => {
    const creado = await tx.ajuste_inventario.create({
      data: {
        pymeId: inventario.producto.pymeId,
        sedeId: inventario.sedeId ?? null,
        productoId: inventario.productoId,
        cantidad: delta,
        motivo,
        nota: nota ? String(nota).slice(0, 255) : null,
        costoUnitario: costoPorUnidadBase(inventario.producto),
        registradoPorId: user.id ?? null,
      },
    });
    await tx.inventario.update({
      where: { id: inventario.id },
      data: { stockActual: { increment: delta } },
    });
    return creado;
  });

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
    include: { producto: { include: { pyme: true } } },
  });

  if (!inventario) throw new ApiError(404, 'Inventario no encontrado para el producto');
  const acceso = { pymeId: inventario.producto.pymeId, sedeId: inventario.sedeId, pyme: inventario.producto.pyme };
  if (!(await tieneAcceso(acceso, user))) {
    throw new ApiError(403, 'No tiene acceso a este inventario');
  }
  await exigirCapacidad(user, inventario.producto.pymeId, 'modificarInventario');

  const actualizado = await prisma.inventario.update({
    where: { id: inventario.id },
    data: { stockActual: { increment: cantidad } },
  });
  await registrarStock(prisma, [inventario.productoId]);
  return actualizado;
};

module.exports = {
  list, update, ajustarStock, crearAjuste, listAjustes, costoPorUnidadBase, MOTIVOS_AJUSTE, MOTIVOS_MERMA,
};
