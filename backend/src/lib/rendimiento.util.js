// Cálculos del panel de Rendimiento. Funciones puras (sin base de datos):
// reciben filas ya leídas y devuelven indicadores, para poder probarlas y
// para que el reporte exportado se pueda recalcular a mano.

const { fechaLocal } = require('./stockDiario.util');

const DIA_MS = 24 * 60 * 60 * 1000;
const MOTIVOS_MERMA = ['VENCIDO', 'DANADO', 'PERDIDA'];

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

// "YYYY-MM-DD" + n días.
const sumarDias = (fecha, n) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Días "YYYY-MM-DD" de desde a hasta, ambos incluidos.
const diasEntre = (desde, hasta) => {
  const out = [];
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) out.push(f);
  return out;
};

// Lunes de la semana de una fecha "YYYY-MM-DD".
const lunesDe = (fecha) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // lunes = 0
  return sumarDias(fecha, -dow);
};

// Error agregado: WAPE = Σ|predicho − real| / Σ real ; sesgo = Σ(predicho − real) / Σ real.
const errores = (filas) => {
  const real = filas.reduce((a, f) => a + f.real, 0);
  const abs = filas.reduce((a, f) => a + Math.abs(f.predicho - f.real), 0);
  const neto = filas.reduce((a, f) => a + (f.predicho - f.real), 0);
  return {
    evaluadas: filas.length,
    unidadesReales: r1(real),
    unidadesPredichas: r1(filas.reduce((a, f) => a + f.predicho, 0)),
    wapePct: real > 0 ? r1((abs / real) * 100) : null,
    sesgoPct: real > 0 ? r1((neto / real) * 100) : null,
    errorMedio: filas.length ? r1(abs / filas.length) : null,
  };
};

const agrupar = (filas, clave) => {
  const m = new Map();
  for (const f of filas) {
    const k = f[clave];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(f);
  }
  return m;
};

/**
 * Compara cada predicción con lo que realmente se vendió después.
 * predicciones: [{ productoId, createdAt: Date, demandaPredicha, horizonteDias, metodo }]
 * ventas:       [{ productoId, fecha: Date, unidades }]
 * Solo se evalúan predicciones cuyo horizonte ya terminó. Si un producto
 * tiene varias predicciones el mismo día (se regeneran tras cada venta), se
 * toma la primera del día para no contar el mismo período varias veces.
 */
