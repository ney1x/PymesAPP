const test = require('node:test');
const assert = require('node:assert/strict');
const { crearLector, crearRedactor } = require('./respuesta');

const FRAGMENTO = { texto: '## Anular\nPulsa **Merma o ajuste**. Tarda 7 días y cuesta $5.000.', puntaje: 0.9, lecciones: [{ id: 1, titulo: 'V' }] };
function armar({ fragmentos = [FRAGMENTO], contesta = 'Pulsa **Merma o ajuste**.' } = {}) {
  const busquedas = [];
  const llamadas = [];
  const redactor = crearRedactor({
    buscar: async (texto, opciones) => {
      busquedas.push({ texto, opciones });
      if (fragmentos instanceof Error) throw fragmentos;
      return fragmentos;
    },
    llm: () => ({
      chat: async (messages, tools, signal) => {
        llamadas.push({ messages, tools, signal });
        if (contesta instanceof Error) throw contesta;
        return { content: contesta, toolCalls: [] };
      },
    }),
  });
  return { redactor, busquedas, llamadas };
}

test('redacta con los fragmentos encontrados, sin herramientas ni formato', async () => {
  const { redactor, llamadas } = armar();
  const signal = new AbortController().signal;
  const r = await redactor.responder({ duda: '¿Cómo anulo?', signal });
  assert.deepEqual(r, { estado: 'respondida', texto: 'Pulsa Merma o ajuste.' });
  assert.deepEqual(llamadas[0].tools, []);
  assert.equal(llamadas[0].signal, signal);
  assert.ok(llamadas[0].messages[0].content.includes(FRAGMENTO.texto));
  assert.equal(llamadas[0].messages.at(-1).content, '¿Cómo anulo?');
});

test('recibe solo el último intercambio y lo usa para buscar en un seguimiento', async () => {
  const { redactor, busquedas, llamadas } = armar();
  const anterior = { duda: '¿Cómo anulo?', respuesta: 'Así.' };
  await redactor.responder({ duda: '¿Y si me equivoco?', anterior, seguimiento: true });
  assert.match(busquedas[0].texto, /¿Cómo anulo\?[\s\S]*¿Y si me equivoco\?/);
  assert.deepEqual(llamadas[0].messages.slice(1).map((m) => m.content), ['¿Cómo anulo?', 'Así.', '¿Y si me equivoco?']);
  await redactor.responder({ duda: '¿Qué es el margen?', anterior });
  assert.equal(busquedas[1].texto, '¿Qué es el margen?');
});

test('sin lección relevante, o si el modelo dice que no alcanza, no inventa', async () => {
  const vacio = armar({ fragmentos: [] });
  assert.deepEqual(await vacio.redactor.responder({ duda: 'x' }), { estado: 'sin_leccion' });
  assert.equal(vacio.llamadas.length, 0);
  for (const contesta of ['SIN_RESPUESTA', 'SIN_RESPUESTA.', '<think>mmm</think>\nSIN_RESPUESTA']) {
    assert.deepEqual(await armar({ contesta }).redactor.responder({ duda: 'x' }), { estado: 'sin_leccion' });
  }
});

test('una cifra que no está en las lecciones descarta la redacción y entrega la lección', async () => {
  const literal = { estado: 'respondida', texto: 'Anular\nPulsa Merma o ajuste. Tarda 7 días y cuesta $5.000.' };
  assert.deepEqual(await armar({ contesta: 'Tienes 48 unidades.' }).redactor.responder({ duda: 'x' }), literal);
  for (const contesta of ['1. Pulsa el botón.\n2. Listo.', 'Son 7 días.', 'Cuesta $5000.', 'Escribiste 30.']) {
    const r = await armar({ contesta }).redactor.responder({ duda: 'tengo 30' });
    assert.equal(r.texto, contesta);
  }
});

test('si el modelo falla o no dice nada entrega la lección; si falla la búsqueda, no responde', async () => {
  for (const contesta of [new Error('caído'), '', '<think>solo pensó</think>']) {
    const r = await armar({ contesta }).redactor.responder({ duda: 'x' });
    assert.match(r.texto, /^Anular\nPulsa Merma/);
  }
  assert.deepEqual(await armar({ fragmentos: new Error('caído') }).redactor.responder({ duda: 'x' }), { estado: 'fallo' });
});

const frag = (titulo, puntaje) => ({ texto: `## ${titulo}\nTexto de **${titulo}**.`, puntaje, lecciones: [] });
const leer = (fragmentos, opciones) => crearLector({ buscar: async () => fragmentos, seguro: 0.65 }).responder({ duda: 'x', ...opciones });

test('sin modelo entrega la mejor lección tal cual y ofrece las demás por su título', async () => {
  const r = await leer([frag('Vuelto', 0.8), frag('Caja', 0.7), frag('Vuelto', 0.6), frag('Granel', 0.55)]);
  assert.equal(r.estado, 'respondida');
  assert.equal(r.texto, 'Vuelto\nTexto de Vuelto.');
  // Dos trozos de la misma sección son un solo botón, y el mostrado no se repite.
  assert.deepEqual(r.relacionadas, [
    { titulo: 'Caja', texto: 'Caja\nTexto de Caja.' }, { titulo: 'Granel', texto: 'Granel\nTexto de Granel.' },
  ]);
});

test('sin modelo avisa si el parecido es bajo, y no responde a algo que ni parecía una duda', async () => {
  assert.match((await leer([frag('Vuelto', 0.6)])).texto, /^Esto es lo más parecido[\s\S]*Texto de Vuelto/);
  assert.deepEqual(await leer([frag('Vuelto', 0.6)], { exigente: true }), { estado: 'sin_leccion' });
  assert.equal((await leer([frag('Vuelto', 0.65)], { exigente: true })).estado, 'respondida');
  assert.deepEqual(await leer([]), { estado: 'sin_leccion' });
});

test('sin modelo usa el encabezado más cercano al texto y busca un seguimiento con la duda anterior', async () => {
  const r = await leer([frag('A', 0.9), { texto: '# Ventas\n## Anular\nAsí.', puntaje: 0.8 }]);
  assert.equal(r.relacionadas[0].titulo, 'Anular');
  const buscado = [];
  const lector = crearLector({ buscar: async (t) => { buscado.push(t); return []; }, seguro: 0.65 });
  await lector.responder({ duda: '¿Y si no?', anterior: { duda: '¿Cómo anulo?' }, seguimiento: true });
  assert.equal(buscado[0], '¿Cómo anulo?\n¿Y si no?');
  const roto = crearLector({ buscar: async () => { throw new Error('caído'); }, seguro: 0.65 });
  assert.deepEqual(await roto.responder({ duda: 'x' }), { estado: 'fallo' });
});
