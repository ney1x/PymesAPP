const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const prediccionesService = require('./predicciones.service');
const iaSync = require('../lib/iaSync');
const { registrarStock } = require('../lib/stockDiario.util');
const {
  accesoCondiciones, alcanceConCapacidad, cumpleAcceso, exigirSedeDestino, ocultarCostosDeVentas,
} = require('./acceso.util');
const {
  esUnidadGranel,
  dimensionDe,
  factorBase,
  formatDesdeBase,
  REDONDEO_GRANEL,
} = require('../lib/unidades.util');
const { esInactivo } = require('../lib/productoActivo.util');

// Línea por línea: una factura puede llevar productos de otra sede.
const ocultarCostosFactura = async (user, factura) => ({
  ...factura, ventas: await ocultarCostosDeVentas(user, factura.ventas),
});

// Resuelve una línea de carrito según su presentación (UNIDAD | CAJA |
// GRANEL). El stock, el ranking de unidades y el espejo al motor de IA
// siempre razonan en UNIDAD BASE (`unidadesBase`); el ticket conserva lo que
// pidió el cliente con su propio precio. `total` es lo efectivamente cobrado
// por la línea (para GRANEL por importe no es `precioUnitario * cantidad`).
// Un producto sin `unidadesPorCaja` (>=2) solo admite UNIDAD.
const FACTOR_CAJA_MINIMO = 2;

// GRANEL: `linea.granel = { modo: 'MEDIDA' | 'IMPORTE', valor, unidad }`.
//  - MEDIDA: `valor` es peso/volumen en `unidad` (o en `producto.unidadVenta`
//    si no se manda / no es compatible). El total se redondea a $50.
//  - IMPORTE: `valor` son pesos; se cobra exacto y se deriva la cantidad.
// `cantidad` sale ya en unidad base (g/ml) y `factorPresentacion` = 1.
const resolverLineaGranel = (producto, linea) => {
  const g = linea.granel || {};
  const modo = g.modo === 'IMPORTE' ? 'IMPORTE' : 'MEDIDA';
  const valor = Number(g.valor);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new ApiError(400, `Cantidad inválida para "${producto.nombre}"`);
  }

  const factorProducto = factorBase(producto.unidadVenta); // g/ml por unidadVenta
  const precioUnitario = producto.precioVenta / factorProducto; // $ por g/ml
  const costoUnitario = producto.costo / factorProducto;

  let base; // g/ml, entero
  let total; // $ a cobrar
  if (modo === 'IMPORTE') {
    total = Math.round(valor);
    base = Math.max(1, Math.round(valor / precioUnitario));
  } else {
    // El cajero puede teclear en otra unidad de la misma dimensión que la
    // del producto (producto por kg, teclea onzas).
    const unidadEntrada =
      esUnidadGranel(g.unidad) && dimensionDe(g.unidad) === dimensionDe(producto.unidadVenta)
        ? g.unidad
        : producto.unidadVenta;
    base = Math.max(1, Math.round(valor * factorBase(unidadEntrada)));
    total = Math.round((base * precioUnitario) / REDONDEO_GRANEL) * REDONDEO_GRANEL;
  }

  return {
    cantidad: base,
    presentacion: 'GRANEL',
    factor: 1,
    unidadesBase: base,
    precioUnitario,
    costoUnitario,
    total,
  };
};

