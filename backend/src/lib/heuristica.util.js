// Estimación de demanda de respaldo cuando el servicio de ML no responde.
//
// Promedio diario en días *calendario*: lo vendido en los últimos 28 días
// dividido entre esos días (o entre los días que lleva el producto, si es
// más nuevo). La versión anterior dividía entre el número de ventas
// registradas: con 35 ventas de 1 unidad en una semana daba 7 por semana en
// vez de 35.

const DIAS_VENTANA = 28;
const MS_DIA = 24 * 60 * 60 * 1000;

const heuristicaDemanda = (historico, horizonteDias = 7, hoy = new Date()) => {
  if (!historico || historico.length === 0) {
    return { demandaPredicha: 0, nivelConfianza: 0.1, metodo: 'heuristica' };
  }

  const fin = new Date(hoy).getTime();
  const inicioVentana = fin - DIAS_VENTANA * MS_DIA;
  const primeraVenta = historico.reduce(
    (min, v) => Math.min(min, new Date(v.fecha).getTime()),
    Infinity,
  );
  const desde = Math.max(inicioVentana, primeraVenta);

  const total = historico
    .filter((v) => new Date(v.fecha).getTime() >= desde)
    .reduce((acc, v) => acc + Number(v.cantidad || 0), 0);
  const dias = Math.max(1, Math.ceil((fin - desde) / MS_DIA));

  return {
    demandaPredicha: Math.round((total / dias) * horizonteDias),
    nivelConfianza: 0.3,
    metodo: 'heuristica',
  };
};

module.exports = { heuristicaDemanda, DIAS_VENTANA };
