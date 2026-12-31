const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedactor } = require('./respuesta');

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
