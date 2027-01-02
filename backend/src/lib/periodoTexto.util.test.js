const test = require('node:test');
const assert = require('node:assert/strict');
const { detectarPeriodo, quitarPeriodo } = require('./periodoTexto.util');

// Miércoles 23/12/2026, 21:30 en Colombia = jueves 24 a las 02:30 UTC. Con la
// hora del servidor en UTC, "hoy" sería el 24 y daría cero ventas.
const AHORA = new Date('2026-12-24T02:30:00Z');
const rango = (texto) => {
  const p = detectarPeriodo(texto, AHORA);
  return p && [p.etiqueta, p.desde.toISOString(), p.hasta.toISOString()];
};

test('detectarPeriodo usa el calendario de Colombia, no el del servidor', () => {
  assert.deepEqual(rango('cuanto vendi hoy'), ['Hoy', '2026-12-23T05:00:00.000Z', AHORA.toISOString()]);
  assert.deepEqual(rango('cuanto vendi ayer'), ['Ayer', '2026-12-22T05:00:00.000Z', '2026-12-23T04:59:59.999Z']);
});

test('detectarPeriodo entiende dias, meses y años con nombre', () => {
  // AHORA es miércoles 23 de diciembre: "el miércoles" es el anterior, no hoy.
  assert.deepEqual(rango('cuanto vendi el lunes'), ['El lunes', '2026-12-21T05:00:00.000Z', '2026-12-22T04:59:59.999Z']);
  assert.deepEqual(rango('el miércoles'.normalize('NFD').replace(/[\u0300-\u036f]/g, '')), ['El miércoles', '2026-12-16T05:00:00.000Z', '2026-12-17T04:59:59.999Z']);
  assert.deepEqual(rango('el fin de semana'), ['El fin de semana', '2026-12-19T05:00:00.000Z', '2026-12-21T04:59:59.999Z']);
  assert.equal(quitarPeriodo('cerveza el fin de semana'), 'cerveza');
  assert.deepEqual(rango('antier'), ['Antier', '2026-12-21T05:00:00.000Z', '2026-12-22T04:59:59.999Z']);
  assert.deepEqual(rango('en octubre'), ['En octubre', '2026-10-01T05:00:00.000Z', '2026-11-01T04:59:59.999Z']);
  assert.deepEqual(rango('en diciembre'), ['En diciembre', '2026-12-01T05:00:00.000Z', AHORA.toISOString()]);
  assert.deepEqual(rango('en marzo de 2025'), ['En marzo de 2025', '2025-03-01T05:00:00.000Z', '2025-04-01T04:59:59.999Z']);
  assert.deepEqual(rango('en 2025'), ['En 2025', '2025-01-01T05:00:00.000Z', '2026-01-01T04:59:59.999Z']);
  assert.equal(detectarPeriodo('en 2030', AHORA), null);
  assert.equal(quitarPeriodo('cuanta leche vendi en octubre de 2026'), 'cuanta leche vendi');
  assert.equal(quitarPeriodo('galletas mayo'), 'galletas mayo');
});

test('detectarPeriodo distingue periodo en curso, anterior y ultimos N dias', () => {
  assert.deepEqual(rango('esta semana'), ['Esta semana', '2026-12-21T05:00:00.000Z', AHORA.toISOString()]);
  assert.deepEqual(rango('la semana pasada'), ['La semana pasada', '2026-12-14T05:00:00.000Z', '2026-12-21T04:59:59.999Z']);
  assert.deepEqual(rango('este mes'), ['Este mes', '2026-12-01T05:00:00.000Z', AHORA.toISOString()]);
  assert.deepEqual(rango('el mes pasado'), ['El mes pasado', '2026-11-01T05:00:00.000Z', '2026-12-01T04:59:59.999Z']);
  assert.equal(detectarPeriodo('en la ultima semana', AHORA).dias, 7);
  assert.equal(detectarPeriodo('en el ultimo mes', AHORA).dias, 30);
  assert.equal(detectarPeriodo('ultimos 15 dias', AHORA).dias, 15);
});

test('detectarPeriodo: el mes pasado cruza de año', () => {
  const p = detectarPeriodo('el mes pasado', new Date('2027-01-10T15:00:00Z'));
  assert.equal(p.desde.toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(p.hasta.toISOString(), '2027-01-01T04:59:59.999Z');
});

test('detectarPeriodo devuelve null si no hay periodo', () => {
  assert.equal(detectarPeriodo('cuanto vendi de arroz', AHORA), null);
});

test('quitarPeriodo quita solo las palabras de tiempo', () => {
  for (const texto of ['hoy', 'este mes', 'del mes', 'la semana pasada', 'los ultimos 15 dias', 'la proxima semana', 'manana']) {
    assert.equal(quitarPeriodo(texto), '', texto);
  }
  assert.equal(quitarPeriodo('arroz hoy'), 'arroz');
  assert.equal(quitarPeriodo('hoy de arroz'), 'de arroz');
  assert.equal(quitarPeriodo('gaseosa 1.5l en el ultimo mes'), 'gaseosa 1.5l');
  assert.equal(quitarPeriodo('protector de dia'), 'protector de dia');
  assert.equal(quitarPeriodo('mesa plastica'), 'mesa plastica');
});