const evaluarPronosticos = ({ predicciones, ventas, ahora = new Date(), nombres = {} }) => {
  const ventasPorProducto = agrupar(ventas, 'productoId');
  const vistas = new Set();
  const filas = [];
  const ordenadas = [...predicciones].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  for (const p of ordenadas) {
    const inicio = new Date(p.createdAt).getTime();
    const h = Number(p.horizonteDias) || 7;
    const fin = inicio + h * DIA_MS;
    if (fin > new Date(ahora).getTime()) continue; // todavía no se puede evaluar
    const clave = `${p.productoId}|${fechaLocal(p.createdAt)}|${h}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);

    const real = (ventasPorProducto.get(p.productoId) || [])
      .filter((v) => {
        const t = new Date(v.fecha).getTime();
        return t >= inicio && t < fin;
      })
      .reduce((a, v) => a + v.unidades, 0);

    filas.push({
      productoId: p.productoId,
      producto: nombres[p.productoId] ?? String(p.productoId),
      fecha: fechaLocal(p.createdAt),
      horizonteDias: h,
      metodo: p.metodo || 'sin_registro',
      predicho: Number(p.demandaPredicha) || 0,
      real,
    });
  }

  const porMetodo = [...agrupar(filas, 'metodo')].map(([metodo, fs]) => ({ metodo, ...errores(fs) }));
  const porProducto = [...agrupar(filas, 'productoId')]
    .map(([productoId, fs]) => ({ productoId, producto: fs[0].producto, ...errores(fs) }))
    .sort((a, b) => b.unidadesReales - a.unidadesReales);

  return { resumen: errores(filas), porMetodo, porProducto, filas };
};

/**
 * Stock al cierre de cada día por producto, a partir de los registros de
 * stock_diario (último del día). Los días sin registro heredan el anterior;
 * los días anteriores al primer registro quedan en null (sin dato).
 * registros: [{ productoId, fecha: 'YYYY-MM-DD', stock }]
 */
const stockPorDia = ({ registros, productoIds, desde, hasta }) => {
  const dias = diasEntre(desde, hasta);
  const porProducto = agrupar(registros, 'productoId');
  const out = new Map();
  for (const id of productoIds) {
    const regs = (porProducto.get(id) || []).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    let i = 0;
    let ultimo = null;
    const serie = [];
    for (const dia of dias) {
      while (i < regs.length && regs[i].fecha <= dia) ultimo = regs[i++].stock;
      serie.push({ fecha: dia, stock: ultimo });
    }
    out.set(id, serie);
  }
  return out;
};

/**
 * Indicadores de inventario por producto y totales.
 * productos: [{ id, nombre, granel, precioBase }]
 * Ventas, ajustes, costo y precio van en la unidad de venta (pieza, libra, litro…).
 * stock:     Map productoId -> [{ fecha, stock|null }]
 * ventas:    [{ productoId, fecha: Date, unidades }]
 * ajustes:   [{ productoId, motivo, cantidad (con signo), costoUnitario }]
 * Ventas perdidas estimadas = días sin existencias × venta diaria promedio
 * de los días en que sí hubo stock (lo que no se vendió no queda registrado).
 */
const indicadoresInventario = ({ productos, stock, ventas, ajustes }) => {
  const ventasDia = new Map(); // productoId|fecha -> unidades
  for (const v of ventas) {
    const k = `${v.productoId}|${fechaLocal(v.fecha)}`;
    ventasDia.set(k, (ventasDia.get(k) || 0) + v.unidades);
  }
  const mermaPorProducto = new Map();
  for (const a of ajustes) {
    if (!MOTIVOS_MERMA.includes(a.motivo)) continue;
    const m = mermaPorProducto.get(a.productoId) || { unidades: 0, costo: 0 };
    m.unidades += -a.cantidad;
    m.costo += -a.cantidad * a.costoUnitario;
    mermaPorProducto.set(a.productoId, m);
  }

  const filas = productos.map((p) => {
    const serie = stock.get(p.id) || [];
    const conDato = serie.filter((d) => d.stock !== null);
    const sinStock = conDato.filter((d) => d.stock <= 0);
    const conStock = conDato.filter((d) => d.stock > 0);
    const vendidoConStock = conStock.reduce((a, d) => a + (ventasDia.get(`${p.id}|${d.fecha}`) || 0), 0);
    const ventaDiaria = conStock.length ? vendidoConStock / conStock.length : 0;
    const perdidasUnid = sinStock.length * ventaDiaria;
    const merma = mermaPorProducto.get(p.id) || { unidades: 0, costo: 0 };
    return {
      productoId: p.id,
      producto: p.nombre,
      diasConDato: conDato.length,
      diasSinStock: sinStock.length,
      ventaDiariaPromedio: r2(ventaDiaria),
      ventasPerdidasUnid: r1(perdidasUnid),
      ventasPerdidasValor: Math.round(perdidasUnid * (p.precioBase || 0)),
      mermaUnid: r1(merma.unidades),
      mermaCosto: Math.round(merma.costo),
    };
  });

  const granel = new Set(productos.filter((p) => p.granel).map((p) => p.id));
  const diasProducto = filas.reduce((a, f) => a + f.diasConDato, 0);
  const diasSinStock = filas.reduce((a, f) => a + f.diasSinStock, 0);
  return {
    resumen: {
      productosConDato: filas.filter((f) => f.diasConDato > 0).length,
      diasProducto,
      diasSinStock,
      pctDiasSinStock: diasProducto ? r1((diasSinStock / diasProducto) * 100) : null,
      ventasPerdidasValor: filas.reduce((a, f) => a + f.ventasPerdidasValor, 0),
      mermaCosto: filas.reduce((a, f) => a + f.mermaCosto, 0),
      // Libras y piezas no se suman: los productos a granel con merma se cuentan aparte.
      mermaUnid: r1(filas.reduce((a, f) => a + (granel.has(f.productoId) ? 0 : f.mermaUnid), 0)),
      mermaGranel: filas.filter((f) => granel.has(f.productoId) && f.mermaCosto > 0).length,
    },
    porProducto: filas.sort((a, b) => b.diasSinStock - a.diasSinStock || b.mermaCosto - a.mermaCosto),
  };
};

/**
 * Resultado del negocio por semana (lunes a domingo, hora de Colombia).
 * ventas: [{ fecha, total, costo }]  gastos: [{ fecha, monto }]
 * ajustes: [{ fecha, motivo, cantidad, costoUnitario }]
 * stock: Map productoId -> [{ fecha, stock }]
 */
const resumenSemanal = ({ ventas, gastos, ajustes, stock, desde, hasta }) => {
  const semanas = new Map();
  for (const dia of diasEntre(desde, hasta)) {
    const k = lunesDe(dia);
    if (!semanas.has(k)) {
      semanas.set(k, {
        semana: k, ingresos: 0, costoVentas: 0, gastos: 0, merma: 0, ventasRegistradas: 0, diasProducto: 0, diasSinStock: 0,
      });
    }
  }
  const get = (fecha) => semanas.get(lunesDe(fechaLocal(fecha)));
  for (const v of ventas) {
    const s = get(v.fecha);
    if (!s) continue;
    s.ingresos += v.total;
    s.costoVentas += v.costo;
    s.ventasRegistradas += 1;
  }
  for (const g of gastos) {
    const s = get(g.fecha);
    if (s) s.gastos += g.monto;
  }
  for (const a of ajustes) {
    if (!MOTIVOS_MERMA.includes(a.motivo)) continue;
    const s = get(a.fecha);
    if (s) s.merma += -a.cantidad * a.costoUnitario;
  }
  for (const serie of stock.values()) {
    for (const d of serie) {
      if (d.stock === null) continue;
      const s = semanas.get(lunesDe(d.fecha));
      if (!s) continue;
      s.diasProducto += 1;
      if (d.stock <= 0) s.diasSinStock += 1;
    }
  }
  return [...semanas.values()].map((s) => ({
    semana: s.semana,
    ingresos: Math.round(s.ingresos),
    costoVentas: Math.round(s.costoVentas),
    utilidadBruta: Math.round(s.ingresos - s.costoVentas),
    gastos: Math.round(s.gastos),
    merma: Math.round(s.merma),
    utilidad: Math.round(s.ingresos - s.costoVentas - s.gastos - s.merma),
    ventasRegistradas: s.ventasRegistradas,
    pctDiasSinStock: s.diasProducto ? r1((s.diasSinStock / s.diasProducto) * 100) : null,
  }));
};

module.exports = {
  DIA_MS,
  MOTIVOS_MERMA,
  sumarDias,
  diasEntre,
  lunesDe,
  evaluarPronosticos,
  stockPorDia,
  indicadoresInventario,
  resumenSemanal,
};
