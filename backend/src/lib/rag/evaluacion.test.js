const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { leerCarpeta, evaluar } = require('./evaluacion');
const { crearEmbeddings } = require('./embeddings');

const simulado = crearEmbeddings({ proveedor: 'simulado' });
const lecciones = [
  { clave: 'facturas', titulo: 'Facturas', contenido: '## Anular\nanular factura' },
  { clave: 'equipo', titulo: 'Equipo', contenido: '## Invitar\ninvitar vendedores' },
];

function carpeta(archivos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lecciones-'));
  for (const [nombre, texto] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, nombre), texto);
  return dir;
}

test('mide aciertos, exige todas las lecciones y separa las preguntas sin respuesta', async () => {
  const r = await evaluar({
    lecciones,
    embeddings: simulado,
    preguntas: [
      { pregunta: 'anular factura', lecciones: ['facturas'] },
      { pregunta: 'anular factura', lecciones: ['equipo'] },
      { pregunta: 'anular factura invitar vendedores', lecciones: ['facturas', 'equipo'] },
      { pregunta: 'receta pizza', lecciones: [] },
    ],
    cantidad: 1,
  });
  assert.equal(r.total, 3);
  assert.equal(r.aciertos, 1, 'con un solo fragmento la pregunta doble no cuenta');
  assert.equal(r.fallos.length, 2);
  assert.deepEqual(r.fallos[0].obtenidas, ['facturas']);
});

test('sugiere un umbral que separa lo que tiene lección de lo que no', async () => {
  const r = await evaluar({
    lecciones,
    embeddings: simulado,
    preguntas: [
      { pregunta: 'anular factura', lecciones: ['facturas'] },
      { pregunta: 'invitar vendedores', lecciones: ['equipo'] },
      { pregunta: 'receta pizza', lecciones: [] },
    ],
  });
  assert.equal(r.umbral.respondidas, 2);
  assert.equal(r.umbral.rechazadas, 1);
  assert.ok(r.umbral.valor > 0 && r.umbral.valor < 1);
});

test('lee las lecciones y rechaza una pregunta con una lección inexistente', () => {
  const bien = leerCarpeta(carpeta({
    'a.md': '# Título A\r\n\r\n## Uno\r\ntexto', 'preguntas.json': '[{"pregunta":"¿?","lecciones":["a"]}]',
  }));
  assert.deepEqual(bien.lecciones, [{ clave: 'a', titulo: 'Título A', contenido: '## Uno\ntexto' }]);
  assert.throws(() => leerCarpeta(carpeta({ 'a.md': '# A\nx', 'preguntas.json': '[{"pregunta":"¿?","lecciones":["b"]}]' })), /"b"/);
  assert.throws(() => leerCarpeta(carpeta({ 'a.md': 'sin título', 'preguntas.json': '[]' })), /a\.md/);
});
