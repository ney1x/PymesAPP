// Panel de Rendimiento: mide, con los datos que registra la propia app, qué
// tan bien predice y qué tan bien se maneja el inventario desde el inicio
// del piloto. El reporte (detalle=1) incluye los datos crudos para que
// cualquiera pueda rehacer los cálculos sin entrar a la base de datos.

const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const { alcanceConCapacidad } = require('./acceso.util');
const { exigirCapacidad } = require('./permisos');
const { factorDeProducto, unidadBaseDe } = require('../lib/unidades.util');
const { fechaLocal, registrarStock } = require('../lib/stockDiario.util');
const { ACTIVO } = require('../lib/productoActivo.util');
const R = require('../lib/rendimiento.util');

const DIAS_POR_DEFECTO = 30;

const esGranel = (p) => !!p?.granel && !!p.unidadVenta;
const unidadDeVenta = (p) => (esGranel(p) ? p.unidadVenta : 'uds');
const unidadGuardada = (p) => (esGranel(p) ? unidadBaseDe(p.unidadVenta) : 'uds');

const get = async (user, { pymeId, desde, hasta, detalle } = {}) => {
  if (!pymeId) throw new ApiError(400, 'Elige una PYME para ver su rendimiento');
  // Un analista de una sola sede mide su sede, no el negocio completo.
  const alcance = await alcanceConCapacidad(user, 'verReportesFinancieros', { pymeId });

  const pyme = await prisma.pyme.findUnique({ where: { id: Number(pymeId) } });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');

  const ahora = hasta ? new Date(hasta) : new Date();
  const inicio = desde
    ? new Date(desde)
    : pyme.pilotoInicio
      ? new Date(pyme.pilotoInicio)
      : new Date(ahora.getTime() - DIAS_POR_DEFECTO * R.DIA_MS);
  const diaDesde = fechaLocal(inicio);
  const diaHasta = fechaLocal(ahora);

  const [productos, ventasRaw, prediccionesRaw, registrosStock, ajustesRaw, gastosRaw] = await Promise.all([
    prisma.producto.findMany({
      where: alcance,
      select: {
        id: true, nombre: true, codigo: true, categoria: true, precioVenta: true, costo: true,
        granel: true, unidadVenta: true, estado: true,
      },
    }),
    prisma.venta.findMany({
      where: { ...alcance, fecha: { gte: inicio, lte: ahora } },
      select: {
        productoId: true, fecha: true, cantidad: true, factorPresentacion: true, presentacion: true,
        precioUnitario: true, costoUnitario: true, total: true,
      },
      orderBy: { fecha: 'asc' },
    }),
    prisma.prediccion.findMany({
      where: { producto: { ...alcance, ...ACTIVO }, createdAt: { gte: inicio, lte: ahora } },
      select: { productoId: true, createdAt: true, demandaPredicha: true, horizonteDias: true, metodo: true },
    }),
    prisma.stock_diario.findMany({
      where: { ...alcance, fecha: { lte: diaHasta } },
      select: { productoId: true, fecha: true, stock: true },
    }),
    prisma.ajuste_inventario.findMany({
      where: { ...alcance, fecha: { gte: inicio, lte: ahora } },
      orderBy: { fecha: 'asc' },
    }),
    prisma.gasto.findMany({
      where: { ...alcance, fecha: { gte: inicio, lte: ahora } },
      select: { fecha: true, categoria: true, descripcion: true, monto: true },
      orderBy: { fecha: 'asc' },
    }),
  ]);

  // Las ventas y la merma de un producto eliminado siguen contando. Su stock y sus
  // predicciones no: desde que se retiró, no venderlo no es quedarse sin existencias
  // ni un error del pronóstico.
  const activos = productos.filter((p) => p.estado === ACTIVO.estado);
  const nombres = Object.fromEntries(productos.map((p) => [p.id, p.nombre]));
  const productoPorId = new Map(productos.map((p) => [p.id, p]));
  const factorDe = (productoId) => factorDeProducto(productoPorId.get(productoId));
  // Los indicadores van en la unidad de venta (libras, litros, piezas): en g/ml,
  // un solo producto a granel pesaría más que todos los demás juntos.
  const ventas = ventasRaw.map((v) => ({
    ...v,
    unidadesBase: v.cantidad * (v.factorPresentacion ?? 1),
    unidades: (v.cantidad * (v.factorPresentacion ?? 1)) / factorDe(v.productoId),
    costo: v.costoUnitario * v.cantidad,
  }));

  const predicciones = prediccionesRaw.map((p) => ({ ...p, demandaPredicha: p.demandaPredicha / factorDe(p.productoId) }));
  const ajustes = ajustesRaw.map((a) => ({
    ...a, cantidad: a.cantidad / factorDe(a.productoId), costoUnitario: a.costoUnitario * factorDe(a.productoId),
  }));
  const conUnidad = (fila) => ({ ...fila, unidad: unidadDeVenta(productoPorId.get(fila.productoId)) });

  const pronostico = R.evaluarPronosticos({ predicciones, ventas, ahora, nombres });
  const stock = R.stockPorDia({
    registros: registrosStock, productoIds: activos.map((p) => p.id), desde: diaDesde, hasta: diaHasta,
  });
  const inventario = R.indicadoresInventario({
    productos: productos.map((p) => ({ id: p.id, nombre: p.nombre, granel: esGranel(p), precioBase: p.precioVenta })),
    stock,
    ventas,
    ajustes,
  });
  inventario.porProducto = inventario.porProducto.map(conUnidad);
  const semanas = R.resumenSemanal({
    ventas, gastos: gastosRaw, ajustes, stock, desde: diaDesde, hasta: diaHasta,
  });

  const ingresos = semanas.reduce((a, s) => a + s.ingresos, 0);
  const costoVentas = semanas.reduce((a, s) => a + s.costoVentas, 0);
  const gastos = semanas.reduce((a, s) => a + s.gastos, 0);
  const merma = inventario.resumen.mermaCosto;
  const diasConVentas = new Set(ventas.map((v) => fechaLocal(v.fecha))).size;

  const avisos = [];
  if (!pyme.pilotoInicio && !desde) {
    avisos.push(`El piloto no se ha iniciado: se muestran los últimos ${DIAS_POR_DEFECTO} días, que pueden incluir datos de ejemplo o de prueba.`);
  }
  if (pronostico.resumen.evaluadas === 0) {
    avisos.push('Todavía no hay predicciones para evaluar: cada predicción se evalúa cuando terminan sus días de horizonte (7 días por defecto).');
  }
  if (inventario.resumen.diasProducto === 0) {
    avisos.push('Todavía no hay historial de stock en el período: se registra desde que se inicia el piloto y con cada venta o ajuste.');
  }
  if (prediccionesRaw.some((p) => String(p.metodo || '').includes('demo'))) {
    avisos.push('Parte de las predicciones usa el modelo de demostración de la versión de escritorio, no el motor de predicción del servidor.');
  }

  const out = {
    pyme: { id: pyme.id, nombre: pyme.nombre },
    periodo: {
      desde: inicio.toISOString(),
      hasta: ahora.toISOString(),
      dias: R.diasEntre(diaDesde, diaHasta).length,
      pilotoInicio: pyme.pilotoInicio ? new Date(pyme.pilotoInicio).toISOString() : null,
    },
    pronostico: {
      resumen: pronostico.resumen,
      porMetodo: pronostico.porMetodo,
      porProducto: pronostico.porProducto.map(conUnidad),
    },
    inventario,
    negocio: {
      resumen: {
        ingresos, costoVentas, utilidadBruta: ingresos - costoVentas, gastos, merma,
        utilidad: ingresos - costoVentas - gastos - merma,
      },
      semanas,
    },
    uso: {
      ventasRegistradas: ventas.length,
      diasConVentas,
      productos: activos.length,
      ajustesRegistrados: ajustesRaw.length,
      prediccionesGeneradas: prediccionesRaw.length,
    },
    avisos,
    generado: new Date().toISOString(),
  };

  if (String(detalle) === '1' || detalle === true) {
    out.datos = {
      ventas: ventas.map((v) => ({
        fecha: new Date(v.fecha).toISOString(),
        dia: fechaLocal(v.fecha),
        productoId: v.productoId,
        producto: nombres[v.productoId] ?? '',
        presentacion: v.presentacion,
        cantidad: v.cantidad,
        unidadesBase: v.unidadesBase,
        unidad: unidadGuardada(productoPorId.get(v.productoId)),
        precioUnitario: v.precioUnitario,
        costoUnitario: v.costoUnitario,
        total: v.total,
      })),
      predicciones: pronostico.filas.map(conUnidad),
      stockDiario: [...stock.entries()].flatMap(([productoId, serie]) => serie
        .filter((d) => d.stock !== null)
        .map((d) => ({
          dia: d.fecha, productoId, producto: nombres[productoId] ?? '', stockCierre: d.stock,
          unidad: unidadGuardada(productoPorId.get(productoId)),
        }))),
      ajustes: ajustesRaw.map((a) => ({
        fecha: new Date(a.fecha).toISOString(),
        productoId: a.productoId,
        producto: nombres[a.productoId] ?? '',
        motivo: a.motivo,
        cantidad: a.cantidad,
        unidad: unidadGuardada(productoPorId.get(a.productoId)),
        costoUnitario: a.costoUnitario,
        nota: a.nota || '',
      })),
      gastos: gastosRaw.map((g) => ({
        fecha: new Date(g.fecha).toISOString(), categoria: g.categoria, descripcion: g.descripcion || '', monto: g.monto,
      })),
    };
  }

  return out;
};

// Marca el inicio del piloto y toma la foto inicial del stock de todos los
// productos: desde aquí cuenta el panel.
const iniciarPiloto = async (user, { pymeId } = {}) => {
  if (!pymeId) throw new ApiError(400, 'pymeId es requerido');
  await exigirCapacidad(user, pymeId, 'gestionarPyme');
  const pyme = await prisma.pyme.update({
    where: { id: Number(pymeId) },
    data: { pilotoInicio: new Date() },
  });
  const productos = await prisma.producto.findMany({ where: { pymeId: pyme.id, ...ACTIVO }, select: { id: true } });
  await registrarStock(prisma, productos.map((p) => p.id));
  return { pilotoInicio: pyme.pilotoInicio, productos: productos.length };
};

module.exports = { get, iniciarPiloto };