const resolverLineaPresentacion = (producto, linea) => {
  if (producto.granel && esUnidadGranel(producto.unidadVenta)) {
    return resolverLineaGranel(producto, linea);
  }

  const cantidad = Number(linea.cantidad);
  if (!Number.isFinite(cantidad) || cantidad < 1) {
    throw new ApiError(400, `Cantidad inválida para "${producto.nombre}"`);
  }
  const factorCaja =
    Number(producto.unidadesPorCaja) >= FACTOR_CAJA_MINIMO ? Number(producto.unidadesPorCaja) : null;
  const esCaja = linea.presentacion === 'CAJA' && !!factorCaja;

  const presentacion = esCaja ? 'CAJA' : 'UNIDAD';
  const factor = esCaja ? factorCaja : 1;
  const unidadesBase = cantidad * factor;

  const precioDefault = esCaja
    ? producto.precioCaja ?? producto.precioVenta * factor
    : producto.precioVenta;
  const precioUnitario =
    linea.precioUnitario !== undefined && linea.precioUnitario !== null && linea.precioUnitario !== ''
      ? Number(linea.precioUnitario)
      : Number(precioDefault);

  const costoUnitario = esCaja ? producto.costoCaja ?? producto.costo * factor : producto.costo;

  return {
    cantidad,
    presentacion,
    factor,
    unidadesBase,
    precioUnitario,
    costoUnitario,
    total: precioUnitario * cantidad,
  };
};

const list = async (user, { pymeId, sedeId, desde, hasta } = {}) => {
  const where = {
    ...(await alcanceConCapacidad(user, 'verVentas', { pymeId, sedeId })),
    ...(desde || hasta
      ? {
          fecha: {
            ...(desde ? { gte: new Date(desde) } : {}),
            ...(hasta ? { lte: new Date(hasta) } : {}),
          },
        }
      : {}),
  };

  const facturas = await prisma.factura.findMany({
    where,
    include: { ventas: { include: { producto: true } } },
    orderBy: { fecha: 'desc' },
  });

  // Una sola consulta de permisos para todas las líneas (los objetos se mutan).
  await ocultarCostosDeVentas(user, facturas.flatMap((f) => f.ventas));
  return facturas;
};

const errorSinStock = ({ producto, presentacion, factor }, disponible) => {
  let detalle = `${disponible} unidades`;
  if (presentacion === 'CAJA') {
    detalle += ` (${Math.floor(disponible / factor)} cajas de ${factor})`;
  } else if (presentacion === 'GRANEL') {
    detalle = formatDesdeBase(disponible, producto.unidadVenta);
  }
  return new ApiError(400, `Stock insuficiente de "${producto.nombre}": quedan ${detalle}`);
};

// Descuenta el stock dentro de la transacción. La condición va en el mismo UPDATE:
// revisar antes y descontar después deja que dos cajas vendan la última unidad.
// Siempre en orden de id: con los mismos productos en distinto orden, dos ventas
// se quedarían esperando una a la otra y la base cancelaría una.
const descontarStock = async (tx, lineas) => {
  const porProducto = new Map();
  for (const l of lineas) {
    const previo = porProducto.get(l.producto.id)?.unidades ?? 0;
    porProducto.set(l.producto.id, { linea: l, unidades: previo + l.unidadesBase });
  }
  for (const [productoId, { linea, unidades }] of [...porProducto].sort(([a], [b]) => a - b)) {
    const { count } = await tx.inventario.updateMany({
      where: { productoId, stockActual: { gte: unidades } },
      data: { stockActual: { decrement: unidades } },
    });
    if (count) continue;
    const inventario = await tx.inventario.findUnique({ where: { productoId } });
    if (inventario) throw errorSinStock(linea, inventario.stockActual);
  }
};

