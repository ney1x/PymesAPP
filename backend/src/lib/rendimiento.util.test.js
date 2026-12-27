const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./rendimiento.util');
const { fechaLocal } = require('./stockDiario.util');

// Mediodía en Colombia (UTC-5) para que la fecha local sea inequívoca.
const dia = (f, hora = 12) => new Date(`${f}T${String(hora + 5).padStart(2, '0')}:00:00Z`);

test('fechaLocal usa la hora de Colombia', () => {
  assert.equal(fechaLocal(new Date('2026-11-24T03:00:00Z')), '2026-11-23'); // 10 p. m. del 23 en Colombia
  assert.equal(fechaLocal(new Date('2026-11-24T06:00:00Z')), '2026-11-24');
});

test('diasEntre y lunesDe', () => {
  assert.deepEqual(R.diasEntre('2026-11-28', '2026-12-01'), ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
  assert.equal(R.lunesDe('2026-11-29'), '2026-11-23'); // domingo -> lunes anterior
  assert.equal(R.lunesDe('2026-11-23'), '2026-11-23');
});

test('evaluarPronosticos: compara lo predicho con lo vendido en el horizonte', () => {
  const predicciones = [
    { productoId: 1, createdAt: dia('2026-11-01', 8), demandaPredicha: 70, horizonteDias: 7, metodo: 'auto_promedio_movil_28' },
    // misma fecha: se ignora (la app regenera tras cada venta)
    { productoId: 1, createdAt: dia('2026-11-01', 15), demandaPredicha: 999, horizonteDias: 7, metodo: 'auto_promedio_movil_28' },
    // horizonte aún abierto: no se evalúa
    { productoId: 1, createdAt: dia('2026-11-20'), demandaPredicha: 50, horizonteDias: 7, metodo: 'heuristica' },
  ];
  const ventas = [];
  for (let d = 1; d <= 7; d += 1) ventas.push({ productoId: 1, fecha: dia(`2026-11-0${d}`, 13), unidades: 10 });
  ventas.push({ productoId: 1, fecha: dia('2026-11-08', 13), unidades: 500 }); // fuera de la ventana

  const r = R.evaluarPronosticos({ predicciones, ventas, ahora: dia('2026-11-23') });
  assert.equal(r.resumen.evaluadas, 1);
  assert.equal(r.filas[0].real, 70);
  assert.equal(r.resumen.wapePct, 0);
  assert.equal(r.resumen.sesgoPct, 0);
});

test('evaluarPronosticos: WAPE y sesgo', () => {
  const predicciones = [
    { productoId: 1, createdAt: dia('2026-11-01'), demandaPredicha: 12, horizonteDias: 7 },
    { productoId: 2, createdAt: dia('2026-11-01'), demandaPredicha: 6, horizonteDias: 7 },
  ];
  const ventas = [
    { productoId: 1, fecha: dia('2026-11-02'), unidades: 10 },
    { productoId: 2, fecha: dia('2026-11-02'), unidades: 10 },
  ];
  const r = R.evaluarPronosticos({ predicciones, ventas, ahora: dia('2026-11-23') });
  // |12-10| + |6-10| = 6 sobre 20 reales -> 30 %; (2 - 4) / 20 -> -10 %
  assert.equal(r.resumen.wapePct, 30);
  assert.equal(r.resumen.sesgoPct, -10);
  assert.equal(r.porMetodo[0].metodo, 'sin_registro');
});

test('stockPorDia hereda el último registro y deja null antes del primero', () => {
  const stock = R.stockPorDia({
    registros: [
      { productoId: 1, fecha: '2026-11-02', stock: 5 },
      { productoId: 1, fecha: '2026-11-04', stock: 0 },
    ],
    productoIds: [1],
    desde: '2026-11-01',
    hasta: '2026-11-05',
  });
  assert.deepEqual(stock.get(1).map((d) => d.stock), [null, 5, 5, 0, 0]);
});

test('indicadoresInventario: días sin stock, ventas perdidas estimadas y merma', () => {
  const stock = new Map([[1, [
    { fecha: '2026-11-01', stock: 10 },
    { fecha: '2026-11-02', stock: 4 },
    { fecha: '2026-11-03', stock: 0 },
    { fecha: '2026-11-04', stock: 0 },
  ]]]);
  const ventas = [
    { productoId: 1, fecha: dia('2026-11-01'), unidades: 6 },
    { productoId: 1, fecha: dia('2026-11-02'), unidades: 4 },
  ];
  const ajustes = [
    { productoId: 1, motivo: 'VENCIDO', cantidad: -2, costoUnitario: 1000 },
    { productoId: 1, motivo: 'ENTRADA', cantidad: 50, costoUnitario: 1000 }, // no es merma
  ];
  const r = R.indicadoresInventario({ productos: [{ id: 1, nombre: 'Leche', precioBase: 4300 }], stock, ventas, ajustes });
  const p = r.porProducto[0];
  assert.equal(p.diasSinStock, 2);
  assert.equal(p.ventaDiariaPromedio, 5); // 10 unidades en 2 días con stock
  assert.equal(p.ventasPerdidasUnid, 10); // 2 días × 5
  assert.equal(p.ventasPerdidasValor, 43000);
  assert.equal(p.mermaUnid, 2);
  assert.equal(p.mermaCosto, 2000);
  assert.equal(r.resumen.pctDiasSinStock, 50);
});

test('resumenSemanal agrupa de lunes a domingo y resta merma y gastos', () => {
  const semanas = R.resumenSemanal({
    ventas: [
      { fecha: dia('2026-11-23'), total: 10000, costo: 7000 },
      { fecha: dia('2026-11-30'), total: 5000, costo: 4000 },
    ],
    gastos: [{ fecha: dia('2026-11-24'), monto: 1000 }],
    ajustes: [{ fecha: dia('2026-11-25'), motivo: 'DANADO', cantidad: -1, costoUnitario: 500 }],
    stock: new Map(),
    desde: '2026-11-23',
    hasta: '2026-11-30',
  });
  assert.equal(semanas.length, 2);
  assert.deepEqual(
    { semana: semanas[0].semana, utilidad: semanas[0].utilidad, merma: semanas[0].merma },
    { semana: '2026-11-23', utilidad: 1500, merma: 500 },
  );
  assert.equal(semanas[1].ingresos, 5000);
});
