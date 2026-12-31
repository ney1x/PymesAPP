const test = require('node:test');
const assert = require('node:assert/strict');
const { masParecidos } = require('./similitud');

const v = (...n) => Float32Array.from(n);
const fragmentos = [
  { id: 'lejos', vector: v(0, 1) },
  { id: 'medio', vector: v(0.6, 0.8) },
  { id: 'igual', vector: v(1, 0) },
];
const ids = (r) => r.map((f) => f.id);

test('ordena por similitud coseno y entrega el puntaje, no el vector', () => {
  const r = masParecidos(v(1, 0), fragmentos, { cantidad: 4, umbral: 0 });
  assert.deepEqual(ids(r), ['igual', 'medio', 'lejos']);
  assert.ok(Math.abs(r[1].puntaje - 0.6) < 1e-6);
  assert.equal('vector' in r[0], false);
});

test('limita la cantidad y descarta lo que no llega al umbral', () => {
  assert.deepEqual(ids(masParecidos(v(1, 0), fragmentos, { cantidad: 1, umbral: 0 })), ['igual']);
  assert.deepEqual(ids(masParecidos(v(1, 0), fragmentos, { cantidad: 4, umbral: 0.5 })), ['igual', 'medio']);
  assert.deepEqual(masParecidos(v(1, 0), [], { cantidad: 4, umbral: 0 }), []);
});

test('rechaza vectores de otra dimensión', () => {
  assert.throws(() => masParecidos(v(1, 0, 0), fragmentos, { cantidad: 4, umbral: 0 }), /dimensión/);
});