// Toda venta pertenece a una factura, incluso una de un solo producto — el
// carrito de Ventas.jsx, el botón rápido "Vender" de Inventario.jsx (vía
// ventasService.create, que delega acá) y el asistente de IA terminan todos
// en esta misma función. Una sola transacción: si algo falla a mitad de
// camino, no queda ninguna línea suelta sin su factura.
const create = async (user, { pymeId, sedeId, lineas, montoRecibido }) => {
  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new ApiError(400, 'La factura necesita al menos una línea');
  }

  const dondeVende = await accesoCondiciones(user, 'crearVentas');
  const lineasResueltas = [];
  // Unidades base ya comprometidas por producto en ESTA factura: dos líneas
  // del mismo producto (p. ej. 1 caja + 5 sueltas) se validan contra el stock
  // de forma acumulada, no cada una por su lado.
  const baseComprometida = new Map();
  for (const linea of lineas) {
    const producto = await prisma.producto.findUnique({
      where: { id: Number(linea.productoId) },
      include: { pyme: true },
    });
    if (!producto || esInactivo(producto)) throw new ApiError(404, `Producto no encontrado: ${linea.productoId}`);
    if (!cumpleAcceso(producto, dondeVende)) {
      throw new ApiError(403, 'Tu rol no tiene permiso para vender este producto');
    }

    const resuelta = resolverLineaPresentacion(producto, linea);
    const yaComprometido = baseComprometida.get(producto.id) || 0;
    const inventario = await prisma.inventario.findUnique({ where: { productoId: producto.id } });
    if (inventario && yaComprometido + resuelta.unidadesBase > inventario.stockActual) {
      throw errorSinStock({ producto, ...resuelta }, inventario.stockActual - yaComprometido);
    }
    baseComprometida.set(producto.id, yaComprometido + resuelta.unidadesBase);

    lineasResueltas.push({ producto, ...resuelta });
  }

  const pymeIdReal = pymeId ? Number(pymeId) : lineasResueltas[0].producto.pymeId;
  if (lineasResueltas.some((l) => l.producto.pymeId !== pymeIdReal)) {
    throw new ApiError(400, 'Todos los productos de una factura deben pertenecer a la misma PYME');
  }
  // Los productos ya se validaron; la sede que manda el cliente, todavía no.
  const sedeIdReal = sedeId ? Number(sedeId) : lineasResueltas[0].producto.sedeId ?? null;
  if (sedeId) await exigirSedeDestino(user, { pymeId: pymeIdReal, sedeId: sedeIdReal }, 'crearVentas');

  const total = lineasResueltas.reduce((sum, l) => sum + l.total, 0);

  const facturaId = await prisma.$transaction(async (tx) => {
    await descontarStock(tx, lineasResueltas);
    const creada = await tx.factura.create({
      data: {
        pymeId: pymeIdReal,
        sedeId: sedeIdReal,
        total,
        montoRecibido: montoRecibido !== undefined && montoRecibido !== null && montoRecibido !== '' ? Number(montoRecibido) : null,
      },
    });

    for (const l of lineasResueltas) {
      await tx.venta.create({
        data: {
          facturaId: creada.id,
          pymeId: pymeIdReal,
          sedeId: l.producto.sedeId,
          productoId: l.producto.id,
          cantidad: l.cantidad,
          presentacion: l.presentacion,
          factorPresentacion: l.factor,
          precioUnitario: l.precioUnitario,
          costoUnitario: l.costoUnitario,
          total: l.total,
        },
      });
    }

    return creada.id;
  });

  await registrarStock(prisma, lineasResueltas.map((l) => l.producto.id));

  const factura = await prisma.factura.findUnique({
    where: { id: facturaId },
    include: { ventas: { include: { producto: true } } },
  });

  // Espejo hacia el motor de IA + disparo de predicción, por línea. Best
  // effort fuera de la transacción — no debe impedir ni revertir la venta
  // ya registrada si algo de esto falla.
  for (const l of lineasResueltas) {
    try {
      const sede = l.producto.sedeId ? await prisma.sede.findUnique({ where: { id: l.producto.sedeId } }) : null;
      await iaSync.syncVenta({
        producto: l.producto,
        pyme: l.producto.pyme,
        sede,
        // El motor de IA razona en unidad base: 1 caja de 40 = 40 unidades,
        // a precio por unidad (precio de caja / factor).
        cantidad: l.unidadesBase,
        precioUnitario: Math.round((l.precioUnitario / l.factor) * 100) / 100,
        fecha: factura.fecha,
      });
    } catch (err) {
      console.error('[iaSync]', err.message);
    }

    prediccionesService
      .generarParaProductoInterno(user, l.producto.id)
      .catch((err) => console.error('[prediccion]', err.message));
  }

  return ocultarCostosFactura(user, factura);
};

module.exports = { list, create, resolverLineaPresentacion };
