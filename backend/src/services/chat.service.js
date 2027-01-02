const fs = require('fs');
const path = require('path');
const { createLLMProvider } = require('../lib/llm');
const inventarioService = require('./inventario.service');
const prediccionesService = require('./predicciones.service');
const productosService = require('./productos.service');
const reordenService = require('./reorden.service');
const dashboardService = require('./dashboard.service');
const ventasService = require('./ventas.service');
const contabilidadService = require('./contabilidad.service');
const preguntasService = require('./preguntas.service');
const { pymeIdsConCapacidad, capacidadEnTodas, rolesPorPyme } = require('./permisos');
const { accesoCondiciones, cumpleAcceso } = require('./acceso.util');
const { factorBase } = require('../lib/unidades.util');
const { detectarPeriodo, quitarPeriodo } = require('../lib/periodoTexto.util');
const { detectarDuda } = require('../chat/dudas');
const { crearAltaProducto } = require('../chat/crearProducto');
const { esPreguntaDeAyuda, textoAyuda } = require('../chat/ayudaRol');
const {
  entenderConsulta, temaDe, aclarar, limpiarNombre, categoriaEn, raiz, TEXTO_ACCION, TEXTO_SIN_DATO,
} = require('../chat/consultas');
const prisma = require('../lib/prisma');
const pymesService = require('./pymes.service');
const { ACTIVO } = require('../lib/productoActivo.util');
const { obtenerRedactor } = require('../lib/rag/respuesta');

// Cantidad legible: "12 unidades" o, para granel (stock en g/ml), "59,3 lb".
const numeroTexto = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
function cantidadTexto(valor, item) {
  const f = item?.granel ? factorBase(item.unidadVenta) : null;
  if (f) return `${numeroTexto(valor / f)} ${item.unidadVenta}`;
  return `${valor} unidades`;
}
// Rankings de ventas.service: ya vienen en la unidad de venta.
const unidadesRankingTexto = (item) =>
  item.unidadVenta ? `${numeroTexto(item.unidades)} ${item.unidadVenta}` : `${item.unidades} unidades`;

