const test = require('node:test');
const assert = require('node:assert/strict');
const { heuristicaDemanda } = require('./heuristica.util');

const HOY = new Date('2026-11-23T18:00:00Z');
const haceDias = (n) => new Date(HOY.getTime() - n * 24 * 60 * 60 * 1000);

test('promedia por días calendario, no por número de ventas', () => {
  // 5 ventas de 1 unidad por día durante 28 días = 140 unidades -> 5 por día
  const historico = [];
  for (let d = 1; d <= 28; d += 1) {
    for (let k = 0; k < 5; k += 1) historico.push({ fecha: haceDias(d), cantidad: 1 });
  }
  assert.equal(heuristicaDemanda(historico, 7, HOY).demandaPredicha, 35);
});

test('los días sin venta cuentan: venta cada 4 días', () => {
  const historico = [{ fecha: haceDias(45), cantidad: 3 }]; // ya se vendía antes de la ventana
  for (let d = 1; d <= 28; d += 4) historico.push({ fecha: haceDias(d), cantidad: 8 });
  // 7 ventas de 8 = 56 unidades en 28 días -> 2 por día -> 14 por semana
  assert.equal(heuristicaDemanda(historico, 7, HOY).demandaPredicha, 14);
});

test('ignora ventas fuera de la ventana de 28 días', () => {
  const historico = [
    { fecha: haceDias(60), cantidad: 1000 },
    { fecha: haceDias(10), cantidad: 28 },
  ];
  assert.equal(heuristicaDemanda(historico, 7, HOY).demandaPredicha, 7);
});

test('producto nuevo: divide entre los días que lleva, no entre 28', () => {
  const historico = [
    { fecha: haceDias(4), cantidad: 6 },
    { fecha: haceDias(2), cantidad: 6 },
  ];
  // 12 unidades en 4 días -> 3 por día -> 21 por semana
  assert.equal(heuristicaDemanda(historico, 7, HOY).demandaPredicha, 21);
});

test('sin historial devuelve 0', () => {
  assert.equal(heuristicaDemanda([], 7, HOY).demandaPredicha, 0);
});
