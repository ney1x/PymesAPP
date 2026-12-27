/*
 * Motor de predicción del modo demo.
 *
 * Reemplaza la llamada HTTP al servicio de ML (FastAPI + LightGBM). Calcula
 * la demanda con un modelo estacional simple sobre las ventas guardadas:
 * nivel suavizado (EWMA) x estacionalidad por día de la semana x tendencia
 * reciente. No es el modelo LightGBM real; sirve para que el prototipo
 * muestre predicciones coherentes con su propio historial.
 */
const prisma = require('./prisma');

const DIA_MS = 24 * 60 * 60 * 1000;
const VENTANA_DIAS = 84;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const predict = async ({ itemId, storeId, horizonteDias = 7 }) => {
  const candidatos = await prisma.producto.findMany({ where: { codigo: String(itemId) } });
  const producto =
    candidatos.find((p) => String(p.sedeId ?? p.pymeId) === String(storeId)) ||
    candidatos.find((p) => String(p.pymeId) === String(storeId)) ||
    candidatos[0];
  if (!producto) throw new Error('Producto sin historial para predecir');

  const hoy = new Date();
  const inicio = new Date(hoy.getTime() - VENTANA_DIAS * DIA_MS);
  const ventas = await prisma.venta.findMany({
    where: { productoId: producto.id, fecha: { gte: inicio } },
    select: { fecha: true, cantidad: true, factorPresentacion: true },
  });

  const diario = new Array(VENTANA_DIAS).fill(0);
  for (const v of ventas) {
    const idx = Math.floor((v.fecha.getTime() - inicio.getTime()) / DIA_MS);
    if (idx >= 0 && idx < VENTANA_DIAS) diario[idx] += v.cantidad * (v.factorPresentacion ?? 1);
  }
  const total = diario.reduce((a, b) => a + b, 0);
  if (total === 0) return { demandaPredicha: 0, nivelConfianza: 0.35, metodo: 'demo-estacional' };

  const promedio = total / VENTANA_DIAS;
  const porDow = Array.from({ length: 7 }, () => ({ s: 0, n: 0 }));
  diario.forEach((u, i) => {
    const dow = new Date(inicio.getTime() + i * DIA_MS).getDay();
    porDow[dow].s += u;
    porDow[dow].n += 1;
  });
  const factorDow = porDow.map(({ s, n }) => clamp((s + promedio * 2) / (n + 2) / promedio, 0.4, 2));

  let nivel = promedio;
  const residuos = [];
  diario.forEach((u, i) => {
    const dow = new Date(inicio.getTime() + i * DIA_MS).getDay();
    const des = u / factorDow[dow];
    residuos.push(des - nivel);
    nivel = 0.15 * des + 0.85 * nivel;
  });

  const ult21 = diario.slice(-21).reduce((a, b) => a + b, 0) / 21;
  const prev42 = diario.slice(-63, -21).reduce((a, b) => a + b, 0) / 42 || ult21;
  const ratio = clamp(prev42 > 0 ? ult21 / prev42 : 1, 0.7, 1.4);
  const h = Number(horizonteDias) || 7;
  const tendencia = 1 + (ratio - 1) * Math.min(1, h / 30) * 0.5;

  let demanda = 0;
  for (let d = 1; d <= h; d++) {
    demanda += nivel * factorDow[new Date(hoy.getTime() + d * DIA_MS).getDay()] * tendencia;
  }

  const media = residuos.reduce((a, b) => a + Math.abs(b), 0) / residuos.length;
  const cv = promedio > 0 ? media / promedio : 1;
  const diasConVenta = diario.filter((u) => u > 0).length;
  let confianza = clamp(0.93 - cv * 0.35, 0.42, 0.9);
  if (diasConVenta < 20) confianza = Math.min(confianza, 0.5);

  return {
    demandaPredicha: Math.round(demanda),
    nivelConfianza: Math.round(confianza * 100) / 100,
    metodo: 'demo-estacional',
  };
};

const health = async () => ({ ok: true, modo: 'demo' });
const request = async () => ({ ok: true });

module.exports = { predict, health, request };