const SYSTEM_PROMPT = fs.readFileSync(
  path.join(__dirname, '..', 'chat', 'prompts', 'systemPrompt.md'),
  'utf-8'
);

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'consultar_stock',
      description: 'Consulta el stock actual de un producto por nombre. Usa cuando el usuario pregunta cuánto stock hay, disponibilidad, stock de un producto. NO necesitas pymeId, se usa el del usuario autenticado.',
      parameters: {
        type: 'object',
        properties: {
          producto: { type: 'string', description: 'Nombre o parte del nombre del producto (ej: "arroz", "leche entera")' },
        },
        required: ['producto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'alertas_stock',
      description: 'ÚNICA FUENTE DE VERDAD para productos con stock bajo (stockActual <= stockMinimo). Usa cuando el usuario pregunta qué falta, qué está bajo, alertas, productos críticos. NO necesitas pymeId. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE. NO decidas tú qué está bajo. Si devuelve lista vacía, NO HAY productos bajos.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'predecir_demanda',
      description: 'Predice la demanda futura de un producto (usa motor LightGBM). Usa cuando el usuario pregunta "cuánto voy a vender", "predicción", "demanda futura", "pronóstico". NO necesitas pymeId. Parámetro dias es opcional (default 7). LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE. NO pidas más información. EJEMPLO DE LLAMADA CORRECTA: predecir_demanda({"producto": "arroz", "dias": 7})',
      parameters: {
        type: 'object',
        properties: {
          producto: { type: 'string', description: 'Nombre del producto' },
          dias: { type: 'integer', description: 'Horizonte de predicción en días (default: 7)', default: 7, minimum: 1, maximum: 90 },
        },
        required: ['producto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sugerir_reorden',
      description: 'Sugiere cantidades de reorden para productos que necesitan reposición. Usa cuando el usuario pregunta "qué comprar", "qué reordenar", "sugerencia de compra", "lista de compras". NO necesitas pymeId. El parámetro diasForecast es opcional (default 30). LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE con parámetros vacíos: {}. NO preguntes por diasForecast. NO pidas confirmación. EJEMPLO DE LLAMADA CORRECTA: sugerir_reorden({})',
      parameters: {
        type: 'object',
        properties: {
          diasForecast: { type: 'integer', description: 'Días de forecast para cálculo (default: 30)', default: 30 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'info_producto',
      description: 'Información detallada de un producto (precio, costo, stock, categoría, proveedor, etc.). Usa cuando el usuario pide info, detalles, ficha del producto. NO necesitas pymeId, se usa el del usuario autenticado.',
      parameters: {
        type: 'object',
        properties: {
          producto: { type: 'string', description: 'Nombre del producto' },
        },
        required: ['producto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_ventas_producto',
      description: 'Consulta ventas historicas de un producto por nombre. Usa cuando el usuario pregunta cuanto se vendio, ventas pasadas, historial de ventas, ultimo mes o ultima semana. NO necesitas pymeId.',
      parameters: {
        type: 'object',
        properties: {
          producto: { type: 'string', description: 'Nombre del producto' },
          dias: { type: 'integer', description: 'Periodo historico en dias (default: 30)', default: 30, minimum: 1, maximum: 365 },
        },
        required: ['producto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resumen_dashboard',
      description: 'Resumen general del negocio: ingresos, GANANCIAS/UTILIDAD/MARGEN totales (ya calculados con datos reales de ventas), productos totales, alertas de stock, top productos, ranking de rentabilidad. Usa para "cómo va todo", "resumen", "dashboard", "panorama general", "cuánto gané", "cuáles son mis ganancias/utilidades", "cuál es mi margen total", "cuánta plata gané". NUNCA le pidas al usuario datos de precios/costos/ventas: esta herramienta ya los tiene todos. NO necesitas pymeId. NO TIENE PARÁMETROS. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE con {}. NO pidas información adicional.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resumen_contabilidad',
      description: 'Contabilidad del mes en curso con datos reales: utilidad neta, ingresos por ventas, costo de la mercadería vendida, gastos operativos totales y desglosados por categoría (arriendo, nómina, servicios, impuestos, etc.), y variación contra el mes pasado. Usa para "cómo va la utilidad este mes", "gané o perdí este mes", "cuánto gasté", "cuánto llevo en arriendo/nómina", "cómo va la plata", "flujo de dinero", "estado de resultados". Distinto de resumen_dashboard: este SÍ resta los gastos operativos y da la utilidad NETA. NO necesitas pymeId. NO TIENE PARÁMETROS. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE con {}.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'producto_mas_vendido',
      description: 'Consulta GLOBAL (no de un producto específico) que responde "cuál es el producto más vendido". Rankea todos los productos por unidades vendidas. Usa cuando el usuario pregunta por el producto más vendido, top de ventas, mejor vendido, ranking de ventas. NO necesitas pymeId ni nombre de producto: esta herramienta encuentra el producto, no lo recibe como parámetro. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE.',
      parameters: {
        type: 'object',
        properties: {
          categoria: { type: 'string', description: 'Filtra el ranking a una categoría de producto (opcional, solo si el usuario la menciona explícitamente)' },
          dias: { type: 'integer', description: 'Limita el ranking a los últimos N días (opcional, por defecto considera todo el histórico)', minimum: 1, maximum: 365 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'producto_menos_vendido',
      description: 'Consulta GLOBAL (no de un producto específico) que responde "cuál es el producto menos vendido". Rankea todos los productos por unidades vendidas y devuelve el que menos vendió. Usa cuando el usuario pregunta por el producto menos vendido, peor vendido, bottom de ventas. NO necesitas pymeId ni nombre de producto: esta herramienta encuentra el producto, no lo recibe como parámetro. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE.',
      parameters: {
        type: 'object',
        properties: {
          categoria: { type: 'string', description: 'Filtra el ranking a una categoría de producto (opcional, solo si el usuario la menciona explícitamente)' },
          dias: { type: 'integer', description: 'Limita el ranking a los últimos N días (opcional, por defecto considera todo el histórico)', minimum: 1, maximum: 365 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'producto_mas_rentable',
      description: 'Consulta GLOBAL (no de un producto específico) que responde "cuál es el producto más rentable". Rankea todos los productos por margen real de ventas (precio - costo), NO por unidades vendidas — un producto puede vender poco y ser el más rentable. Usa cuando el usuario pregunta por el producto más rentable, mejor margen, mayor ganancia/utilidad. NO necesitas pymeId ni nombre de producto: esta herramienta encuentra el producto, no lo recibe como parámetro. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE.',
      parameters: {
        type: 'object',
        properties: {
          categoria: { type: 'string', description: 'Filtra el ranking a una categoría de producto (opcional, solo si el usuario la menciona explícitamente)' },
          dias: { type: 'integer', description: 'Limita el ranking a los últimos N días (opcional, por defecto considera todo el histórico)', minimum: 1, maximum: 365 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'producto_menos_rentable',
      description: 'Consulta GLOBAL (no de un producto específico) que responde "cuál es el producto menos rentable". Rankea todos los productos por margen real de ventas (precio - costo), NO por unidades vendidas, y devuelve el de menor margen — DISTINTO de "producto menos vendido" (ese es por unidades). Usa cuando el usuario pregunta por el producto menos rentable, peor margen, menor ganancia/utilidad. NO necesitas pymeId ni nombre de producto: esta herramienta encuentra el producto, no lo recibe como parámetro. LLAMA A ESTA HERRAMIENTA INMEDIATAMENTE.',
      parameters: {
        type: 'object',
        properties: {
          categoria: { type: 'string', description: 'Filtra el ranking a una categoría de producto (opcional, solo si el usuario la menciona explícitamente)' },
          dias: { type: 'integer', description: 'Limita el ranking a los últimos N días (opcional, por defecto considera todo el histórico)', minimum: 1, maximum: 365 },
        },
        required: [],
      },
    },
  },
];

// "El mes pasado" dentro de una frase: "el mes pasado".
const enFrase = (etiqueta) => etiqueta.charAt(0).toLowerCase() + etiqueta.slice(1);

const MENSAJE_ERROR = 'No pude obtener esa información en este momento. Inténtalo de nuevo.';
const SIN_PERMISO = Object.freeze({
  success: false,
  sinPermiso: true,
  mensaje: 'Tu rol no tiene permiso para ver esa información. Escribe «¿qué puedo hacer?» y te digo qué puedes consultar.',
});

// El asistente aplica la misma matriz de roles que las pantallas. Es true si el
// usuario pertenece a alguna PYME pero en ninguna tiene la capacidad; quien aún
// no tiene PYME no está bloqueado, solo no tiene datos.
async function sinPermiso(user, capacidad) {
  const ids = await pymeIdsConCapacidad(user, capacidad);
  if (ids === null || ids.length > 0) return false;
  return !(await capacidadEnTodas(user, capacidad));
}

async function tool_consultarStock({ user, producto }) {
  const dbStartedAt = Date.now();
  const inventarios = await inventarioService.list(user, {});
  const dbMs = Date.now() - dbStartedAt;

  const matchStartedAt = Date.now();
  const matches = buscarInventariosPorProducto(inventarios, producto);
  const matchMs = Date.now() - matchStartedAt;

  console.log(`[CHAT][TIMING] consultar_stock db=${dbMs}ms matching=${matchMs}ms candidatos=${matches.length}`);

  if (matches.length === 0) {
    return { success: false, mensaje: `No encontré productos que coincidan con "${producto}"` };
  }

  if (matches.length > 1) {
    return {
      success: false,
      ambiguous: true,
      opciones: matches.map((match) => match.producto.nombre),
      mensaje: `Encontré varias coincidencias para "${producto}".`,
    };
  }

  return {
    success: true,
    data: matches.map((m) => ({
      productoId: m.productoId,
      producto: m.producto.nombre,
      granel: !!m.producto.granel,
      unidadVenta: m.producto.unidadVenta ?? null,
      stockActual: m.stockActual,
      stockMinimo: m.stockMinimo,
      stockMaximo: m.stockMaximo,
      ubicacion: m.ubicacion,
      alerta: m.alerta,
      pyme: m.producto.pyme?.nombre,
    })),
  };
}

async function tool_alertasStock({ user }) {
  const inventarios = await inventarioService.list(user, { alertas: 'true' });

  if (inventarios.length === 0) {
    return { success: true, data: [], mensaje: 'No hay productos con stock bajo. ¡Todo bien!' };
  }

  return {
    success: true,
    data: inventarios.map((inv) => ({
      producto: inv.producto.nombre,
      categoria: inv.producto.categoria ?? null,
      granel: !!inv.producto.granel,
      unidadVenta: inv.producto.unidadVenta ?? null,
      stockActual: inv.stockActual,
      stockMinimo: inv.stockMinimo,
      deficit: inv.stockMinimo - inv.stockActual,
      pyme: inv.producto.pyme?.nombre,
    })),
  };
}

async function tool_predecirDemanda({ user, producto, dias = 7 }) {
  if (await sinPermiso(user, 'verPredicciones')) return SIN_PERMISO;

  const condiciones = await accesoCondiciones(user, 'verPredicciones');
  const encontrados = buscarInventariosPorProducto(await inventarioService.list(user, {}), producto);
  const match = encontrados.find((inv) => cumpleAcceso(inv.producto, condiciones));

  if (!match) {
    // Existe, pero en una PYME o sede donde el rol no puede ver predicciones.
    if (encontrados.length > 0) return SIN_PERMISO;
    return { success: false, mensaje: `No encontré el producto "${producto}"` };
  }

  const prediccion = await prediccionesService.predecir(match.productoId, match.producto.pymeId, dias);

  return {
    success: true,
    data: {
      producto: match.producto.nombre,
      granel: !!match.producto.granel,
      unidadVenta: match.producto.unidadVenta ?? null,
      productoId: match.productoId,
      horizonteDias: dias,
      demandaPredicha: prediccion.demandaPredicha,
      nivelConfianza: prediccion.nivelConfianza,
      metodo: prediccion.metodo,
      stockActual: match.stockActual,
      diasCobertura:
        match.stockActual <= 0
          ? 0
          : prediccion.demandaPredicha > 0
            ? Math.floor(match.stockActual / (prediccion.demandaPredicha / dias))
            : null, // sin demanda esperada no hay cobertura que calcular
    },
  };
}

async function tool_sugerirReorden({ user, diasForecast = 30 }) {
  const sugerencias = await reordenService.listar(user, { diasForecast });

  if (sugerencias.length === 0) {
    return { success: true, data: [], mensaje: 'No hay sugerencias de reorden en este momento.' };
  }

  return {
    success: true,
    data: sugerencias.map((s) => ({
      producto: s.producto.nombre,
      granel: !!s.producto.granel,
      unidadVenta: s.producto.unidadVenta ?? null,
      codigo: s.producto.codigo,
      stockActual: s.stockActual,
      stockMinimo: s.stockMinimo,
      puntoReorden: s.puntoReorden,
      stockObjetivo: s.stockObjetivo,
      cantidadSugerida: s.cantidad,
      demandaDiaria: s.demandaDiaria,
      leadTimeDias: s.leadTimeDias,
      proveedor: s.producto.proveedor?.nombre || 'Sin proveedor',
      metodo: s.metodo,
    })),
  };
}

async function tool_decidirCompra({ user, producto, diasForecast = 30 }) {
  const productos = buscarProductosPorNombre(await productosService.list(user, {}), producto);
  const match = productos[0];
  if (!match) {
    return { success: false, mensaje: `No encontré el producto "${producto}"` };
  }

  const resultado = await reordenService.analizarProducto(match, diasForecast);
  return { success: true, data: resultado };
}

async function tool_infoProducto({ user, producto }) {
  const productos = buscarProductosPorNombre(await productosService.list(user, {}), producto);
  if (productos.length === 0) {
    return { success: false, mensaje: `No encontré el producto "${producto}"` };
  }

  return {
    success: true,
    data: productos.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      codigo: p.codigo,
      granel: !!p.granel,
      unidadVenta: p.unidadVenta ?? null,
      descripcion: p.descripcion,
      precioVenta: p.precioVenta,
      costo: p.costo,
      margen: p.precioVenta - p.costo,
      categoria: p.categoria,
      unidadesPorCaja: p.unidadesPorCaja ?? null,
      precioCaja: p.precioCaja ?? null,
      stockActual: p.inventario?.stockActual ?? 0,
      stockMinimo: p.inventario?.stockMinimo ?? 0,
      stockMaximo: p.inventario?.stockMaximo ?? null,
      ubicacion: p.inventario?.ubicacion,
      pyme: p.pyme?.nombre,
    })),
  };
}

async function tool_consultarVentasProducto({ user, producto, dias = 30, periodo = null }) {
  if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO;

  const condiciones = await accesoCondiciones(user, 'verVentas');
  const encontrados = buscarProductosPorNombre(await productosService.list(user, {}), producto);
  const match = encontrados.find((p) => cumpleAcceso(p, condiciones));

  if (!match) {
    // Existe, pero en una PYME o sede donde el rol no puede ver ventas.
    if (encontrados.length > 0) return SIN_PERMISO;
    return { success: false, mensaje: `No encontre el producto "${producto}"` };
  }

  const periodoDias = periodo?.dias ?? dias;
  const ventas = await ventasService.historialProducto(user, match.id, dias, periodo);
  const totalUnidades = ventas.reduce((sum, venta) => sum + venta.cantidad, 0);
  const totalIngresos = ventas.reduce((sum, venta) => sum + venta.total, 0);

  return {
    success: true,
    data: {
      producto: match.nombre,
      productoId: match.id,
      granel: !!match.granel,
      unidadVenta: match.unidadVenta ?? null,
      periodoDias,
      periodoTexto: periodo?.etiqueta ?? null,
      totalUnidades,
      totalIngresos,
      numeroVentas: ventas.length,
      promedioDiario: Number((totalUnidades / periodoDias).toFixed(1)),
    },
  };
}

async function tool_productoMasVendido({ user, categoria, dias, periodo = null, cuantos = 0 }) {
  if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO;

  const ranking = await ventasService.masVendido(user, { categoria, dias, periodo });

  if (ranking.length === 0) {
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    return { success: false, mensaje: periodo ? `No hay ventas registradas${alcance} ${enFrase(periodo.etiqueta)}.` : `No hay ventas registradas${alcance} todavia.` };
  }

  return {
    success: true,
    data: {
      top: ranking[0],
      ranking: ranking.slice(0, Math.max(5, cuantos)),
      categoria: categoria || null,
      dias: dias || null,
      periodoTexto: periodo?.etiqueta ?? null,
      cuantos,
    },
  };
}

async function tool_productoMenosVendido({ user, categoria, dias, periodo = null, cuantos = 0 }) {
  if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO;

  const ranking = await ventasService.menosVendido(user, { categoria, dias, periodo });

  if (ranking.length === 0) {
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    return { success: false, mensaje: periodo ? `No hay ventas registradas${alcance} ${enFrase(periodo.etiqueta)}.` : `No hay ventas registradas${alcance} todavia.` };
  }

  return {
    success: true,
    data: {
      bottom: ranking[0],
      ranking: ranking.slice(0, Math.max(5, cuantos)),
      categoria: categoria || null,
      dias: dias || null,
      periodoTexto: periodo?.etiqueta ?? null,
      cuantos,
    },
  };
}

async function tool_productoMasRentable({ user, categoria, dias, periodo = null, cuantos = 0 }) {
  if (await sinPermiso(user, 'verReportesFinancieros')) return SIN_PERMISO;

  const ranking = await ventasService.masRentable(user, { categoria, dias, periodo });

  if (ranking.length === 0) {
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    return { success: false, mensaje: periodo ? `No hay ventas registradas${alcance} ${enFrase(periodo.etiqueta)}.` : `No hay ventas registradas${alcance} todavia.` };
  }

  return {
    success: true,
    data: {
      top: ranking[0],
      ranking: ranking.slice(0, Math.max(5, cuantos)),
      categoria: categoria || null,
      dias: dias || null,
      periodoTexto: periodo?.etiqueta ?? null,
      cuantos,
    },
  };
}

async function tool_productoMenosRentable({ user, categoria, dias, periodo = null, cuantos = 0 }) {
  if (await sinPermiso(user, 'verReportesFinancieros')) return SIN_PERMISO;

  const ranking = await ventasService.menosRentable(user, { categoria, dias, periodo });

  if (ranking.length === 0) {
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    return { success: false, mensaje: periodo ? `No hay ventas registradas${alcance} ${enFrase(periodo.etiqueta)}.` : `No hay ventas registradas${alcance} todavia.` };
  }

  return {
    success: true,
    data: {
      bottom: ranking[0],
      ranking: ranking.slice(0, Math.max(5, cuantos)),
      categoria: categoria || null,
      dias: dias || null,
      periodoTexto: periodo?.etiqueta ?? null,
      cuantos,
    },
  };
}

async function tool_resumenDashboard({ user }) {
  if (await sinPermiso(user, 'verDashboard')) return SIN_PERMISO;

  const dashboard = await dashboardService.get(user, {});

  return {
    success: true,
    data: {
      resumen: dashboard.resumen,
      ventasUltimos7Dias: dashboard.ventasPorDia,
      topProductos: dashboard.topProductos.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        granel: p.granel,
        unidadVenta: p.unidadVenta,
        ingresos: p.ingresos,
        unidades: p.unidades,
      })),
      alertasStock: dashboard.productosBajoStock,
      rankingRentabilidad: dashboard.rankingRentabilidad.slice(0, 10),
    },
  };
}

async function tool_resumenContabilidad({ user, periodo = null }) {
  if (await sinPermiso(user, 'verReportesFinancieros')) return SIN_PERMISO;

  const delMes = !periodo || periodo.etiqueta === 'Este mes';
  const c = await contabilidadService.get(user, delMes
    ? { rango: 'este-mes' }
    : { desde: periodo.desde.toISOString(), hasta: periodo.hasta.toISOString() });

  return {
    success: true,
    data: {
      periodo: delMes ? c.periodo?.etiqueta || 'Este mes' : periodo.etiqueta,
      comparadoCon: delMes ? 'el mes pasado' : 'el periodo anterior',
      capitalInventario: c.inventario?.capitalInmovilizado ?? null,
      ingresos: c.resumen.ingresos,
      costoVentas: c.resumen.costoVentas,
      utilidadBruta: c.resumen.utilidadBruta,
      gastos: c.resumen.gastos,
      utilidadNeta: c.resumen.utilidadNeta,
      margenNetoPct: c.resumen.margenNetoPct,
      gastosPorCategoria: c.gastosPorCategoria,
      variacionUtilidadNetaPct: c.comparativa?.utilidadNeta?.variacionPct ?? null,
      variacionIngresosPct: c.comparativa?.ingresos?.variacionPct ?? null,
    },
  };
}

const TOOL_MAP = {
  consultar_stock: tool_consultarStock,
  alertas_stock: tool_alertasStock,
  predecir_demanda: tool_predecirDemanda,
  sugerir_reorden: tool_sugerirReorden,
  info_producto: tool_infoProducto,
  consultar_ventas_producto: tool_consultarVentasProducto,
  resumen_dashboard: tool_resumenDashboard,
  resumen_contabilidad: tool_resumenContabilidad,
  producto_mas_vendido: tool_productoMasVendido,
  producto_menos_vendido: tool_productoMenosVendido,
  producto_mas_rentable: tool_productoMasRentable,
  producto_menos_rentable: tool_productoMenosRentable,
};

function normalizarTexto(texto) {
  const reparado = /[ÃÂ]/.test(texto)
    ? Buffer.from(texto, 'latin1').toString('utf8')
    : texto;
  return reparado
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿¡]/g, '')
    .toLowerCase()
    .replace(/[\u00c2\u00bf\u00a1]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function distanciaLevenshtein(a, b) {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = a[i - 1] === b[j - 1]
        ? diagonal
        : Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + 1);
      diagonal = above;
    }
  }
  return previous[b.length];
}

function similitudTexto(a, b) {
  if (!a || !b) return 0;
  return 1 - distanciaLevenshtein(a, b) / Math.max(a.length, b.length);
}

/**
 * Direccion de un ranking (MAX/MIN) via las dos palabras comparativas
 * genericas del espanol ("mas"/"menos" — mismo tipo de señal lexica que ya
 * usa detectarContinuacion() para "y/tambien/de" o esDecisionCompra() para
 * "deberia/debo/conviene"). NO es una regex por frase: una sola vez, dos
 * palabras, reutilizada tanto para clasificar mensajes nuevos como para
 * "voltear" un intent de ranking heredado en una continuacion (ver
 * interpretarMensaje). "mejor/peor/top/bottom" tambien cuentan como senal de
 * direccion cuando aparecen junto al tema de ventas (esConsultaRankingVentas).
 */
function direccionRanking(normalized) {
  if (/\b(menos|peor|peores|bottom|ventas bajas|vend\w+ poco|poco vendid[oa]s?)\b/.test(normalized)) return 'MIN';
  if (/\b(mas|mejor|top)\b/.test(normalized)) return 'MAX';
  return null;
}

/**
 * Detecta si el mensaje es una consulta de RANKING GLOBAL de ventas
 * ("producto mas/menos vendido", "que producto vende menos", "el mejor
 * vendido", etc.) en vez de una consulta sobre un producto puntual del
 * catalogo. Generaliza el mismo par de señales (tema de ventas + direccion
 * comparativa) que antes solo cubria "mas vendido"; ahora cubre ambas
 * direcciones sin listar frases especificas.
 */
function esConsultaRankingVentas(normalized) {
  const tieneTemaVentas = /\b(vendido|vendidos|vendida|vendidas|vendi|vendio|vendieron|vende|vender|venden|ventas?)\b/.test(normalized);
  return (tieneTemaVentas && direccionRanking(normalized) !== null) || /^(?:dame |ver )?(?:el |los )?top (?:\d+ )?(?:de )?(?:mis )?productos\b/.test(normalized);
}

/**
 * Eje de RENTABILIDAD (margen), distinto del eje de unidades vendidas
 * (esConsultaRankingVentas). Mismo patron: tema + direccion comparativa,
 * reutilizando direccionRanking() — no una regex nueva por frase. Cubre
 * ambas direcciones (MAX="mas rentable" / MIN="menos rentable"), igual que
 * esConsultaRankingVentas cubre ambas para el eje de unidades.
 */
function esConsultaRankingRentabilidad(normalized) {
  const tieneTemaRentabilidad = /\b(rentable|rentables|rentabilidad|margen|margenes|ganancia|ganancias|utilidad|utilidades)\b/.test(normalized);
  return tieneTemaRentabilidad && direccionRanking(normalized) !== null;
}

/** "¿Qué producto da pérdidas?": los de menor margen. */
function esConsultaPerdidasPorProducto(normalized) {
  return /\b(productos?|articulos?)\b.*\b(perdidas?|pierdo|perdiendo)\b/.test(normalized);
}

/**
 * "¿Qué productos están bajos?": pide los que no llegan al mínimo
 * (alertas_stock), no cuánto comprar (sugerir_reorden, que mira la demanda y
 * también propone productos con stock de sobra).
 *
 * Vale si la frase solo habla de eso: una palabra de más ("precios", "azúcar",
 * el nombre de un producto) significa que pregunta otra cosa.
 */
const STOCK_BAJO = /\b(?:baj(?:[oa]s?|it[oa]s?)|debajo|(?:al|en el) minimo|critic[oa]s?|agotad[oa]s?|agotando|acabando|faltan?|pocos|(?:poco|sin) stock|en (?:cero|rojo)|alertas? de stock)\b/;
const PALABRAS_STOCK_BAJO = new Set(('q que cual cuales cuantos hay tengo tenemos tiene tienen queda quedan esta estan tan son es llegaron '
  + 'lo los la las le me se nos mi mis algo algun alguno algunos de del en el al con por una un y muy ya ahora hoy favor tienda negocio lista '
  + 'dame dime muestrame hazme ver producto productos articulo articulos stock inventario existencias '
  + 'mercancia cosa cosas poco pocos sin cero rojo minimo alerta alertas').split(' '));

function esConsultaStockBajo(normalized) {
  if (!STOCK_BAJO.test(normalized)) return false;
  if (/\b(reponer|reposicion|reordenar|comprar|pedir)\b/.test(normalized)) return false;
  if (normalized.split(/[^a-z0-9ñ]+/).every((p) => !p || STOCK_BAJO.test(p) || PALABRAS_STOCK_BAJO.has(p))) return true;
  // "qué productos de aseo están bajos"
  return /\b(productos|articulos)\b.*\bestan (?:muy )?(?:bajos|criticos|agotados)$/.test(normalized.replace(/[^a-z0-9ñ]+$/, ''));
}

// "Agotado" es cero, no "bajo": se responde eso y, si no hay, los que van quedando.
function formatearStockBajo(resultado, mensaje) {
  const normalized = normalizarTexto(mensaje);
  const categoria = categoriaEn(normalized, [...new Set((resultado.data || []).map((item) => item.categoria).filter(Boolean))]);
  const result = categoria ? { ...resultado, data: resultado.data.filter((item) => item.categoria === categoria) } : resultado;
  const todos = formatearResultadoTool('alertas_stock', result);
  if (!/\b(?:agotad[oa]s?|sin stock|en cero)\b/.test(normalized)) return todos;
  const agotados = result.data.filter((item) => item.stockActual <= 0);
  if (agotados.length > 0) return formatearResultadoTool('alertas_stock', { ...result, data: agotados });
  return result.data.length > 0 ? `No hay productos agotados. Estos están por debajo del mínimo:\n${todos}` : 'No hay productos agotados.';
}

function detectarIntencion(mensaje) {
  const normalized = normalizarTexto(mensaje).trim();

  if (/^(hola+|buenas|buenos dias|buenas tardes|buenas noches)([!, .].*)?$/.test(normalized)) return 'greeting';
  if (/^(gracias|muchas gracias|te agradezco)([!, .].*)?$/.test(normalized)) return 'conversational';
  if (esPreguntaDeAyuda(normalized)) return 'help';
  if (detectarResumenContabilidad(mensaje)) return 'contabilidad_summary';
  if (detectarResumenDashboard(mensaje)) return 'dashboard_summary';
  if (/\bque (?:producto )?(?:me )?conviene vender\b/.test(normalized)) return 'top_profit_product';
  if (esConsultaRankingVentas(normalized)) return direccionRanking(normalized) === 'MIN' ? 'bottom_product' : 'top_product';
  if (esConsultaRankingRentabilidad(normalized)) return direccionRanking(normalized) === 'MIN' ? 'bottom_profit_product' : 'top_profit_product';
  if (esConsultaPerdidasPorProducto(normalized)) return 'bottom_profit_product';
  if (esConsultaStockBajo(normalized)) return 'low_stock';
  if (/\b(productos?|articulos?)\b.*\b(reposicion|reponer|reordenar)\b|\b(alertas?|reponer|reordenar|reposicion)\b|\bque\s+(?:deberia|debo|conviene)\s+(?:comprar|pedir)\b|\bque\s+productos?\s+(?:necesito|debo|deberia|conviene)\s+(?:comprar|pedir)\b|\b(?:lista|sugerencia)\s+de\s+(?:compras?|pedido)\b/.test(normalized)) return 'reorder_alerts';
  if (esDecisionCompra(mensaje)) return 'purchase_decision';
  if (detectarConsultaVentasHistoricas(mensaje) || /\b(como estan|resumen de)\b.*\bventas?\b/.test(normalized) || /\b(cuanto|cuanta|cuantos|cuantas)\b.*\b(vendi|vendio|ventas?)\b/.test(normalized)) return 'sales_summary';
  if (detectarConsultaPrediccion(mensaje)) return 'prediction_query';
  if (/\b(cuanto|cuanta|cuantos|cuantas)\b.*\b(stock|tengo|hay|queda|quedan)\b|\b(stock|inventario|existencias?)\b|\b(tengo|hay|queda|quedan)\b/.test(normalized)) return 'stock_query';
  return 'unknown';
}

function parseMessage(mensaje) {
  const detected = detectarIntencion(mensaje);
  const intentMap = {
    stock_query: 'consultar_stock',
    sales_summary: 'consultar_ventas',
    prediction_query: 'predecir_demanda',
    purchase_decision: 'decidir_compra',
    reorder_alerts: 'consultar_reorden',
    low_stock: 'consultar_alertas',
    dashboard_summary: 'resumen_inventario',
    conversational: 'thanks',
  };
  const intent = intentMap[detected] || detected;
  let productQuery = null;
  if (intent === 'consultar_stock') productQuery = extraerProductoStock(mensaje) || extraerProductoPorRuido(mensaje);
  if (intent === 'decidir_compra') productQuery = extraerProductoDecision(mensaje);
  return { intent, productQuery, confidence: detected === 'unknown' ? 0 : 0.95, usesContext: false };
}

function validateParsedIntent(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const validIntents = new Set(['greeting', 'thanks', 'help', 'consultar_stock', 'consultar_ventas', 'predecir_demanda', 'decidir_compra', 'consultar_reorden', 'consultar_alertas', 'resumen_inventario', 'product_lookup', 'unknown']);
  if (!validIntents.has(parsed.intent)) return null;
  if (parsed.productQuery != null) {
    const product = normalizarTexto(parsed.productQuery);
    const invalid = !product || product.length > 80 || /\b(reordering product|consultar stock|stock query|purchase decision|product lookup|respuesta|response)\b/.test(product);
    if (invalid || /\b(tengo|cuanto|cuanta|cuantos|cuantas|hay|quiero|saber|deberia|debo|comprar|reponer|stock)\b/.test(product) && product.split(/\s+/).length > 2) {
      parsed.productQuery = null;
    }
  }
  return parsed;
}

function extraerProductoDecision(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[?.!,;:]+$/g, '').trim();
  const match = normalized.match(/\b(?:de|para)\s+(.+)$/)
    || normalized.match(/\b(?:comprar|reponer)\s+(?:mas\s+)?(.+)$/);
  const producto = match?.[1]?.replace(/^mas\s+/, '').trim();
  return producto && !/^(mas|menos|algo|productos?)$/.test(producto) ? producto : null;
}

function extraerProductoAclaracion(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[?.!,;:]+$/g, '').trim();
  const producto = normalized
    .replace(/^(?:de|del|para|el|la|los|las)\s+/, '')
    .trim();
  return producto && !/^(mas|menos|ese|esa|eso|esta|este|ahora|cuanto|stock|venta|producto|comprar)$/.test(producto)
    ? producto
    : null;
}

function detectarDiasPeriodo(mensaje) {
  const normalized = normalizarTexto(mensaje);
  if (/\b(manana|ayer)\b/.test(normalized)) return 1;
  if (/\b(proxima semana|siguiente semana|esta semana|ultima semana|semana)\b/.test(normalized)) return 7;
  if (/\b(proximo mes|siguiente mes|este mes|ultimo mes|mes)\b/.test(normalized)) return 30;
  return null;
}

function detectarResumenDashboard(mensaje) {
  const normalized = normalizarTexto(mensaje);
  return /\b(resumen|dashboard|panorama general)\b/.test(normalized) || /\bcomo va todo\b/.test(normalized)
    || /^[¿\s]*como (?:vamos|(?:va|van|esta|anda) (?:el |la |mi )?(?:negocio|tienda))[?!.\s]*$/.test(normalized);
}

// Contabilidad = utilidad NETA (resta gastos operativos), gastos por
// categoria, "gane/perdi este mes". Se chequea ANTES que detectarResumenDashboard:
// "cuanto gane" a secas sigue siendo dashboard (margen bruto historico), pero
// "cuanto gane este mes" / "utilidad neta" / "cuanto gaste" / "contabilidad"
// van al panel de contabilidad.
function detectarResumenContabilidad(mensaje) {
  const n = normalizarTexto(mensaje);
  return /\b(contabilidad|estado de resultados|utilidad neta|ganancia neta|perdida neta)\b/.test(n)
    || /\b(cuanto|cuanta|cuantos)\s+(gaste|gasto|he gastado|llevo gastado|gastamos)\b/.test(n)
    || /\bgastos?\b.*\b(mes|operativos?|categoria|arriendo|nomina|servicios)\b/.test(n)
    || /\b(arriendo|nomina)\b.*\b(mes|gaste|llevo|pago)\b/.test(n)
    || /\b(gane|perdi|gano|perdio|ganamos|perdimos)\b.*\b(este mes|el mes|mes pasado|mensual)\b/.test(n)
    || /\bcomo va\b.*\b(la plata|el dinero|la caja|la utilidad|el negocio este mes|la contabilidad)\b/.test(n);
}

function detectarDecisionCompra(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[?.!,;:]+$/g, '').trim();
  if (!esDecisionCompra(mensaje)) return null;

  const productoMatch = normalized.match(/\b(?:de|para)\s+(.+)$/)
    || normalized.match(/\b(?:comprar|reponer)\s+(?:mas\s+)?(.+)$/);
  const producto = productoMatch?.[1]?.replace(/^mas\s+/, '').trim();
  return producto ? { producto, diasForecast: 30 } : null;
}

function esDecisionCompra(mensaje) {
  const normalized = normalizarTexto(mensaje);
  return /\b(deberia|debo|conviene|necesito)\b/.test(normalized)
    && /\b(comprar|reponer|mas|stock)\b/.test(normalized);
}

function formatearDecisionCompra(result, params) {
  if (!result?.success) return result?.mensaje || `No pude analizar ${params.producto}.`;

  const data = result.data;
  const decision = data.comprar ? 'Sí, conviene comprar más' : 'No, no es necesario comprar más ahora';
  const cant = (v) => cantidadTexto(v, data.producto);
  const cantidad = data.comprar ? ` Cantidad sugerida: ${cant(data.cantidad)}.` : '';
  return `${decision} de ${data.producto.nombre}. Stock actual: ${cant(data.stockActual)}. Punto de reorden: ${cant(Math.round(data.puntoReorden))}. Demanda estimada para ${data.diasForecast} días: ${cant(data.demandaPredicha)}.${cantidad}`;
}

function formatearResumenContabilidad(result) {
  if (!result?.success) return result?.mensaje || 'No pude obtener la contabilidad en este momento.';

  const d = result.data;
  const signo = (v) => (v > 0 ? `+${v}` : `${v}`);
  const lines = [
    `${d.periodo}: utilidad neta $${d.utilidadNeta} (margen neto ${d.margenNetoPct}%).`,
    `Ingresos $${d.ingresos} − costo de ventas $${d.costoVentas} − gastos $${d.gastos}.`,
  ];
  if (d.variacionUtilidadNetaPct !== null && d.variacionUtilidadNetaPct !== undefined) {
    lines.push(`Contra ${d.comparadoCon || 'el mes pasado'}, la utilidad neta va ${signo(d.variacionUtilidadNetaPct)}%.`);
  }
  if (Array.isArray(d.gastosPorCategoria) && d.gastosPorCategoria.length > 0) {
    const top = d.gastosPorCategoria.slice(0, 4).map((g) => `${g.categoria.toLowerCase()} $${g.total}`).join(', ');
    lines.push(`Gastos por categoría: ${top}.`);
  }
  return lines.join('\n');
}

// "3/10" por pieza; a granel "1 lb/2 lb" (el stock está en g/ml).
const stockResumen = (item) => (item.granel
  ? `${cantidadTexto(item.stockActual, item)}/${cantidadTexto(item.stockMinimo, item)}`
  : `${item.stockActual}/${item.stockMinimo}`);

function formatearResumenDashboard(result) {
  if (!result?.success) return result?.mensaje || 'No pude obtener el resumen en este momento.';

  const { resumen, alertasStock = [], topProductos = [], rankingRentabilidad = [] } = result.data;
  // El dashboard quita los montos si al rol le falta verReportesFinancieros.
  const montos = resumen.ingresos === undefined
    ? ''
    : `ingresos $${resumen.ingresos}, margen bruto $${resumen.margenBruto} y `;
  const lines = [
    `Resumen: ${montos}${resumen.unidadesVendidas} unidades vendidas.`,
    `Productos registrados: ${resumen.numeroProductos}. Alertas de stock: ${resumen.alertasStock}.`,
  ];

  if (alertasStock.length > 0) {
    lines.push(`Reponer ahora: ${alertasStock.slice(0, 3).map((item) => `${item.producto ?? item.nombre} (${stockResumen(item)})`).join(', ')}.`);
  }

  if (topProductos.length > 0) {
    lines.push(`Más vendido: ${topProductos[0].nombre || 'Producto'} con ${cantidadTexto(topProductos[0].unidades, topProductos[0])}.`);
  }

  if (rankingRentabilidad.length > 0) {
    lines.push(`Mejor oportunidad: ${rankingRentabilidad[0].nombre}.`);
  }

  return lines.join('\n');
}

function pareceNombreProducto(mensaje) {
  const normalized = normalizarTexto(mensaje).trim();
  if (!normalized || normalized.length > 80) return false;
  if (/[?¿]/.test(mensaje)) return false;
  return !/\b(cuanto|cuanta|cuantos|cuantas|stock|tengo|hay|queda|quedan|vender|vendio|ventas|dashboard|resumen|reordenar|comprar)\b/.test(normalized);
}

/**
 * Muletillas/acuses de recibo conversacionales. Clase lexica cerrada, igual
 * en naturaleza a STOPWORDS_PRODUCTO (palabras funcionales que nunca son
 * nombre de producto) — no una lista de frases por caso. Sin esto, "ok" pasa
 * el filtro de esConsultaProductoSimple() (son solo caracteres alfanumericos,
 * no esta en la lista negra de palabras de dominio) y termina buscandose
 * como si fuera un producto del catalogo.
 */
const PALABRAS_CONVERSACIONALES = new Set([
  'ok', 'okay', 'okey', 'vale', 'listo', 'dale', 'bueno', 'buena', 'bien', 'perfecto',
  'genial', 'si', 'no', 'ya', 'entendido', 'claro', 'exacto',
  'gracias', 'muchas', 'te', 'agradezco',
]);

/**
 * Gate UNICO de mensajes conversacionales minimos ("ok", "vale", "gracias",
 * "entendido"...). Reutiliza el mismo set de arriba (ya usado para que estas
 * palabras nunca se traten como nombre de producto) — no es una cascada de
 * regex nueva, es el mismo set aplicado como clasificador de intent, no solo
 * como filtro de producto. Un mensaje corto (<=3 tokens) donde CADA token es
 * una de estas palabras se resuelve aqui: sin DB, sin Ollama, sin pasar por
 * interpretarMensaje/deteccion de intent en absoluto.
 */
function esConversacionalMinimo(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[!?.,;:]+/g, ' ').trim();
  if (!normalized) return false;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return false;
  return tokens.every((token) => PALABRAS_CONVERSACIONALES.has(token));
}

// Subconjunto seguro para despojar como PREFIJO de un mensaje mas largo.
// Excluye 'si'/'no': esas cargan significado real (afirmacion/negacion)
// cuando van seguidas de mas texto ("no encuentro el producto"), a
// diferencia de un acuse de recibo puro como "ok"/"vale"/"bien". Todo lo
// demas es intercambiable como muletilla iniciar, siga lo que siga despues.
const PALABRAS_MULETILLA_PREFIJO = new Set(
  [...PALABRAS_CONVERSACIONALES].filter((p) => p !== 'si' && p !== 'no')
);

/**
 * Despoja una muletilla inicial ("ok y el menos?" -> "y el menos?") antes de
 * clasificar. Sin esto, un mensaje real como "ok y el menos?" nunca activa
 * detectarContinuacion() (exige que el mensaje EMPIECE con "y"/"de"/...) ni
 * el flip TOP_PRODUCT<->BOTTOM_PRODUCT, cae a UNKNOWN, y termina en el
 * fallback de Ollama — que puede alucinar "ok" como si fuera un producto.
 * Reutiliza el mismo set de muletillas, un solo punto de normalizacion —
 * no es una regex nueva por frase, es el mismo gate aplicado como prefijo.
 */
function despojarMuletillaInicial(mensaje) {
  const match = mensaje.trim().match(/^(\S+)\s+(.+)$/);
  if (!match) return mensaje;
  const primerToken = normalizarTexto(match[1]).replace(/[!?.,;:]+$/g, '');
  return PALABRAS_MULETILLA_PREFIJO.has(primerToken) ? match[2] : mensaje;
}

/**
 * "hola, ¿cuánta leche hay?" -> "¿cuánta leche hay?": sin esto se respondía solo
 * el saludo. "hola, ¿cómo estás?" o "buenos días amigo" siguen siendo saludos.
 */
function despojarSaludo(mensaje) {
  const resto = mensaje.match(/^[\s¡!]*(?:hola+|buenas(?:\s+(?:tardes|noches))?|buenos\s+d[ií]as)[\s,.;:!]+(.+)$/i)?.[1];
  if (!resto) return mensaje;
  const normalized = normalizarTexto(resto).replace(/^[¿¡\s]+/, '');
  const esPregunta = !['unknown', 'greeting', 'conversational'].includes(detectarIntencion(aclarar(resto)))
    || (normalized.split(/\s+/).length > 2 && !/^(?:como (?:estas?|vas?|te va|andas)|que (?:tal|mas))\b/.test(normalized));
  return esPregunta ? resto : mensaje;
}

/**
 * Resuelve una respuesta si/no cuando hay un CONFIRM_CONTINUE pendiente
 * (se guarda en el mismo pendingIntents que ya existia para AMBIGUOUS_INTENT
 * y purchase_decision — no es un sistema paralelo). Se dispara SOLO cuando
 * el turno anterior pregunto explicitamente "¿Necesitas algo más?"; si no
 * hay pendiente, "si"/"no" caen al gate generico de esConversacionalMinimo
 * como cualquier otro acuse de recibo.
 */
function resolverConfirmacionContinuar(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[!?.,;:]+/g, '').trim();
  if (normalized === 'si') return '¡Genial! ¿Qué necesitas?';
  if (normalized === 'no') return '¡Perfecto! Que tengas un buen día.';
  return null;
}

function esConsultaProductoSimple(mensaje) {
  const normalized = normalizarTexto(mensaje).replace(/[?.!,;:]+$/g, '').trim();
  if (!normalized || normalized.length > 80) return false;
  if (PALABRAS_CONVERSACIONALES.has(normalized)) return false;
  if (/\b(hola|gracias|ayuda|que|como|cuando|cuanto|cuanta|cuantos|cuantas|deberia|debo|conviene|comprar|reponer|vender|ventas|stock|inventario|resumen|dashboard)\b/.test(normalized)) return false;
  return /^[a-z0-9][a-z0-9 .-]*$/.test(normalized);
}

const STOPWORDS_PRODUCTO = new Set([
  'tengo', 'hay', 'cuanto', 'cuanta', 'cuantos', 'cuantas', 'stock', 'inventario',
  'existencias', 'disponible', 'disponibles', 'quiero', 'saber', 'dime', 'me',
  'queda', 'quedan', 'queda', 'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una',
  'mi', 'mis', 'y', 'que', 'cual', 'cuales', 'mas', 'menos', 'ahora', 'por',
  'favor', 'unidades', 'unidad', 'me', 'queda', 'quedan', 'he', 'ha', 'han',
  'vendido', 'vendi', 'vendio', 'vendieron', 'ventas', 'venta', 'deberia',
  'debo', 'conviene', 'necesito', 'comprar', 'reponer', 'reordenar', 'productos',
  'producto', 'necesitan', 'necesito', 'como', 'estan', 'mis', 'nuevo', 'nueva',
  'repetir', 'otra', 'otro', 'vez', 'ver', 'dame', 'muestrame', 'hice', 'hicimos',
  'hubo', 'tuve', 'tuvo', 'fueron', 'se', 'va', 'van', 'llevo',
  'fue', 'ascienden', 'suma', 'sumaron', 'total', 'en', 'a', 'al',
]);

const INVALID_PRODUCT_QUERIES = new Set([
  'reordering product',
  'reorder product',
  'sales product',
  'stock product',
  'greeting',
  'stock',
  'sales',
  'reorder',
  'summary',
  'prediction',
  'product_info',
  'help',
  'unknown',
  'consultar stock',
  'consultar ventas',
  'decidir compra',
  'consultar reorden',
  'resumen inventario',
  'sugerir reorden',
  'consultar_ventas_producto',
  'consultar_stock',
  'sugerir_reorden',
]);

const TOOL_BY_INTENT = {
  STOCK: 'consultar_stock',
  SALES: 'consultar_ventas_producto',
  REORDER: 'sugerir_reorden',
  LOW_STOCK: 'alertas_stock',
  PREDICTION: 'predecir_demanda',
  SUMMARY: 'resumen_dashboard',
  CONTABILIDAD: 'resumen_contabilidad',
  PRODUCT_INFO: 'info_producto',
  TOP_PRODUCT: 'producto_mas_vendido',
  BOTTOM_PRODUCT: 'producto_menos_vendido',
  TOP_PROFIT_PRODUCT: 'producto_mas_rentable',
  BOTTOM_PROFIT_PRODUCT: 'producto_menos_rentable',
};

// Intents de ranking GLOBAL por UNIDADES vendidas (nunca product-scoped,
// nunca hacen matching de producto). "el menos"/"el mas" en una continuacion
// voltea entre estos dos.
const RANKING_INTENTS = new Set(['TOP_PRODUCT', 'BOTTOM_PRODUCT']);

// TOP_PROFIT_PRODUCT/BOTTOM_PROFIT_PRODUCT son el eje GLOBAL de
// rentabilidad/margen, distinto del eje de unidades (RANKING_INTENTS) — a
// proposito es un Set separado: si un intent de rentabilidad estuviera
// mezclado con RANKING_INTENTS, una continuacion tipo "¿y el menos?" tras
// preguntar por rentabilidad voltearia incorrectamente hacia el eje de
// unidades vendidas en vez de quedarse en rentabilidad. Mismo principio de
// scope GLOBAL, mecanismo de continuacion separado (ver interpretarMensaje).
const PROFIT_INTENTS = new Set(['TOP_PROFIT_PRODUCT', 'BOTTOM_PROFIT_PRODUCT']);

// Inverso de TOOL_BY_INTENT: cuando el resolver unico de Ollama ejecuta una
// tool, necesitamos saber que "intent" recordar en productContext para que
// las continuaciones (STOCK_CONTEXT_RESOLVER, flip de ranking, ambiguedad)
// sigan funcionando igual que cuando el regex resuelve directo. No duplica
// la tabla, la deriva.
const INTENT_BY_TOOL = Object.fromEntries(
  Object.entries(TOOL_BY_INTENT).map(([intent, tool]) => [tool, intent])
);

// Tools cuyo resultado no representa UN producto puntual (listas o
// agregados) — no hay nada que recordar en productContext.
const TOOLS_SIN_PRODUCTO_UNICO = new Set(['resumen_dashboard', 'resumen_contabilidad', 'alertas_stock', 'sugerir_reorden']);

/**
 * Extrae el "producto" a recordar en productContext a partir del resultado
 * de CUALQUIER tool — mismo criterio que ya usaba cada rama regex por
 * separado (result.data[0], result.data.top, result.data.bottom, etc.),
 * generalizado una sola vez para el resolver unico de Ollama.
 */
function productoDesdeResultado(toolName, result) {
  if (!result?.success || TOOLS_SIN_PRODUCTO_UNICO.has(toolName)) return null;
  if (toolName === 'producto_menos_vendido' || toolName === 'producto_menos_rentable') return result.data.bottom;
  if (toolName === 'producto_mas_vendido' || toolName === 'producto_mas_rentable') return result.data.top;
  if (Array.isArray(result.data)) return result.data[0] || null;
  return result.data || null;
}

function limpiarProducto(producto) {
  // "hoy", "este mes" o "en total" acompañan la pregunta, no son el producto.
  const sinPeriodo = quitarPeriodo(normalizarTexto(producto || '').replace(/[?.!,;:]+$/g, ''))
    .replace(/\b(?:en total|totales)\b/g, ' ')
    .trim()
    .replace(/^(?:de|del|para|el|la|los|las|y)\s+/, '')
    .trim();
  const normalized = limpiarNombre(sinPeriodo);
  if (!normalized || normalized.length > 80) return null;
  if (INVALID_PRODUCT_QUERIES.has(normalized)) return null;
  if (PALABRAS_CONVERSACIONALES.has(normalized)) return null;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((token) => STOPWORDS_PRODUCTO.has(token))) return null;
  if (/^(mas|menos|algo|es[aeo]s?|est[ae]s?|(?:es[ae]|este) (?:producto|articulo)|productos?|articulos?|reorden|reordenamiento|comprar|stock|ventas?)$/.test(normalized)) return null;
  return normalized;
}

function detectarIntencionActual(mensaje) {
  const detected = detectarIntencion(mensaje);
  const normalized = normalizarTexto(mensaje);
  if (detected === 'sales_summary' && /\bcomo estan\b.*\bventas?\b/.test(normalized)) {
    return { intent: 'SUMMARY', confidence: 0.9, detected };
  }
  const map = {
    greeting: 'GREETING',
    conversational: 'HELP',
    help: 'HELP',
    stock_query: 'STOCK',
    sales_summary: 'SALES',
    purchase_decision: 'REORDER',
    reorder_alerts: 'REORDER',
    low_stock: 'LOW_STOCK',
    dashboard_summary: 'SUMMARY',
    contabilidad_summary: 'CONTABILIDAD',
    prediction_query: 'PREDICTION',
    top_product: 'TOP_PRODUCT',
    bottom_product: 'BOTTOM_PRODUCT',
    top_profit_product: 'TOP_PROFIT_PRODUCT',
    bottom_profit_product: 'BOTTOM_PROFIT_PRODUCT',
  };
  return {
    intent: map[detected] || 'UNKNOWN',
    confidence: detected === 'unknown' ? 0 : 0.95,
    detected,
  };
}

function extraerProductoVentas(mensaje) {
  const normalized = normalizarTexto(mensaje)
    .replace(/[?.!,;:]+$/g, '')
    .trim();
  const match = normalized.match(/\b(?:ventas?|vendido|vendida|vendidos|vendidas|vendi|vendio|vendieron)\s+(?:(?:tuvo|hubo)\s+)?(?:de\s+)?(.+)$/);
  if (!match?.[1]) return null;
  const producto = match[1]
    .replace(/\s+(?:en|durante|del|de)?\s*(?:el|la)?\s*(?:ultimo|ultima|pasado|pasada|mes|semana|ayer).*$/i, '')
    .trim();
  return limpiarProducto(producto);
}

// "¿Por qué bajaron mis ventas?": pide una causa, no un dato.
const esPreguntaCausal = (mensaje) => /^(?:y\s+)?por\s?que\b/.test(normalizarTexto(mensaje));

// Período de una consulta de ventas totales ("cuanto vendi hoy / en total").
function periodoVentas(mensaje) {
  const normalized = normalizarTexto(mensaje);
  return detectarPeriodo(normalized)
    || (/\ben total\b/.test(normalized) ? detectarPeriodo('ultimos 30 dias') : null);
}

function extraerProductoExplicito(mensaje, intent) {
  if (intent === 'SALES' && esPreguntaCausal(mensaje)) {
    // El resto de la frase es la pregunta: solo "de X" nombra un producto.
    return limpiarProducto(normalizarTexto(mensaje).match(/\b(?:de|del)\s+(.+)$/)?.[1]);
  }
  if (intent === 'STOCK') return limpiarProducto(extraerProductoStock(mensaje) || extraerProductoPorRuido(mensaje));
  if (intent === 'SALES') {
    const sinPeriodo = quitarPeriodo(normalizarTexto(mensaje));
    return limpiarProducto(
      extraerProductoVentas(sinPeriodo) || extraerProductoPorRuido(sinPeriodo)
    );
  }
  if (intent === 'REORDER') return limpiarProducto(extraerProductoDecision(mensaje));
  if (intent === 'PREDICTION') return limpiarProducto(detectarConsultaPrediccion(mensaje)?.producto);
  if (intent === 'PRODUCT_INFO') return limpiarProducto(extraerProductoPorRuido(mensaje));

  const directProductMatch = normalizarTexto(mensaje).match(/^(?:y\s+)?(?:el|la|los|las)\s+(.+)$/);
  if (directProductMatch?.[1]) return limpiarProducto(directProductMatch[1]);

  if (intent === 'UNKNOWN' && esConsultaProductoSimple(mensaje)) {
    return limpiarProducto(extraerProductoPorRuido(mensaje) || mensaje);
  }

  return null;
}

function detectarContinuacion(mensaje) {
  const normalized = normalizarTexto(mensaje).trim();
  return /^(?:y|tambien|tambien dime|ademas|de nuevo|otra vez)\b/.test(normalized)
    || /^(?:de|del|para)\s+\S/.test(normalized);
}

function interpretarMensaje(mensajeOriginal, context = {}) {
  const startedAt = Date.now();
  // "ok y el menos?" -> "y el menos?": despoja una muletilla inicial ANTES
  // de clasificar. Sin esto, "ok " como prefijo rompe detectarContinuacion()
  // (exige que el mensaje empiece con "y"/"de"/...) y el mensaje cae a
  // UNKNOWN en vez de heredar/voltear el intent de ranking.
  const mensaje = aclarar(despojarMuletillaInicial(aclarar(despojarSaludo(mensajeOriginal))));
  const intentStartedAt = Date.now();
  const current = detectarIntencionActual(mensaje);
  const intentMs = Date.now() - intentStartedAt;
  const continuation = detectarContinuacion(mensaje);
  const productStartedAt = Date.now();
  const explicitProduct = extraerProductoExplicito(mensaje, current.intent)
    || (current.intent === 'UNKNOWN' ? limpiarProducto(extraerProductoPorRuido(mensaje)) : null);
  const productExtractionMs = Date.now() - productStartedAt;
  let lastIntent = {
    stock_query: 'STOCK',
    sales_summary: 'SALES',
    purchase_decision: 'REORDER',
    reorder_alerts: 'REORDER',
    prediction_query: 'PREDICTION',
    dashboard_summary: 'SUMMARY',
  }[context.intent] || context.intent || null;
  // "¿Y el menos?" tras TOP_PRODUCT (o "¿Y el mas?" tras BOTTOM_PRODUCT): se
  // hereda el TEMA (ranking de ventas O de rentabilidad) pero la DIRECCION
  // puede cambiar en este mismo mensaje. Reutiliza direccionRanking() — la
  // misma señal lexica generica de arriba, sin regex nueva por frase. El eje
  // (ventas vs rentabilidad) se preserva siempre: solo se voltea la
  // direccion dentro del mismo eje heredado, nunca salta de uno a otro.
  if (RANKING_INTENTS.has(lastIntent) || PROFIT_INTENTS.has(lastIntent)) {
    const direccionMensaje = direccionRanking(normalizarTexto(mensaje));
    if (direccionMensaje) {
      const esEjeRentabilidad = PROFIT_INTENTS.has(lastIntent);
      lastIntent = direccionMensaje === 'MIN'
        ? (esEjeRentabilidad ? 'BOTTOM_PROFIT_PRODUCT' : 'BOTTOM_PRODUCT')
        : (esEjeRentabilidad ? 'TOP_PROFIT_PRODUCT' : 'TOP_PRODUCT');
    }
  }
  const lastProduct = context.nombre || context.productName || null;
  const inheritsIntent = Boolean(current.intent === 'UNKNOWN' && continuation && lastIntent);
  const intent = inheritsIntent ? lastIntent : current.intent;
  const canUseContextProduct = ['STOCK', 'SALES', 'PREDICTION', 'PRODUCT_INFO'].includes(intent)
    || (intent === 'REORDER' && (current.detected === 'purchase_decision' || inheritsIntent));
  const causal = intent === 'SALES' && esPreguntaCausal(mensaje);
  // "cuanto vendi hoy" pregunta por todo el negocio; "y cuanto vendi hoy?"
  // sigue hablando del producto del turno anterior.
  const ventasDelNegocio = intent === 'SALES' && (causal || (!continuation && Boolean(periodoVentas(mensaje))));
  const contextualProduct = !explicitProduct && canUseContextProduct && !ventasDelNegocio
    ? lastProduct
    : null;
  const productName = explicitProduct || contextualProduct || null;
  const productSource = explicitProduct ? 'explicit' : (contextualProduct ? 'context' : null);
  const needsProduct = ['STOCK', 'SALES', 'PREDICTION', 'PRODUCT_INFO'].includes(intent)
    || (intent === 'REORDER' && current.detected === 'purchase_decision');

  return {
    intent,
    productId: null,
    productName,
    productSource,
    intentSource: inheritsIntent ? 'context' : 'explicit',
    continuation,
    causal,
    productExtraction: explicitProduct || null,
    scope: intent === 'REORDER' ? (productName ? 'PRODUCT' : 'GLOBAL')
      : (RANKING_INTENTS.has(intent) || PROFIT_INTENTS.has(intent) ? 'GLOBAL' : null),
    confidence: inheritsIntent ? 0.8 : current.confidence,
    intentConfidence: inheritsIntent ? 0.8 : current.confidence,
    productConfidence: productName ? (productSource === 'explicit' ? 0.9 : 0.75) : 0,
    needsClarification: needsProduct && !productName,
    contextUsed: productSource === 'context' || inheritsIntent,
    tool: intent === 'REORDER' && (current.detected === 'purchase_decision' || Boolean(productName))
      ? 'decidir_compra'
      : TOOL_BY_INTENT[intent] || null,
    detected: current.detected,
    timings: {
      intentMs,
      productExtractionMs,
      contextResolutionMs: Date.now() - productStartedAt - productExtractionMs,
      totalMs: Date.now() - startedAt,
    },
  };
}

/**
 * Detecta ambiguedad de intencion heredada. NO es un clasificador nuevo:
 * reutiliza campos que interpretarMensaje() ya calcula con el regex
 * existente (intentSource, productSource, intent, productName).
 *
 * Caso que resuelve (bug reportado): "cuanto tengo de gaseosa?" -> "y
 * debería comprar más?" -> "y de arroz?". El tercer mensaje no trae NINGUNA
 * intencion propia (intentSource='context', se heredo REORDER del turno
 * anterior) pero SI nombra un producto nuevo explicito (productSource=
 * 'explicit', "arroz"). Regla 1 del pedido: producto explicito + intencion
 * insuficiente en el mensaje => no asumir automaticamente la intencion
 * anterior. Se marca como ambigua entre STOCK y REORDER (las dos lecturas
 * razonables de nombrar un producto suelto sin verbo) y no se ejecuta tool.
 *
 * Si el mensaje SI trae su propia intencion explicita (current.intent no fue
 * 'unknown', intentSource='explicit'), nunca es ambiguo: ver regla 6.
 * Si no hay producto nuevo (solo continuacion pura, ej. "y cuanto queda?"),
 * tampoco es ambiguo: ver regla 7, eso sigue resolviendolo
 * _resolverContinuacionStock sin pasar por aqui.
 */
const INTENTS_AMBIGUOS_POR_HERENCIA = new Set(['STOCK', 'REORDER']);

function detectarAmbiguedadIntencion(interpretation, previousContext) {
  if (
    interpretation.intentSource === 'context'
    && interpretation.productSource === 'explicit'
    && interpretation.productName
    && INTENTS_AMBIGUOS_POR_HERENCIA.has(interpretation.intent)
    && previousContext?.nombre
  ) {
    return { producto: interpretation.productName, intentHeredado: interpretation.intent };
  }
  return null;
}

function extraerProductoPorRuido(mensaje) {
  const normalized = normalizarTexto(mensaje)
    .replace(/[?!,;:]+/g, ' ')
    .trim();
  const tokens = normalized.split(/\s+/).filter((token) => token && !STOPWORDS_PRODUCTO.has(token));
  return tokens.join(' ').trim() || null;
}

function extraerProductoStock(mensaje) {
  const normalized = normalizarTexto(mensaje)
    .replace(/[?.!,;:]+$/g, '')
    .trim();

  const match = normalized.match(
    /(?:stock|inventario|existencias?|disponible|disponibles|tengo|hay|queda|quedan)\s+(?:de\s+|del\s+|la\s+|el\s+)?(.+)$/
  );
  if (match?.[1]) {
    return match[1]
      .replace(/^(?:tengo|hay|queda|quedan)\s+(?:de\s+)?/, '')
      .replace(/^(?:unidades?\s+)?de\s+/, '')
      .trim();
  }

  const deMatch = normalized.match(/\bde\s+(.+)$/);
  if (deMatch?.[1]) return deMatch[1].trim();

  const tengoMatch = normalized.match(/\b(?:cuanto|cuanta|cuantos|cuantas)\s+(.+?)\s+(?:tengo|me queda|me quedan)\b/);
  if (tengoMatch?.[1]) return tengoMatch[1].replace(/^(?:el|la|los|las)\s+/, '').trim();

  return null;
}

function detectarConsultaStock(mensaje, history = []) {
  const normalized = normalizarTexto(mensaje);
  const isStock =
    /\b(cuanto|cuanta|cuantos|cuantas|stock|inventario|existencias?|disponible|disponibles|tengo|hay|queda|quedan)\b/.test(normalized) &&
    !/\b(vender|vendio|vendieron|vendido|ventas?|pronostico|prediccion|demanda|reordenar|comprar)\b/.test(normalized);

  if (isStock) {
    const producto = extraerProductoStock(mensaje) || extraerProductoPorRuido(mensaje);
    if (producto) return { producto };
  }

  const directProductMatch = normalized.match(/^(?:y\s+)?(?:el|la|los|las)\s+(.+)$/);
  if (directProductMatch?.[1] && !/\b(stock|inventario|venta|comprar|reponer)\b/.test(directProductMatch[1])) {
    return { producto: directProductMatch[1].replace(/[?.!,;:]+$/g, '').trim() };
  }

  const lastAssistant = [...history].reverse().find((message) => message.role === 'assistant')?.content || '';
  const pendingStock = /nombre del producto|stock|inventario|existencias/i.test(lastAssistant);
  if (pendingStock && pareceNombreProducto(mensaje)) {
    return { producto: mensaje.trim() };
  }

  const looksLikeSkuName = pareceNombreProducto(mensaje) && /\b(\d+|kg|g|gr|l|lt|ml|und|unidad|unidades)\b/.test(normalized);
  if (looksLikeSkuName) {
    return { producto: mensaje.trim() };
  }

  return null;
}

function buscarInventariosPorProducto(inventarios, producto) {
  return ordenarCoincidencias(inventarios, producto, (inv) => inv.producto.nombre);
}

function buscarProductosPorNombre(productos, producto) {
  return ordenarCoincidencias(productos, producto, (p) => p.nombre);
}

function ordenarCoincidencias(items, query, getName) {
  const normalizedQuery = normalizarTexto(query).trim();
  if (!normalizedQuery) return [];
  const palabras = normalizedQuery.split(/[^a-z0-9ñ]+/).filter(Boolean).map(raiz);
  const pegada = raiz(normalizedQuery.replace(/[^a-z0-9ñ]+/g, ''));

  return items
    .map((item) => {
      const name = normalizarTexto(getName(item));
      const tokens = name.split(/[^a-z0-9]+/).filter(Boolean);
      let score = 0;

      if (name === normalizedQuery) score = 4;
      else if (tokens.includes(normalizedQuery)) score = 3;
      else if (normalizedQuery.length >= 4 && name.includes(normalizedQuery)) score = 2;
      // "coca cola", "cocacola" -> "Gaseosa Coca-Cola 1.5 L"; "huevos aa" -> "Huevo AA".
      else if (palabras.length > 1 && palabras.every((p) => tokens.some((t) => raiz(t) === p))) score = 2;
      else if (pegada.length >= 6 && tokens.join('').includes(pegada)) score = 2;
      else if (normalizedQuery.length >= 4) {
        const tokenSimilarity = Math.max(...tokens.map((token) => similitudTexto(normalizedQuery, token)), 0);
        if (tokenSimilarity >= 0.78) score = 1;
      }

      return { item, score, name };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .map((entry) => entry.item);
}

function confianzaProducto(query, nombre) {
  const normalizedQuery = normalizarTexto(query);
  const normalizedName = normalizarTexto(nombre);
  if (normalizedQuery === normalizedName) return 1;
  if (normalizedName.includes(normalizedQuery)) return 0.92;
  const tokens = normalizedName.split(/[^a-z0-9]+/).filter(Boolean);
  return Math.max(...tokens.map((token) => similitudTexto(normalizedQuery, token)), 0);
}

function extraerProductoVentasHistoricas(mensaje) {
  const withoutPrefix = normalizarTexto(mensaje)
    .replace(/^.*?(?:se\s+)?(?:vendio|vendieron|vendido|vendida|vendidos|vendidas|ventas?)\s+(?:de\s+)?/, '')
    .replace(/[?.!,;:]+$/g, '')
    .trim();

  const producto = withoutPrefix
    .replace(/\s+(?:en\s+|durante\s+|del\s+|de\s+)?(?:el\s+|la\s+)?(?:ultimo|ultima|pasado|pasada|mes|semana|ayer).*$/i, '')
    .trim();

  return producto || null;
}

function detectarConsultaVentasHistoricas(mensaje) {
  const normalized = normalizarTexto(mensaje);
  const isFuture = /\b(voy|vamos|va|proxima|proximo|siguiente|pronostico|prediccion|demanda)\b/.test(normalized);
  const isHistorical =
    /\b(cuanto|cuanta|cuantos|cuantas|total|historial|historico|ventas?|vendio|vendieron|vendido|vendida|vendidos|vendidas)\b/.test(normalized) &&
    /\b(vendio|vendieron|vendido|vendida|vendidos|vendidas|ventas?)\b/.test(normalized);

  if (!isHistorical || isFuture) return null;

  const producto = extraerProductoVentasHistoricas(mensaje);
  if (!producto) return null;

  return { producto, dias: detectarDiasPeriodo(mensaje) || 30 };
}

function detectarConsultaPrediccion(mensaje) {
  const normalized = normalizarTexto(mensaje);
  const isPrediction =
    /\b(cuanto|cuanta|cuantos|cuantas|predecir|prediccion|pronostico|demanda)\b/.test(normalized) &&
    /\b(vender|venta|ventas|demanda|pronostico)\b/.test(normalized);

  if (!isPrediction) return null;

  const dias = detectarDiasPeriodo(mensaje) || 7;

  const productoMatch = mensaje.match(
    /(?:vender|ventas?|demanda|pron[oó]stico|predicci[oó]n)\s+(?:de\s+)?(.+?)(?:\s+(?:la|el|en|durante|para|por)\s+(?:pr[oó]xim[oa]|siguiente|esta|este|semana|mes|ma[nñ]ana)|\?|$)/i
  );

  const producto = productoMatch?.[1]?.trim().replace(/[?.!,;:]+$/g, '');
  if (!producto) return null;

  return { producto, dias };
}

// "Los 5 más vendidos": la lista pedida en vez del primero y los que le siguen.
function listaRanking(toolName, { ranking, categoria, dias, periodoTexto, cuantos }) {
  const titulo = {
    producto_mas_vendido: 'Más vendidos', producto_menos_vendido: 'Menos vendidos',
    producto_mas_rentable: 'Más rentables', producto_menos_rentable: 'Menos rentables',
  }[toolName];
  const periodo = periodoTexto ? ` ${enFrase(periodoTexto)}` : (dias ? ` en los últimos ${dias} días` : '');
  const lineas = ranking.slice(0, cuantos)
    .map((item, i) => `${i + 1}. ${item.nombre}: ${item.margen === undefined ? unidadesRankingTexto(item) : `margen de $${item.margen}`}`);
  return `${titulo}${categoria ? ` en ${categoria}` : ''}${periodo}:\n${lineas.join('\n')}`;
}

function formatearVentasPeriodo(total, periodo) {
  if (total.numeroVentas === 0) return `${periodo.etiqueta} no hay ventas registradas.`;
  return `${periodo.etiqueta} vendiste $${total.ingresos} en ${total.numeroVentas} ${total.numeroVentas === 1 ? 'venta' : 'ventas'}.`;
}

function formatearResultadoTool(toolName, result, params = {}) {
  if (!result?.success) {
    if (result?.sinPermiso || result?.faltaDato) return result.mensaje;
    if (result?.error) return MENSAJE_ERROR;
    if (result?.ambiguous) {
      return `${result.mensaje} Opciones: ${result.opciones.join(', ')}. Indica cuál necesitas.`;
    }
    const producto = params.producto || 'ese producto';
    if (toolName === 'consultar_stock') {
      return `No encuentro "${producto}" en tus productos registrados. Revisa si esta guardado con otro nombre o agregalo al catalogo.`;
    }

    if (toolName === 'consultar_ventas_producto') {
      return `No encuentro "${producto}" en tus productos registrados, asi que no puedo consultar sus ventas. Revisa si esta guardado con otro nombre o agregalo al catalogo.`;
    }

    if (toolName === 'predecir_demanda') {
      return `No encuentro "${producto}" en tus productos registrados, asi que todavia no puedo predecir sus ventas. Primero agregalo al catalogo/inventario y registra ventas; si ya existe con otro nombre, dime el nombre exacto.`;
    }

    return result?.mensaje || MENSAJE_ERROR;
  }

  if (toolName === 'predecir_demanda') {
    const data = result.data;
    if (!(data.demandaPredicha > 0)) {
      return `Para ${data.producto} no se esperan ventas en los proximos ${data.horizonteDias} dias. Stock actual: ${cantidadTexto(data.stockActual, data)}. Confianza: ${data.nivelConfianza}.`;
    }
    return `Para ${data.producto}, la prediccion para los proximos ${data.horizonteDias} dias es de ${cantidadTexto(data.demandaPredicha, data)}. Stock actual: ${cantidadTexto(data.stockActual, data)}. Cobertura estimada: ${data.diasCobertura} dias. Confianza: ${data.nivelConfianza}.`;
  }

  if (toolName === 'consultar_stock') {
    const items = result.data || [];
    if (items.length === 1) {
      const item = items[0];
      const estado = item.alerta ? ' Esta por debajo del minimo.' : '';
      return `Tienes ${cantidadTexto(item.stockActual, item)} de ${item.producto}. Stock minimo: ${cantidadTexto(item.stockMinimo, item)}.${estado}`;
    }

    return items
      .map((item) => {
        const estado = item.alerta ? ' bajo minimo' : ' ok';
        return `${item.producto}: ${cantidadTexto(item.stockActual, item)} (minimo ${cantidadTexto(item.stockMinimo, item)}, ${estado})`;
      })
      .join('\n');
  }

  if (toolName === 'consultar_ventas_producto') {
    const data = result.data;
    const periodo = data.periodoTexto || `En los ultimos ${data.periodoDias} dias`;
    if (data.totalUnidades === 0) {
      return `No hay ventas registradas de ${data.producto} ${periodo.charAt(0).toLowerCase()}${periodo.slice(1)}.`;
    }

    // En un solo día el promedio diario repetiría el total.
    const promedio = data.periodoDias > 1 ? ` Promedio diario: ${cantidadTexto(data.promedioDiario, data)}.` : '';
    return `${periodo} se vendieron ${cantidadTexto(data.totalUnidades, data)} de ${data.producto}, por un total de $${data.totalIngresos}.${promedio}`;
  }

  if (toolName === 'producto_mas_vendido') {
    const { top, ranking, categoria, dias, periodoTexto, cuantos } = result.data;
    if (cuantos > 1) return listaRanking(toolName, result.data);
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    const periodo = periodoTexto ? ` ${enFrase(periodoTexto)}` : (dias ? ` en los ultimos ${dias} dias` : '');
    const resto = ranking.slice(1, 3)
      .map((item) => `${item.nombre} (${unidadesRankingTexto(item)})`)
      .join(', ');
    const siguientes = resto ? ` Le siguen: ${resto}.` : '';
    return `El producto mas vendido${alcance}${periodo} es ${top.nombre}, con ${unidadesRankingTexto(top)} vendidas ($${top.ingresos} en ingresos).${siguientes}`;
  }

  if (toolName === 'producto_menos_vendido') {
    const { bottom, ranking, categoria, dias, periodoTexto, cuantos } = result.data;
    if (cuantos > 1) return listaRanking(toolName, result.data);
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    const periodo = periodoTexto ? ` ${enFrase(periodoTexto)}` : (dias ? ` en los ultimos ${dias} dias` : '');
    const resto = ranking.slice(1, 3)
      .map((item) => `${item.nombre} (${unidadesRankingTexto(item)})`)
      .join(', ');
    const siguientes = resto ? ` Le siguen: ${resto}.` : '';
    return `El producto menos vendido${alcance}${periodo} es ${bottom.nombre}, con ${unidadesRankingTexto(bottom)} vendidas ($${bottom.ingresos} en ingresos).${siguientes}`;
  }

  if (toolName === 'producto_mas_rentable') {
    const { top, ranking, categoria, dias, periodoTexto, cuantos } = result.data;
    if (cuantos > 1) return listaRanking(toolName, result.data);
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    const periodo = periodoTexto ? ` ${enFrase(periodoTexto)}` : (dias ? ` en los ultimos ${dias} dias` : '');
    const resto = ranking.slice(1, 3)
      .map((item) => `${item.nombre} ($${item.margen})`)
      .join(', ');
    const siguientes = resto ? ` Le siguen: ${resto}.` : '';
    return `El producto mas rentable${alcance}${periodo} es ${top.nombre}, con un margen de $${top.margen} (${top.margenPorcentual}% sobre ${unidadesRankingTexto(top)} vendidas).${siguientes}`;
  }

  if (toolName === 'producto_menos_rentable') {
    const { bottom, ranking, categoria, dias, periodoTexto, cuantos } = result.data;
    if (cuantos > 1) return listaRanking(toolName, result.data);
    const alcance = categoria ? ` en la categoria "${categoria}"` : '';
    const periodo = periodoTexto ? ` ${enFrase(periodoTexto)}` : (dias ? ` en los ultimos ${dias} dias` : '');
    const resto = ranking.slice(1, 3)
      .map((item) => `${item.nombre} ($${item.margen})`)
      .join(', ');
    const siguientes = resto ? ` Le siguen: ${resto}.` : '';
    return `El producto menos rentable${alcance}${periodo} es ${bottom.nombre}, con un margen de $${bottom.margen} (${bottom.margenPorcentual}% sobre ${unidadesRankingTexto(bottom)} vendidas).${siguientes}`;
  }

  if (toolName === 'sugerir_reorden') {
    const items = result.data || [];
    if (items.length === 0) return result.mensaje || 'No hay productos que necesiten reposición en este momento.';
    return items
      .slice(0, 10)
      .map((item) => `${item.producto}: stock ${cantidadTexto(item.stockActual, item)}, ${item.stockMinimo != null ? `mínimo ${cantidadTexto(item.stockMinimo, item)}, ` : ''}cantidad sugerida ${cantidadTexto(item.cantidadSugerida, item)}.`)
      .join('\n');
  }

  // Las tres ramas siguientes cierran el hueco que obligaba a una SEGUNDA
  // llamada a Ollama solo para "fresear" el resultado en texto: ahora
  // cualquier tool que Ollama elija tiene una respuesta determinista real.
  if (toolName === 'resumen_dashboard') {
    return formatearResumenDashboard(result);
  }

  if (toolName === 'resumen_contabilidad') {
    return formatearResumenContabilidad(result);
  }

  if (toolName === 'alertas_stock') {
    const items = result.data || [];
    if (items.length === 0) return result.mensaje || 'No hay productos con stock bajo. ¡Todo bien!';
    return items
      .slice(0, 10)
      .map((item) => `${item.producto}: ${cantidadTexto(item.stockActual, item)} (mínimo ${cantidadTexto(item.stockMinimo, item)}, faltan ${cantidadTexto(item.deficit, item)}).`)
      .join('\n');
  }

  if (toolName === 'info_producto') {
    const items = result.data || [];
    if (items.length === 0) return result.mensaje || 'No pude obtener la información de ese producto.';
    return items
      .slice(0, 5)
      .map((p) => `${p.nombre} (${p.codigo}): precio $${p.precioVenta}${p.granel && p.unidadVenta ? ` por ${p.unidadVenta}` : ''}${p.unidadesPorCaja && p.precioCaja ? ` (caja de ${p.unidadesPorCaja}: $${p.precioCaja})` : ''}${p.costo === undefined ? '' : `, costo $${p.costo}, margen $${p.margen}`}. Stock: ${p.granel ? cantidadTexto(p.stockActual, p) : p.stockActual} (mínimo ${p.granel ? cantidadTexto(p.stockMinimo, p) : p.stockMinimo}).${p.categoria ? ` Categoría: ${p.categoria}.` : ''}`)
      .join('\n');
  }

  return null;
}

// Tope de los textos que escribe el modelo o que se le pasan como dato.
const MAX_TEXTO = 100;
const MAX_ENTERO = 365;

// Devuelve el valor ya limpio, o undefined si no cumple lo que declara la
// herramienta: descartado, la herramienta usa su valor por defecto.
function validarArgumento(valor, esquema) {
  if (esquema.type === 'string') {
    const texto = typeof valor === 'string' ? valor.trim() : '';
    return texto && texto.length <= MAX_TEXTO ? texto : undefined;
  }
  if (esquema.type === 'integer') {
    // Los modelos pequeños suelen mandar el número como texto: "7".
    const numero = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : valor;
    const minimo = esquema.minimum ?? 1;
    const maximo = esquema.maximum ?? MAX_ENTERO;
    return Number.isInteger(numero) && numero >= minimo && numero <= maximo ? numero : undefined;
  }
  return undefined;
}

// El nombre de un producto lo escribe cualquier empleado: se le quita todo lo
// que permita salir del delimitador o aparentar un mensaje aparte.
const nombreComoDato = (nombre) => String(nombre)
  .replace(/["“”«»]/g, "'")
  .replace(/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, MAX_TEXTO);

const INTENCIONES_SIN_DATOS = new Set(['unknown', 'greeting', 'help', 'conversational']);
const esConsultaDeDatos = (mensaje) => {
  if (!INTENCIONES_SIN_DATOS.has(detectarIntencion(mensaje))) return true;
  const consulta = entenderConsulta(normalizarTexto(mensaje));
  return Boolean(consulta) && !['accion', 'sin_dato'].includes(consulta.tipo);
};
const MENSAJE_SIN_LECCION = 'Todavía no sé responder eso. Puedo explicarte cómo usar la app y consultar tu stock, ventas, predicciones, alertas y qué reordenar.';

const altaProducto = crearAltaProducto({
  negocios: async (user) => {
    const ids = await pymeIdsConCapacidad(user, 'gestionarProductos'); // null = todas
    return prisma.pyme.findMany({
      where: ids ? { id: { in: ids } } : {}, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' },
    });
  },
  sedes: (user, pymeId) => pymesService.sedesDestino(user, pymeId, 'gestionarProductos'),
  // También cuenta el código de caja: el escáner debe resolver a un solo producto.
  codigoEnUso: async (pymeId, codigo) => {
    const usado = await prisma.producto.findFirst({ where: { pymeId, ...ACTIVO, OR: [{ codigo }, { codigoCaja: codigo }] } });
    return usado?.nombre ?? null;
  },
  crear: (user, datos) => productosService.create(user, datos),
});

// Palabras frecuentes que también aparecen en nombres de productos ("Jabón Rey barra").
const NO_NOMBRAN = new Set(['barra', 'barras', 'caja', 'cajas', 'lata', 'latas', 'granel', 'libra', 'libras', 'kilo', 'kilos', 'litro', 'litros', 'unidad']);
const NO_ES_ESO = 'No es lo que busco';
const NO_ENTENDIDO = 'No logré identificar qué necesitas. Prueba con algo como «¿cuánta leche hay?» o «¿cuánto vendí hoy?», o escribe «¿qué puedo hacer?» para ver todo lo que respondo.';

class ChatService {
  constructor() {
    this.llm = null;
    this.conversationHistory = new Map();
    this.productContext = new Map();
    this.pendingIntents = new Map();
    // Último intercambio por usuario, solo si fue una duda: { duda, respuesta }.
    this.ultimaDuda = new Map();
    // Temas ofrecidos en la última respuesta, por usuario: { duda, temas: [{ titulo, texto }] }.
    this.temasOfrecidos = new Map();
    // undefined = según la configuración; las pruebas inyectan el suyo.
    this.lecciones = undefined;
    this.registrarPregunta = preguntasService.registrar;
    // Cola de promesas por usuario: serializa requests concurrentes del
    // MISMO usuario para que no se pisen conversationHistory/productContext/
    // pendingIntents (bug reproducido: una pregunta de ganancias devolviendo
    // una respuesta de reorden de otro request en vuelo). No bloquea entre
    // usuarios distintos.
    this.userQueues = new Map();
  }

  _getLLM() {
    if (!this.llm) {
      this.llm = createLLMProvider();
    }
    return this.llm;
  }

  // null si están desactivadas o mal configuradas: el chat funciona sin ellas.
  _lecciones() {
    if (this.lecciones !== undefined) return this.lecciones;
    try {
      return obtenerRedactor();
    } catch (err) {
      console.error('[rag] Lecciones no disponibles:', err.message);
      return null;
    }
  }

  // Material para lecciones nuevas. Si falla, el usuario no debe notarlo.
  async _registrarSinLeccion(pregunta) {
    try {
      await this.registrarPregunta(pregunta);
    } catch (err) {
      console.error('[rag] No se pudo registrar la pregunta:', err.message);
    }
  }

  /**
   * Responde una duda con las lecciones. En una pregunta mixta, la cifra la da el
   * flujo normal y la explicación va en un bloque aparte. Devuelve null si hay que
   * seguir por el flujo normal.
   */
  async _responderDuda(user, mensaje, { tipo, dato, duda }, anterior, signal) {
    this.pendingIntents.delete(user.id);
    const bloqueDato = tipo === 'mixta' ? await this._procesarMensajeInterno(user, dato, signal) : null;
    const { estado, texto, relacionadas } = await this._lecciones().responder({
      duda, anterior, seguimiento: tipo === 'seguimiento', signal,
    });
    if (relacionadas) this.temasOfrecidos.set(user.id, { duda, temas: relacionadas });
    console.log(`[CHAT][LECCIONES] tipo=${tipo} estado=${estado}`);
    if (estado === 'fallo') return bloqueDato;
    const explicacion = estado === 'respondida' ? texto : MENSAJE_SIN_LECCION;
    if (estado === 'respondida') this.ultimaDuda.set(user.id, { duda, respuesta: texto });
    else await this._registrarSinLeccion(tipo === 'seguimiento' ? `${anterior.duda} → ${duda}` : duda);
    const respuesta = bloqueDato ? `${bloqueDato}\n\n${explicacion}` : explicacion;
    this._saveDirectExchange(user.id, mensaje, respuesta);
    return respuesta;
  }

  // El usuario pulsó un tema de la última respuesta. null si escribió otra cosa.
  async _elegirTema(user, mensaje, { duda, temas }) {
    const elegido = temas.find((t) => t.titulo === mensaje.trim());
    if (!elegido && mensaje.trim() !== NO_ES_ESO) return null;
    if (elegido) {
      this.temasOfrecidos.set(user.id, { duda, temas: temas.filter((t) => t !== elegido) });
      this.ultimaDuda.set(user.id, { duda: elegido.titulo, respuesta: elegido.texto });
    } else {
      await this._registrarSinLeccion(duda);
    }
    const respuesta = elegido ? elegido.texto : MENSAJE_SIN_LECCION;
    this._saveDirectExchange(user.id, mensaje, respuesta);
    return respuesta;
  }

  _conTemas(userId, respuesta) {
    const oferta = this.temasOfrecidos.get(userId);
    if (!oferta) return respuesta;
    return { respuesta, opciones: [...oferta.temas.map((t) => t.titulo), NO_ES_ESO].map((texto) => ({ texto })) };
  }

  _getHistory(userId) {
    if (!this.conversationHistory.has(userId)) {
      this.conversationHistory.set(userId, []);
    }
    return this.conversationHistory.get(userId);
  }

  _addToHistory(userId, role, content, toolCalls = null, toolCallId = null) {
    const history = this._getHistory(userId);
    const message = { role, content };
    if (toolCalls) message.tool_calls = toolCalls;
    if (toolCallId) message.tool_call_id = toolCallId;
    history.push(message);
    if (history.length > 20) history.shift();
  }

  _rememberProduct(userId, producto, intent, tool) {
    if (!producto) return;
    const context = typeof producto === 'string'
      ? { id: null, nombre: producto }
      : {
          id: producto.id || producto.productoId || null,
          nombre: producto.nombre || (typeof producto.producto === 'string' ? producto.producto : producto.producto?.nombre),
        };
    if (context.nombre) {
      this.productContext.set(userId, { ...context, intent, tool });
      this.pendingIntents.delete(userId);
    }
  }

  _lastProduct(userId) {
    return this.productContext.get(userId)?.nombre || null;
  }

  _setPendingIntent(userId, intent) {
    this.pendingIntents.set(userId, { intent });
  }

  _saveDirectExchange(userId, mensaje, respuesta) {
    this._addToHistory(userId, 'user', mensaje);
    this._addToHistory(userId, 'assistant', respuesta);
  }

  /**
   * Resolver determinista de continuaciones contextuales, SOLO STOCK.
   * No es un clasificador nuevo: reutiliza `interpretation.productSource`,
   * ya calculado por interpretarMensaje() (regex existente, sin cambios).
   * `productSource === 'context'` significa que NINGUNA extraccion explicita
   * (regex de producto) encontro nada en el mensaje — el unico motivo por el
   * que sabemos el producto es lastProduct/lastIntent ya guardados. Eso es
   * justamente lo inequivoco: si el mensaje mencionara un producto o intent
   * distinto de forma explicita, productSource seria 'explicit' y este
   * resolver no se activa, cede a Ollama (ver _resolverConLLM).
   * Costo: cero llamadas a Ollama (ollama_ms=0).
   */
  async _resolverContinuacionStock(user, mensaje, interpretation) {
    if (interpretation.intent !== 'STOCK' || interpretation.productSource !== 'context' || !interpretation.productName) {
      return null;
    }

    const matchStartedAt = Date.now();
    const result = await tool_consultarStock({ user, producto: interpretation.productName });
    const matchMs = Date.now() - matchStartedAt;
    const matchedName = result.data?.[0]?.producto || null;
    console.log(`[CHAT][STOCK_CONTEXT_RESOLVER] ollama_ms=0 productName="${interpretation.productName}" matching=${matchMs}ms matched=${matchedName ? `"${matchedName}"` : 'ninguno'}`);

    const respuesta = formatearResultadoTool('consultar_stock', result, { producto: interpretation.productName });
    if (result.success) this._rememberProduct(user.id, result.data[0], 'STOCK', 'consultar_stock');
    return respuesta;
  }

  /**
   * Resuelve un estado 'AMBIGUOUS_INTENT' pendiente (guardado en el mismo
   * Map pendingIntents que ya existia para la aclaracion de purchase_decision,
   * solo con un valor distinto de `intent` como discriminador).
   *
   * Usa interpretation.detected — la etiqueta CRUDA que detectarIntencion()
   * ya calculo para ESTE mensaje de respuesta, sin regex nueva — para saber
   * cual de las dos lecturas ofrecidas eligio el usuario. El producto viene
   * de pendingIntent.producto (el turno ambiguo), no del contexto general,
   * que sigue apuntando al producto anterior a la ambiguedad.
   * Si el mensaje no aclara nada reconocible, devuelve null: el llamador
   * descarta el pendiente y sigue el flujo normal para este mensaje.
   */
  async _resolverAmbiguedadPendiente(user, pendingIntent, interpretation) {
    const producto = pendingIntent.producto;

    if (interpretation.detected === 'stock_query') {
      const result = await tool_consultarStock({ user, producto });
      const respuesta = formatearResultadoTool('consultar_stock', result, { producto });
      if (result.success) this._rememberProduct(user.id, result.data[0], 'STOCK', 'consultar_stock');
      this.pendingIntents.delete(user.id);
      console.log(`[CHAT][AMBIGUOUS_INTENT] resuelto=STOCK producto="${producto}" ollama_ms=0`);
      return respuesta;
    }

    if (interpretation.detected === 'purchase_decision') {
      const purchaseDecision = { producto, diasForecast: 30 };
      const result = await tool_decidirCompra({ user, ...purchaseDecision });
      const respuesta = formatearDecisionCompra(result, purchaseDecision);
      this._rememberProduct(user.id, result.data?.producto || producto, 'REORDER', 'decidir_compra');
      this.pendingIntents.delete(user.id);
      console.log(`[CHAT][AMBIGUOUS_INTENT] resuelto=REORDER producto="${producto}" ollama_ms=0`);
      return respuesta;
    }

    return null;
  }

  /**
   * Resolver UNICO de negocio via Ollama + function-calling. Reemplaza los
   * 3 mecanismos que existian antes (piloto STOCK-only + clasificador
   * semantico separado + fallback final con historial completo): una sola
   * llamada a Ollama, y ejecuta CUALQUIER tool_call que devuelva — no solo
   * consultar_stock. Contexto reducido (validado por A/B test: subio
   * tool-call rate de 33% a 83% frente a historial completo, que ademas
   * producia respuestas inventadas): mensaje actual + una linea de sistema
   * con el ultimo producto/intent conocidos, nunca la conversacion entera.
   *
   * Si Ollama NO devuelve tool_call, su texto libre NO se acepta como
   * respuesta de negocio (evita alucinaciones tipo "necesito que me des tus
   * ventas" cuando el dato ya existe) — devuelve null y el llamador
   * responde con una aclaracion generica real, nunca con texto de Ollama
   * sin verificar contra la tool correspondiente.
   */
  async _resolverConLLM(user, mensaje, signal, { hayRespaldo = false } = {}) {
    const ollamaStartedAt = Date.now();
    const lastContext = this.productContext.get(user.id);
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }];
    if (lastContext?.nombre) {
      const sobreQue = lastContext.intent ? ` (tema: ${lastContext.intent})` : '';
      // Rol 'user' y delimitado: es un dato, no puede pesar como instrucción.
      messages.push({ role: 'user', content: `<contexto>ultimo producto consultado: "${nombreComoDato(lastContext.nombre)}"${sobreQue}</contexto>` });
    }
    messages.push({ role: 'user', content: mensaje });

    let response;
    try {
      response = await this._getLLM().chat(messages, TOOL_DEFINITIONS, signal);
    } catch (err) {
      console.error(`[CHAT][LLM_RESOLVER] ollama_error=${Date.now() - ollamaStartedAt}ms msg=${err.message}`);
      return null;
    }
    const ollamaMs = Date.now() - ollamaStartedAt;

    const toolCall = response.toolCalls?.[0];
    if (!toolCall) {
      console.log(`[CHAT][LLM_RESOLVER] ollama=${ollamaMs}ms tool=ninguna -> sin tool_call, no se acepta texto libre como respuesta de negocio`);
      return null;
    }

    const toolName = toolCall.function.name;
    const params = this._parseToolArguments(toolCall);
    console.log(`[CHAT][LLM_RESOLVER] ollama=${ollamaMs}ms tool=${toolName} params=${JSON.stringify(params)}`);

    const toolStartedAt = Date.now();
    const result = await this._ejecutarTool(toolCall, user);
    const toolMs = Date.now() - toolStartedAt;

    // El modelo omitió un dato que el propio mensaje ya trae: responde el flujo normal.
    if (result.faltaDato && hayRespaldo) return null;

    const respuesta = formatearResultadoTool(toolName, result, params);
    console.log(`[CHAT][LLM_RESOLVER] tool_ms=${toolMs}ms total=${ollamaMs + toolMs}ms (ollama=${ollamaMs}ms + tool=${toolMs}ms)`);

    if (!respuesta) {
      console.error(`[CHAT][LLM_RESOLVER] sin formatter para tool="${toolName}" — no se inventa respuesta`);
      return null;
    }

    const producto = productoDesdeResultado(toolName, result);
    if (producto) this._rememberProduct(user.id, producto, INTENT_BY_TOOL[toolName] || null, toolName);

    return respuesta;
  }

  /**
   * Punto de entrada publico. Serializa por usuario (cola de promesas): dos
   * requests concurrentes del MISMO usuario nunca ejecutan _procesarMensajeInterno
   * en paralelo, asi que conversationHistory/productContext/pendingIntents
   * no se pisan entre si (bug reproducido: pregunta de ganancias devolviendo
   * una respuesta de reorden de un request anterior todavia en vuelo). No
   * bloquea entre usuarios distintos — cada uno tiene su propia cola.
   * `signal` es opcional (AbortSignal del request HTTP, ver chat.routes.js)
   * y llega hasta el fetch a Ollama para cancelar requests huerfanos.
   * Devuelve el texto o, al crear un producto paso a paso o responder con una
   * lección, { respuesta, opciones } con los botones que se ofrecen y `productoCreado`. `pymeId` es el negocio elegido en pantalla.
   */
  async procesarMensaje(user, mensaje, signal, { pymeId } = {}) {
    const previous = this.userQueues.get(user.id) || Promise.resolve();
    // El detalle técnico (consulta, tablas, ids) se queda en el log.
    const procesar = () => this._atenderMensaje(user, mensaje, signal, pymeId).catch((err) => {
      console.error('[chat] Error procesando el mensaje:', err);
      return MENSAJE_ERROR;
    });
    const queued = previous.then(procesar, procesar);
    this.userQueues.set(user.id, queued.catch(() => {}));
    return queued;
  }

  async _atenderMensaje(user, mensaje, signal, pymeId) {
    // Primero los temas: un título como "Agregar un producto nuevo" no es una orden.
    const oferta = this.temasOfrecidos.get(user.id);
    this.temasOfrecidos.delete(user.id);
    const tema = oferta && await this._elegirTema(user, mensaje, oferta);
    if (tema) return this._conTemas(user.id, tema);

    const alta = await altaProducto.atender(user, mensaje, { pymeId });
    if (!alta) return this._conTemas(user.id, await this._procesarMensajeInterno(user, mensaje, signal));
    const { interrupcion, producto, opciones } = alta;
    if (interrupcion) {
      const respuesta = await this._procesarMensajeInterno(user, mensaje, signal);
      this.temasOfrecidos.delete(user.id);
      return { respuesta: `${respuesta}\n\n${alta.respuesta}`, opciones };
    }
    // Lo que se hablaba antes ya no es el contexto: "sí" o "50" son de este proceso.
    this.pendingIntents.delete(user.id);
    this.ultimaDuda.delete(user.id);
    if (producto) this._rememberProduct(user.id, producto, 'STOCK', 'consultar_stock');
    this._saveDirectExchange(user.id, mensaje, alta.respuesta);
    return { respuesta: alta.respuesta, opciones, productoCreado: Boolean(producto) };
  }

  async _procesarMensajeInterno(user, mensaje, signal) {
    const requestStartedAt = Date.now();

    // "si"/"no" tras una pregunta de confirmacion ("¿Necesitas algo más?")
    // se resuelven por contexto, no como acuse de recibo generico. Chequeo
    // primero para no repetir "¡Entendido!..." en bucle. Reutiliza el mismo
    // pendingIntents de siempre (discriminador CONFIRM_CONTINUE).
    const pendingConfirm = this.pendingIntents.get(user.id);
    if (pendingConfirm?.intent === 'CONFIRM_CONTINUE') {
      const resueltoConfirm = resolverConfirmacionContinuar(mensaje);
      this.pendingIntents.delete(user.id);
      if (resueltoConfirm) {
        this._saveDirectExchange(user.id, mensaje, resueltoConfirm);
        console.log(`[CHAT][TIMING] gate=confirm_continue total=${Date.now() - requestStartedAt}ms (sin DB, sin Ollama)`);
        return resueltoConfirm;
      }
      // No fue "si"/"no": el usuario sigue con otra cosa, cede al flujo normal.
    }

    // Gate mas temprano posible: antes de interpretarMensaje, antes de
    // extraccion de producto, antes de Ollama. Un acuse de recibo minimo
    // ("ok", "vale", "gracias"...) no necesita clasificacion de intent.
    if (esConversacionalMinimo(mensaje)) {
      const respuesta = '¡Entendido! ¿Necesitas algo más?';
      this.pendingIntents.set(user.id, { intent: 'CONFIRM_CONTINUE' });
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT][TIMING] gate=conversacional_minimo total=${Date.now() - requestStartedAt}ms (sin DB, sin Ollama)`);
      return respuesta;
    }

    // Antes que las lecciones: lo que puede hacer depende de su rol, no de un texto fijo.
    const inicial = interpretarMensaje(mensaje);
    if (inicial.intent === 'HELP') {
      const respuesta = inicial.detected === 'conversational'
        ? '¡Con gusto! ¿Necesitas algo más?'
        : textoAyuda(await rolesPorPyme(user));
      this._saveDirectExchange(user.id, mensaje, respuesta);
      return respuesta;
    }

    const anterior = this.ultimaDuda.get(user.id);
    this.ultimaDuda.delete(user.id);
    const duda = this._lecciones()
      && detectarDuda(mensaje, { esDato: esConsultaDeDatos, trasDuda: Boolean(anterior) });
    if (duda) {
      const respuesta = await this._responderDuda(user, mensaje, duda, anterior, signal);
      if (respuesta) return respuesta;
    }

    const intentStartedAt = Date.now();
    const previousContext = this.productContext.get(user.id) || {};
    const interpretation = interpretarMensaje(mensaje, previousContext);
    const interpretationMs = Date.now() - intentStartedAt;
    let intent = interpretation.detected;
    console.log(`[CHAT] intent=${interpretation.intent} intentSource=${interpretation.intentSource} continuation=${interpretation.continuation} confidence=${interpretation.confidence.toFixed(2)} ms=${interpretation.timings.intentMs || interpretationMs}`);
    console.log(`[CHAT] productExtraction=${interpretation.productExtraction || 'none'} productMatching=${interpretation.productName || 'none'} productSource=${interpretation.productSource || 'none'} productConfidence=${interpretation.productConfidence.toFixed(2)} ms=${interpretation.timings.productExtractionMs}`);
    console.log(`[CHAT] contextUsed=${interpretation.contextUsed} previousIntent=${previousContext.intent || 'none'} previousProduct=${previousContext.nombre || 'none'} tool=${interpretation.tool || 'none'} ollama=0ms total=${Date.now() - requestStartedAt}ms`);
    let clarificationProduct = null;
    const pendingIntent = this.pendingIntents.get(user.id);

    if (pendingIntent?.intent === 'AMBIGUOUS_INTENT') {
      const resueltoAmbiguo = await this._resolverAmbiguedadPendiente(user, pendingIntent, interpretation);
      if (resueltoAmbiguo) {
        this._saveDirectExchange(user.id, mensaje, resueltoAmbiguo);
        console.log(`[CHAT] total=${Date.now() - requestStartedAt}ms (via AMBIGUOUS_INTENT_RESOLVER, ollama_ms=0)`);
        return resueltoAmbiguo;
      }
      this.pendingIntents.delete(user.id);
    }

    if (pendingIntent && pendingIntent.intent !== 'AMBIGUOUS_INTENT' && interpretation.intent === 'UNKNOWN') {
      clarificationProduct = extraerProductoAclaracion(mensaje);
      if (clarificationProduct) {
        intent = pendingIntent.intent;
        this.pendingIntents.delete(user.id);
      }
    }

    if (interpretation.intent === 'GREETING') {
      const respuesta = '¡Hola! ¿En qué puedo ayudarte con tu inventario?';
      this._saveDirectExchange(user.id, mensaje, respuesta);
      return respuesta;
    }

    const normalized = normalizarTexto(aclarar(despojarSaludo(mensaje))).trim();
    if (/^(?:oye|oiga|hey|ey|epa|que mas|todo bien|que tal|como (?:estas|vas|andas)|(?:estas|sigues) ahi|otra pregunta|una pregunta|tengo una (?:pregunta|duda))[?!.\s]*$/.test(normalized)) {
      const respuesta = 'Aquí estoy. ¿Qué necesitas?';
      this._saveDirectExchange(user.id, mensaje, respuesta);
      return respuesta;
    }

    if (/^(?:chao|chau|adios|hasta (?:luego|manana|pronto)|nos vemos|bye|eso es todo|nada mas)\b/.test(normalized)) {
      const respuesta = '¡Hasta luego!';
      this._saveDirectExchange(user.id, mensaje, respuesta);
      return respuesta;
    }

    if (/^(?:muchas |mil )?gracias\b/.test(normalized) && interpretation.intent === 'UNKNOWN' && !entenderConsulta(despojarMuletillaInicial(normalized))) {
      const respuesta = '¡Con gusto! ¿Necesitas algo más?';
      this._saveDirectExchange(user.id, mensaje, respuesta);
      return respuesta;
    }

    const consulta = this._mismaConsulta(user, normalized) ?? entenderConsulta(despojarMuletillaInicial(normalized));
    const varios = await this._variosProductos(user, mensaje, normalized);
    if (varios) return varios;
    // Con las lecciones encendidas, "me pagaron por Nequi" lo explican ellas; el texto
    // fijo queda de respaldo.
    const conLeccion = consulta?.tipo === 'accion' && interpretation.intent === 'UNKNOWN' && Boolean(this._lecciones());
    if (consulta && !consulta.dudosa && !conLeccion) return this._responderConsulta(user, mensaje, consulta, normalized);
    // "suficiente cerveza" -> "cerveza": el producto del catálogo que nombra la frase.
    if (interpretation.productExtraction) {
      interpretation.productName = await this._afinarProducto(user, interpretation.productName, normalized);
    }

    const ambiguedad = detectarAmbiguedadIntencion(interpretation, previousContext);
    if (ambiguedad) {
      const respuesta = `¿Quieres saber cuánto stock tienes de ${ambiguedad.producto} o si deberías comprar más?`;
      this.pendingIntents.set(user.id, { intent: 'AMBIGUOUS_INTENT', producto: ambiguedad.producto });
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT][AMBIGUOUS_INTENT] producto="${ambiguedad.producto}" heredaria=${ambiguedad.intentHeredado} -> pidiendo aclaracion, ollama_ms=0, total=${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    const contextoStock = await this._resolverContinuacionStock(user, mensaje, interpretation);
    if (contextoStock) {
      this._saveDirectExchange(user.id, mensaje, contextoStock);
      console.log(`[CHAT] total=${Date.now() - requestStartedAt}ms (via STOCK_CONTEXT_RESOLVER, ollama_ms=0)`);
      return contextoStock;
    }

    // TOP_PRODUCT / BOTTOM_PRODUCT: siempre scope GLOBAL, jamas necesitan
    // nombre de producto ni matching contra catalogo (regla 2). Resuelto
    // ANTES del piloto de Ollama porque el regex + el flip de direccion en
    // interpretarMensaje ya son inequivocos para ambos casos, fresh y
    // continuacion ("¿y el menos?") — igual principio que STOCK_CONTEXT_RESOLVER.
    if (RANKING_INTENTS.has(interpretation.intent)) {
      const esBottom = interpretation.intent === 'BOTTOM_PRODUCT';
      const toolName = esBottom ? 'producto_menos_vendido' : 'producto_mas_vendido';
      const toolStartedAt = Date.now();
      const alcance = await this._alcanceRanking(user, normalized, interpretation.continuation);
      const result = esBottom ? await tool_productoMenosVendido({ user, ...alcance }) : await tool_productoMasVendido({ user, ...alcance });
      console.log(`[CHAT][RANKING] ollama_ms=0 tool=${Date.now() - toolStartedAt}ms (${toolName})`);
      const respuesta = formatearResultadoTool(toolName, result, {});
      if (result.success) {
        this._rememberProduct(user.id, esBottom ? result.data.bottom : result.data.top, interpretation.intent, toolName);
        Object.assign(this.productContext.get(user.id) ?? {}, { alcance });
      }
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] total=${Date.now() - requestStartedAt}ms (via RANKING, ollama_ms=0)`);
      return respuesta;
    }

    // TOP_PROFIT_PRODUCT / BOTTOM_PROFIT_PRODUCT: mismo principio que
    // RANKING_INTENTS, eje distinto (margen, no unidades). Separado de
    // RANKING_INTENTS a proposito (ver comentario en PROFIT_INTENTS) para
    // que el flip de direccion nunca se mezcle con el eje de unidades.
    if (PROFIT_INTENTS.has(interpretation.intent)) {
      const esBottom = interpretation.intent === 'BOTTOM_PROFIT_PRODUCT';
      const toolName = esBottom ? 'producto_menos_rentable' : 'producto_mas_rentable';
      const toolStartedAt = Date.now();
      const alcance = await this._alcanceRanking(user, normalized, interpretation.continuation);
      const result = esBottom ? await tool_productoMenosRentable({ user, ...alcance }) : await tool_productoMasRentable({ user, ...alcance });
      console.log(`[CHAT][RANKING] ollama_ms=0 tool=${Date.now() - toolStartedAt}ms (${toolName})`);
      const respuesta = formatearResultadoTool(toolName, result, {});
      if (result.success) {
        this._rememberProduct(user.id, esBottom ? result.data.bottom : result.data.top, interpretation.intent, toolName);
        Object.assign(this.productContext.get(user.id) ?? {}, { alcance });
      }
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] total=${Date.now() - requestStartedAt}ms (via RANKING, ollama_ms=0)`);
      return respuesta;
    }

    const deCategoria = await this._stockDeCategoria(user, normalized, interpretation);
    if (deCategoria) {
      this._saveDirectExchange(user.id, mensaje, deCategoria);
      return deCategoria;
    }

    // El resolver de Ollama solo tiene sentido cuando la intencion todavia
    // esta por resolver (STOCK necesita a Ollama para extraer el producto;
    // UNKNOWN es genuinamente ambiguo — "cuantas son mis ganancias" cae aca).
    // Si el regex YA resolvio con confianza otra cosa (SUMMARY/REORDER/
    // SALES/PREDICTION), llamar a Ollama antes de esas ramas es latencia
    // pura sin beneficio: esas ramas ya son correctas y deterministas.
    const intentoOllamaJustificado = interpretation.intent === 'STOCK' || interpretation.intent === 'UNKNOWN';
    console.log(`[CHAT][TIMING] regex_guess=${interpretation.intent} ollamaSkipped=${!intentoOllamaJustificado} razon=${intentoOllamaJustificado ? 'stock_o_ambiguo' : 'intencion_ya_resuelta_por_regex'}`);

    const hayRespaldo = interpretation.intent === 'STOCK' && Boolean(interpretation.productName);
    const resueltoConLLM = intentoOllamaJustificado
      ? await this._resolverConLLM(user, mensaje, signal, { hayRespaldo })
      : null;
    if (resueltoConLLM) {
      this._saveDirectExchange(user.id, mensaje, resueltoConLLM);
      console.log(`[CHAT] total=${Date.now() - requestStartedAt}ms (via LLM_RESOLVER)`);
      return resueltoConLLM;
    }

    if (consulta && !conLeccion) return this._responderConsulta(user, mensaje, consulta, normalized);
    const porNombre = interpretation.intent === 'PRODUCT_INFO'
      ? interpretation.productName
      : (interpretation.intent === 'UNKNOWN' && await this._productoNombrado(user, normalized));
    if (porNombre) return this._responderConsulta(user, mensaje, { tipo: 'ficha', producto: porNombre }, normalized);
    if (interpretation.intent === 'UNKNOWN' && !conLeccion) {
      const producto = await this._ubicarProducto(user, normalized);
      const tipo = producto && temaDe(normalized);
      if (tipo) return this._responderConsulta(user, mensaje, { tipo, producto, periodo: detectarPeriodo(normalized) }, normalized);
    }

    if (interpretation.intent === 'SUMMARY') {
      const toolStartedAt = Date.now();
      const result = await tool_resumenDashboard({ user });
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (resumen_dashboard)`);
      const respuesta = formatearResultadoTool('resumen_dashboard', result, {});
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'CONTABILIDAD') {
      const toolStartedAt = Date.now();
      const result = await tool_resumenContabilidad({ user, periodo: detectarPeriodo(normalizarTexto(mensaje)) });
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (resumen_contabilidad)`);
      const respuesta = formatearResultadoTool('resumen_contabilidad', result, {});
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'LOW_STOCK') {
      const toolStartedAt = Date.now();
      const result = await tool_alertasStock({ user });
      const respuesta = formatearStockBajo(result, mensaje);
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (alertas_stock) | ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'REORDER' && !interpretation.productName && intent !== 'purchase_decision') {
      const toolStartedAt = Date.now();
      const result = await tool_sugerirReorden({ user, diasForecast: 30 });
      const respuesta = formatearResultadoTool('sugerir_reorden', result);
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (sugerir_reorden) | ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'REORDER' || intent === 'purchase_decision') {
      const producto = limpiarProducto(clarificationProduct) || interpretation.productName;
      if (!producto) {
        const respuesta = '¿De qué producto quieres saber si conviene comprar más?';
        this._setPendingIntent(user.id, 'purchase_decision');
        this._saveDirectExchange(user.id, mensaje, respuesta);
        return respuesta;
      }

      const purchaseDecision = { producto, diasForecast: 30 };
      const toolStartedAt = Date.now();
      const result = await tool_decidirCompra({ user, ...purchaseDecision });
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (decidir_compra)`);
      const respuesta = formatearDecisionCompra(result, purchaseDecision);
      this._rememberProduct(user.id, result.data?.producto || producto, 'REORDER', 'decidir_compra');
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'SALES') {
      // "¿cuánto he vendido?" sin más: el mes en curso, y la respuesta lo dice.
      const periodo = periodoVentas(mensaje) ?? (interpretation.productName ? null : detectarPeriodo('este mes'));
      const salesQuery = interpretation.productName ? { producto: interpretation.productName, periodo } : null;
      if (!salesQuery && interpretation.causal) {
        const respuesta = 'Todavía no puedo analizar por qué cambian tus ventas. Sí puedo decirte cuánto vendiste hoy, esta semana o este mes, o las ventas de un producto.';
        this._saveDirectExchange(user.id, mensaje, respuesta);
        return respuesta;
      }
      if (!salesQuery) {
        const respuesta = (await sinPermiso(user, 'verVentas'))
          ? SIN_PERMISO.mensaje
          : formatearVentasPeriodo(await ventasService.totalPeriodo(user, periodo), periodo);
        // Sin producto: "y ayer?" hereda la consulta de ventas del negocio.
        this.productContext.set(user.id, { id: null, nombre: null, intent: 'SALES', tool: null });
        this._saveDirectExchange(user.id, mensaje, respuesta);
        console.log(`[CHAT] tool: ventas_periodo | ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
        return respuesta;
      }
      const toolStartedAt = Date.now();
      const result = await tool_consultarVentasProducto({ user, ...salesQuery });
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (consultar_ventas_producto)`);
      const respuesta = formatearResultadoTool('consultar_ventas_producto', result, salesQuery);
      this._rememberProduct(user.id, result.data || salesQuery.producto, 'SALES', 'consultar_ventas_producto');
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'PREDICTION') {
      if (!interpretation.productName) {
        const respuesta = '¿De qué producto quieres predecir la demanda?';
        this._saveDirectExchange(user.id, mensaje, respuesta);
        return respuesta;
      }
      const predictionQuery = { producto: interpretation.productName, dias: detectarDiasPeriodo(mensaje) || 7 };
      const toolStartedAt = Date.now();
      const result = await tool_predecirDemanda({ user, ...predictionQuery });
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (predecir_demanda)`);
      const respuesta = formatearResultadoTool('predecir_demanda', result, predictionQuery);
      this._rememberProduct(user.id, result.data || predictionQuery.producto, 'PREDICTION', 'predecir_demanda');
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    if (interpretation.intent === 'STOCK') {
      const resolvedStockQuery = interpretation.productName ? { producto: interpretation.productName } : null;
      if (!resolvedStockQuery) {
        const respuesta = '¿De qué producto quieres consultar el stock?';
        this._saveDirectExchange(user.id, mensaje, respuesta);
        return respuesta;
      }
      const toolStartedAt = Date.now();
      const result = await tool_consultarStock({ user, ...resolvedStockQuery });
      const respuesta = formatearResultadoTool('consultar_stock', result, resolvedStockQuery);
      console.log(`[CHAT] tool: ${Date.now() - toolStartedAt}ms (consultar_stock)`);
      this._rememberProduct(user.id, result.data?.[0] || resolvedStockQuery.producto, 'STOCK', 'consultar_stock');
      this._saveDirectExchange(user.id, mensaje, respuesta);
      console.log(`[CHAT] ollama: 0ms | total: ${Date.now() - requestStartedAt}ms`);
      return respuesta;
    }

    // Una duda sin las palabras habituales ("¿se puede vender fiado?") llega hasta
    // aquí. Va después de las herramientas para no quitarles una consulta de datos.
    if (!duda && this._lecciones()) {
      const { estado, texto, relacionadas } = await this._lecciones().responder({ duda: mensaje, exigente: true, signal });
      if (estado === 'respondida') {
        if (relacionadas) this.temasOfrecidos.set(user.id, { duda: mensaje, temas: relacionadas });
        this.ultimaDuda.set(user.id, { duda: mensaje, respuesta: texto });
        this._saveDirectExchange(user.id, mensaje, texto);
        return texto;
      }
      if (estado === 'sin_leccion') await this._registrarSinLeccion(mensaje);
    }

    // Nada resolvio: ni los fast-paths deterministas ni _resolverConLLM (que
    // ya se intento arriba cuando intentoOllamaJustificado). No se acepta
    // texto libre de Ollama como respuesta de negocio ni se reintenta con
    // otro mecanismo — eso era exactamente la cadena de hasta 3 llamadas
    // secuenciales que causaba los ~20s de latencia. Se pide aclaracion real.
    if (consulta) return this._responderConsulta(user, mensaje, consulta, normalized);
    const respuesta = NO_ENTENDIDO;
    this._saveDirectExchange(user.id, mensaje, respuesta);
    console.log(`[CHAT][TIMING] sin_resolver total=${Date.now() - requestStartedAt}ms`);
    return respuesta;
  }

  /** Categoría, periodo y cantidad de un ranking. "¿Y el menos?" hereda los del anterior. */
  async _alcanceRanking(user, normalized, continuacion) {
    const cuantos = Math.min(Number(normalized.match(/\btop (\d+)\b|\b(?:los|las) (\d+) (?:productos? )?(?:que )?(?:mas|menos|mejores|peores)\b/)?.slice(1).find(Boolean)) || 0, 10);
    const periodo = detectarPeriodo(normalized);
    const categoria = categoriaEn(normalized, await this._categorias(user));
    if (continuacion && !periodo && !categoria && !cuantos) return this.productContext.get(user.id)?.alcance ?? {};
    return { ...(periodo && { periodo }), ...(categoria && { categoria }), ...(cuantos && { cuantos }) };
  }

  /** "¿Y la semana pasada?" tras preguntar por ganancias o gastos: lo mismo, en otro periodo. */
  _mismaConsulta(user, normalized) {
    const tipo = this.productContext.get(user.id)?.consulta;
    const periodo = tipo && /^(?:y|en|de)\b/.test(normalized) && detectarPeriodo(normalized);
    return periodo && !quitarPeriodo(normalized).replace(/\b(?:y|en|de|del|el|la|que tal)\b|[^a-z0-9ñ]+/g, '')
      ? { tipo, periodo } : null;
  }

  async _categorias(user) {
    const productos = await productosService.list(user, {});
    return [...new Set(productos.map((p) => p.categoria).filter(Boolean))];
  }

  /** "¿Qué bebidas tengo?": el stock de la categoría, si no hay un producto con ese nombre. */
  async _stockDeCategoria(user, normalized, { intent, productName }) {
    if (intent !== 'STOCK' && intent !== 'UNKNOWN') return null;
    const categoria = categoriaEn(normalized, await this._categorias(user));
    if (!categoria) return null;
    const inventarios = (await inventarioService.list(user, {})).filter((inv) => inv.producto.categoria === categoria);
    if (productName && buscarInventariosPorProducto(inventarios, productName).length > 0) return null;
    const bajos = STOCK_BAJO.test(normalized);
    if (!bajos && !/\b(?:que|cuales|cuant[oa]s?|hay|tengo|stock|lista|muestrame|ver|productos)\b/.test(normalized)) return null;
    // "¿y cuál se vende más?" sigue hablando de esta categoría.
    this.productContext.set(user.id, { id: null, nombre: null, intent: null, tool: null, alcance: { categoria } });
    const lineas = inventarios.filter((inv) => !bajos || inv.alerta)
      .map((inv) => `• ${inv.producto.nombre}: ${cantidadTexto(inv.stockActual, inv.producto)}${inv.alerta ? ' (bajo el mínimo)' : ''}`);
    if (lineas.length === 0) return `No hay productos de ${categoria} con stock bajo.`;
    return `${categoria}${bajos ? ' con stock bajo' : ''}:\n${lineas.slice(0, 20).join('\n')}`;
  }

  /** Las palabras del mensaje que nombran un producto del negocio, o null. */
  async _ubicarProducto(user, normalized) {
    const palabras = quitarPeriodo(aclarar(normalized)).split(/[^a-z0-9ñ]+/)
      .filter((p) => p.length > 2 && !NO_NOMBRAN.has(p) && !STOPWORDS_PRODUCTO.has(p));
    const nombres = (await productosService.list(user, {}))
      .map(({ nombre }) => normalizarTexto(nombre).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 2));
    const masHalladas = (coincide) => nombres
      .map((tokens) => palabras.filter((p) => tokens.some((t) => coincide(p, t))))
      .reduce((mejor, halladas) => (halladas.length > mejor.length ? halladas : mejor), []);
    const exactas = masHalladas((p, t) => raiz(p) === raiz(t));
    if (exactas.length > 0) return exactas.join(' ');
    // Solo si nada coincide, un error de escritura: "detergnte". Corto no: "hasta" no es "pasta".
    return masHalladas((p, t) => p.length > 5 && t.length > 5 && similitudTexto(p, t) >= 0.8).join(' ') || null;
  }

  /** "¿Cuánta leche y huevos hay?": responde por cada uno, o null si no nombra varios. */
  async _variosProductos(user, mensaje, normalized) {
    const partes = normalized.split(/\s+y\s+|\s*,\s*/).filter(Boolean);
    const tipo = temaDe(normalized);
    if (partes.length < 2 || partes.length > 5 || !['stock', 'ficha', 'ventas'].includes(tipo)) return null;
    const nombres = [];
    for (const parte of partes) nombres.push(await this._ubicarProducto(user, parte));
    const distintos = [...new Set(nombres.filter(Boolean))];
    if (distintos.length < 2 || distintos.length < partes.length) return null;
    // "Pan y queso" puede ser un solo producto.
    if (buscarProductosPorNombre(await productosService.list(user, {}), distintos.join(' ')).length > 0) return null;
    const respuestas = [];
    for (const producto of distintos) {
      respuestas.push(await this._responderConsulta(user, mensaje, { tipo, producto, periodo: detectarPeriodo(normalized) }));
    }
    return respuestas.join('\n');
  }

  /** El nombre tal cual si existe en el catálogo; si no, el que nombra la frase. */
  async _afinarProducto(user, nombre, normalized) {
    if (!nombre || buscarProductosPorNombre(await productosService.list(user, {}), nombre).length > 0) return nombre;
    return await this._ubicarProducto(user, normalized) ?? nombre;
  }

  /** El mensaje es solo el nombre de un producto ("leche"). */
  async _productoNombrado(user, normalized) {
    const nombre = limpiarNombre(normalized);
    const palabras = nombre.split(/[^a-z0-9ñ]+/).filter(Boolean).map(raiz);
    if (palabras.length === 0 || palabras.length > 6 || nombre.length < 3) return null;
    const existe = (await productosService.list(user, {})).some((p) => {
      const tokens = normalizarTexto(p.nombre).split(/[^a-z0-9ñ]+/).map(raiz);
      return palabras.every((palabra) => tokens.includes(palabra));
    });
    return existe ? nombre : null;
  }

  /** Responde lo que entendió chat/consultas.js. */
  async _responderConsulta(user, mensaje, { tipo: pedido, producto: nombrado, periodo, accion, motivo, periodos }, normalized = '') {
    const anterior = this._lastProduct(user.id);
    const tipo = pedido !== 'compra_anterior' ? pedido : (anterior ? 'compra' : 'reorden');
    const producto = pedido === 'compra_anterior' ? anterior : await this._afinarProducto(user, nombrado, normalized);
    const conHerramienta = async (nombre, tool, args, intent) => {
      const result = await tool({ user, ...args });
      if (intent && result.success) {
        const dato = Array.isArray(result.data) ? result.data[0] : result.data;
        this._rememberProduct(user.id, dato?.producto ? { nombre: dato.producto.nombre ?? dato.producto } : dato, intent, nombre);
      }
      return nombre === 'decidir_compra' ? formatearDecisionCompra(result, args) : formatearResultadoTool(nombre, result, args);
    };
    const responder = {
      accion: async () => {
        const [capacidad, texto] = TEXTO_ACCION[accion];
        return capacidad && await sinPermiso(user, capacidad)
          ? 'Tu rol no permite hacer eso. Escribe «¿qué puedo hacer?» y te digo qué sí puedes.'
          : texto;
      },
      sin_dato: async () => TEXTO_SIN_DATO[motivo],
      // Los explican las lecciones; si están apagadas, se admite.
      concepto: async () => NO_ENTENDIDO,
      ventas_total: async () => {
        if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO.mensaje;
        const rango = periodo ?? detectarPeriodo('este mes');
        const total = await ventasService.totalPeriodo(user, rango);
        const promedio = total.numeroVentas > 0 ? ` En promedio, $${Math.round(total.ingresos / total.numeroVentas)} por venta.` : '';
        this.productContext.set(user.id, { id: null, nombre: null, intent: 'SALES', tool: null });
        return formatearVentasPeriodo(total, rango) + promedio;
      },
      ficha: () => conHerramienta('info_producto', tool_infoProducto, { producto }, 'PRODUCT_INFO'),
      costo: async () => {
        if (await sinPermiso(user, 'verCostoProducto')) return SIN_PERMISO.mensaje;
        return conHerramienta('info_producto', tool_infoProducto, { producto }, 'PRODUCT_INFO');
      },
      ventas: () => conHerramienta('consultar_ventas_producto', tool_consultarVentasProducto, { producto, periodo }, 'SALES'),
      comparar_ventas: async () => {
        if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO.mensaje;
        const totales = await Promise.all(periodos.map((p) => ventasService.totalPeriodo(user, p)));
        return periodos.map((p, i) => formatearVentasPeriodo(totales[i], p)).join('\n');
      },
      ganancia_producto: async () => {
        if (await sinPermiso(user, 'verReportesFinancieros')) return SIN_PERMISO.mensaje;
        const rango = periodo ?? detectarPeriodo('este mes');
        const match = buscarProductosPorNombre(await ventasService.masRentable(user, { periodo: rango }), producto)[0];
        if (!match) return `No hay ventas registradas de «${producto}» ${enFrase(rango.etiqueta)}.`;
        this._rememberProduct(user.id, match, 'TOP_PROFIT_PRODUCT', 'producto_mas_rentable');
        return `${rango.etiqueta} ${match.nombre} te dejó $${Math.round(match.margen)} de margen, con ${unidadesRankingTexto(match)} vendidas. No descuenta los gastos del negocio.`;
      },
      stock: () => conHerramienta('consultar_stock', tool_consultarStock, { producto }, 'STOCK'),
      compra: () => conHerramienta('decidir_compra', tool_decidirCompra, { producto, diasForecast: 30 }, 'REORDER'),
      reorden: () => conHerramienta('sugerir_reorden', tool_sugerirReorden, { diasForecast: 30 }),
      gasto: async () => {
        const result = await tool_resumenContabilidad({ user, periodo });
        if (!result.success) return result.mensaje;
        const { periodo: etiqueta, gastos, gastosPorCategoria = [] } = result.data;
        if (!gastos) return `${etiqueta} no hay gastos registrados. Se anotan en «Contabilidad», con «Registrar gasto».`;
        return `${etiqueta} gastaste $${gastos}:\n${gastosPorCategoria.map((g) => `• ${g.categoria.charAt(0)}${g.categoria.slice(1).toLowerCase()}: $${g.total}`).join('\n')}\nNo incluye lo que costó la mercancía vendida.`;
      },
      ganancia: () => conHerramienta('resumen_contabilidad', tool_resumenContabilidad, { periodo }),
      prediccion: async () => {
        if (await sinPermiso(user, 'verPredicciones')) return SIN_PERMISO.mensaje;
        if (!producto) return 'Puedo predecir la demanda de un producto a la vez. ¿De cuál? Por ejemplo: «¿cuánto voy a vender de arroz la próxima semana?».';
        return conHerramienta('predecir_demanda', tool_predecirDemanda, { producto, dias: detectarDiasPeriodo(mensaje) || 7 }, 'PREDICTION');
      },
      valor_inventario: async () => {
        const result = await tool_resumenContabilidad({ user });
        return result.success ? `Tu inventario vale $${result.data.capitalInventario} al costo.` : result.mensaje;
      },
      precios: async () => {
        const baratos = /\b(?:barat|economic)|\bmas bajo|\bmenos (?:car|costos)/.test(normalizarTexto(mensaje));
        const productos = (await productosService.list(user, {})).sort((a, b) => (baratos ? 1 : -1) * (a.precioVenta - b.precioVenta));
        if (productos.length === 0) return 'Todavía no tienes productos registrados.';
        const lineas = productos.slice(0, 3).map((p) => `• ${p.nombre}: $${p.precioVenta}${p.granel && p.unidadVenta ? ` por ${p.unidadVenta}` : ''}`);
        return `Los de precio más ${baratos ? 'bajo' : 'alto'}:\n${lineas.join('\n')}`;
      },
      catalogo: async () => {
        const productos = await productosService.list(user, {});
        if (productos.length === 0) return 'Todavía no tienes productos registrados.';
        const porCategoria = new Map();
        for (const p of productos) porCategoria.set(p.categoria || 'Sin categoría', (porCategoria.get(p.categoria || 'Sin categoría') ?? 0) + 1);
        const detalle = [...porCategoria].sort((a, b) => b[1] - a[1]).map(([c, n]) => `• ${c}: ${n}`);
        return `Tienes ${productos.length} ${productos.length === 1 ? 'producto' : 'productos'}:\n${detalle.join('\n')}`;
      },
      sin_movimiento: async () => {
        if (await sinPermiso(user, 'verVentas')) return SIN_PERMISO.mensaje;
        const condiciones = await accesoCondiciones(user, 'verVentas');
        const vendidos = new Set((await ventasService.masVendido(user, { dias: 30 })).map((p) => p.id));
        const quietos = (await productosService.list(user, {})).filter((p) => cumpleAcceso(p, condiciones) && !vendidos.has(p.id));
        if (quietos.length === 0) return 'Todos tus productos se vendieron al menos una vez en los últimos 30 días. Para ver los más lentos, pregunta «¿cuáles son los 5 menos vendidos?».';
        const resto = quietos.length > 15 ? `\nY ${quietos.length - 15} más.` : '';
        return `Sin ventas en los últimos 30 días:\n${quietos.slice(0, 15).map((p) => `• ${p.nombre}`).join('\n')}${resto}`;
      },
    }[tipo];
    const respuesta = await responder();
    if (tipo === 'ganancia' || tipo === 'gasto') this.productContext.set(user.id, { id: null, nombre: null, intent: null, tool: null, consulta: tipo });
    this._saveDirectExchange(user.id, mensaje, respuesta);
    return respuesta;
  }

  async _ejecutarTool(toolCall, user) {
    const { name } = toolCall.function;
    // hasOwn: el nombre lo escribe el modelo, y "constructor" o "toString"
    // existen en cualquier objeto.
    if (!Object.hasOwn(TOOL_MAP, name)) {
      console.error(`[chat] Herramienta desconocida: ${name}`);
      return { success: false, error: 'herramienta_desconocida' };
    }
    const handler = TOOL_MAP[name];
    const args = this._parseToolArguments(toolCall);
    const { required } = TOOL_DEFINITIONS.find((t) => t.function.name === name).function.parameters;
    if (required.some((k) => !Object.hasOwn(args, k))) {
      // Hoy el único obligatorio es `producto`.
      return { success: false, faltaDato: true, mensaje: '¿De qué producto quieres la información? Dime su nombre.' };
    }

    try {
      // `user` va al final: es el autenticado y nada del modelo puede pisarlo.
      return await handler({ ...args, user });
    } catch (err) {
      console.error(`[chat] Error en tool ${name}:`, err);
      return { success: false, error: 'fallo_interno' };
    }
  }

  // Los argumentos los escribe el modelo a partir del mensaje del usuario: no
  // son de confianza. Solo pasan los parámetros declarados en la herramienta y
  // con el tipo declarado; `user`, `pymeId` o cualquier otro campo se descarta.
  _parseToolArguments(toolCall) {
    const { name, arguments: args } = toolCall.function;
    const definicion = TOOL_DEFINITIONS.find((t) => t.function.name === name);
    const declarados = Object.entries(definicion?.function.parameters.properties ?? {});
    let recibidos;
    try {
      recibidos = JSON.parse(args || '{}') ?? {};
    } catch {
      return {};
    }
    return Object.fromEntries(
      declarados
        .filter(([k]) => Object.hasOwn(recibidos, k))
        .map(([k, esquema]) => [k, validarArgumento(recibidos[k], esquema)])
        .filter(([, valor]) => valor !== undefined)
    );
  }

  limpiarHistorial(userId) {
    this.conversationHistory.delete(userId);
    this.productContext.delete(userId);
    this.pendingIntents.delete(userId);
    this.ultimaDuda.delete(userId);
    this.temasOfrecidos.delete(userId);
    altaProducto.descartar(userId);
  }
}

module.exports = new ChatService();
module.exports.__testables = {
  detectarIntencion,
  formatearStockBajo,
  extraerProductoDecision,
  extraerProductoAclaracion,
  normalizarTexto,
  esConsultaProductoSimple,
  confianzaProducto,
  extraerProductoPorRuido,
  extraerProductoVentas,
  limpiarProducto,
  interpretarMensaje,
  parseMessage,
  validateParsedIntent,
  TOOL_DEFINITIONS,
  tool_consultarStock,
  SYSTEM_PROMPT,
  detectarAmbiguedadIntencion,
  direccionRanking,
  esConsultaRankingVentas,
  esConversacionalMinimo,
  despojarMuletillaInicial,
  esConsultaRankingRentabilidad,
  resolverConfirmacionContinuar,
  tool_productoMasRentable,
  tool_productoMenosRentable,
  tool_productoMasVendido,
  tool_productoMenosVendido,
  productoDesdeResultado,
  INTENT_BY_TOOL,
  TOOL_BY_INTENT,
  formatearResultadoTool,
  tool_resumenDashboard,
  tool_resumenContabilidad,
};
