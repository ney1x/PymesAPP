const test = require('node:test');
const assert = require('node:assert/strict');
const { fragmentar } = require('./fragmentar');

test('cada sección es un fragmento con su encabezado', () => {
  assert.deepEqual(fragmentar('Facturas', '## Crear\nPaso uno.\n\n## Anular\nPaso dos.'), [
    '## Crear\nPaso uno.',
    '## Anular\nPaso dos.',
  ]);
});

test('el texto sin encabezado usa el título de la lección', () => {
  assert.deepEqual(fragmentar('Anular una factura', 'Entra en Ventas.\n## Después\nRevisa el stock.'), [
    '# Anular una factura\nEntra en Ventas.',
    '## Después\nRevisa el stock.',
  ]);
});

test('un encabezado sin texto se une a la sección siguiente', () => {
  assert.deepEqual(fragmentar('T', '## Devoluciones\n### Paso 1\nBusca la factura.'), [
    '## Devoluciones\n### Paso 1\nBusca la factura.',
  ]);
});

test('la misma sección produce el mismo fragmento en dos lecciones', () => {
  const comun = '## Permisos\nSolo el dueño puede hacerlo.';
  const [, a] = fragmentar('A', `## Uno\nx\n${comun}`);
  const [b] = fragmentar('B', `${comun}\r\n\r\n## Dos\ny`);
  assert.equal(a, b);
});

test('una sección larga se divide por frases, repite el encabezado y solapa', () => {
  const frases = Array.from({ length: 40 }, (_, i) => `Esta es la frase número ${i} del texto.`);
  const trozos = fragmentar('T', `## Larga\n${frases.join(' ')}`, { maximo: 400, solape: 90 });
  assert.ok(trozos.length > 1);
  for (const t of trozos) {
    assert.ok(t.startsWith('## Larga\n'));
    assert.ok(t.length <= 400, `mide ${t.length}`);
  }
  for (const f of frases) assert.ok(trozos.some((t) => t.includes(f)), `falta "${f}"`);
  for (let i = 1; i < trozos.length; i += 1) {
    const primera = trozos[i].split('\n')[1].match(/^[^.]+\./)[0];
    assert.ok(trozos[i - 1].includes(primera), 'el inicio debe repetir el final del anterior');
  }
});

test('una frase sin cortes naturales también respeta el máximo', () => {
  const texto = Array.from({ length: 300 }, (_, i) => `x${i}`).join('');
  const trozos = fragmentar('T', texto, { maximo: 300, solape: 50 });
  assert.ok(trozos.every((t) => t.length <= 300));
  assert.equal(trozos.map((t) => t.replace('# T\n', '')).join(''), texto);
});

test('no repite secciones idénticas y sin texto no hay fragmentos', () => {
  assert.deepEqual(fragmentar('T', '## X\nigual\n## X\nigual'), ['## X\nigual']);
  assert.deepEqual(fragmentar('T', '  \n '), []);
});

test('las frases más largas que el solape también se solapan', () => {
  const frases = Array.from({ length: 12 }, (_, i) => `Frase ${i} ${`palabra${i} `.repeat(26)}fin.`);
  const trozos = fragmentar('T', `## L\n${frases.join(' ')}`);
  assert.ok(trozos.length > 1);
  for (let i = 1; i < trozos.length; i += 1) {
    const inicio = trozos[i].replace('## L\n', '').slice(0, 60);
    assert.ok(trozos[i - 1].includes(inicio), `el fragmento ${i} no repite el final del anterior`);
    assert.ok(trozos[i].length <= 1200);
  }
});

test('no se pierde un encabezado final sin texto ni uno desmedido', () => {
  assert.deepEqual(fragmentar('T', '## A\ntexto\n## Nunca borres el inventario'), [
    '## A\ntexto',
    '# T\n## Nunca borres el inventario',
  ]);
  const enorme = `## ${'encabezado '.repeat(7000)}`;
  const trozos = fragmentar('T', `${enorme}\ncuerpo final`);
  assert.ok(trozos.every((t) => t.length <= 1200));
  assert.ok(trozos.at(-1).endsWith('cuerpo final'));
});

test('un # dentro de un bloque de código no abre sección', () => {
  const texto = '## Consola\n```\n# comentario\nnpm start\n```';
  assert.deepEqual(fragmentar('T', texto), [texto]);
});

test('los emojis respetan el máximo sin partirse', () => {
  const trozos = fragmentar('T', '📦'.repeat(2000));
  assert.ok(trozos.every((t) => t.length <= 1200 && t.isWellFormed()));
});
