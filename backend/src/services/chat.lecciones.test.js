/**
 * Lecciones dentro del chat. Requiere la base con el seed, como
 * chat.service.pilot.test.js; las lecciones y Ollama son simulados.
 */
// Estas pruebas parten de las lecciones apagadas, diga lo que diga el .env local.
process.env.RAG_HABILITADO = 'false';
const test = require('node:test');
const assert = require('node:assert/strict');
const chat = require('./chat.service');

const USER = { id: 2, rol: 'COMERCIANTE' };

// `lecciones`: función que recibe la petición y devuelve el resultado del redactor.
async function conversar(lecciones, mensajes, llm) {
  const pedidos = [];
  const registradas = [];
  const registrarOriginal = chat.registrarPregunta;
  chat.registrarPregunta = async (texto) => { registradas.push(texto); throw new Error('sin base'); };
  chat.limpiarHistorial(USER.id);
  chat.lecciones = lecciones && { responder: async (p) => { pedidos.push(p); return lecciones(p); } };
  chat.llm = llm || { chat: async () => { throw new Error('sin Ollama'); } };
  try {
    const respuestas = [];
    for (const m of mensajes) respuestas.push(await chat.procesarMensaje(USER, m));
    return { respuestas, pedidos, registradas };
  } finally {
    chat.registrarPregunta = registrarOriginal;
    chat.lecciones = undefined;
    chat.llm = null;
    chat.limpiarHistorial(USER.id);
  }
}
const responde = (texto) => () => ({ estado: 'respondida', texto });

test('desactivado por defecto: indica la pantalla si la conoce y, si no, lo admite', async () => {
  assert.equal(chat._lecciones(), null);
  const { respuestas } = await conversar(null, ['¿Cómo invito a un vendedor?', '¿Cómo conecto Shopify?']);
  assert.match(respuestas[0], /«Equipo»/);
  assert.match(respuestas[1], /No logré identificar/);
});

test('una duda se responde con la lección y un dato no la consulta', async () => {
  const { respuestas, pedidos } = await conversar(responde('Entra en Ventas.'), ['¿Cómo registro una venta?', '¿Cómo van mis ventas?']);
  assert.equal(respuestas[0], 'Entra en Ventas.');
  assert.equal(pedidos.length, 1);
  assert.notEqual(respuestas[1], 'Entra en Ventas.');
});

test('una pregunta mixta entrega la cifra de la plantilla y luego la explicación', async () => {
  const [solo] = (await conversar(null, ['¿Cuánto vendí hoy?'])).respuestas;
  const { respuestas, pedidos } = await conversar(responde('No se puede anular.'), ['¿Cuánto vendí hoy y cómo anulo una venta?']);
  assert.equal(respuestas[0], `${solo}\n\nNo se puede anular.`);
  assert.equal(pedidos[0].duda, 'cómo anulo una venta?');
});

test('si en una mixta no hay lección o falla, el dato se entrega igual', async () => {
  const [solo] = (await conversar(null, ['¿Cuánto vendí hoy?'])).respuestas;
  for (const estado of ['sin_leccion', 'fallo']) {
    const { respuestas } = await conversar(() => ({ estado }), ['¿Cuánto vendí hoy y cómo anulo una venta?']);
    assert.ok(respuestas[0].startsWith(solo));
  }
});

test('sin lección relevante lo admite; si falla, responde como antes', async () => {
  const sin = await conversar(() => ({ estado: 'sin_leccion' }), ['¿Cómo conecto Shopify?']);
  assert.match(sin.respuestas[0], /^Todavía no sé/);
  const fallo = await conversar(() => ({ estado: 'fallo' }), ['¿Cómo conecto Shopify?']);
  assert.match(fallo.respuestas[0], /No logré identificar/);
});

test('el seguimiento recibe solo el último intercambio, y un dato en medio lo corta', async () => {
  const { pedidos } = await conversar(responde('Así.'), ['¿Cómo anulo?', '¿Y si me equivoco?', '¿Cuánto vendí hoy?', '¿Cómo invito?']);
  assert.equal(pedidos[0].anterior, undefined);
  assert.deepEqual(pedidos[1].anterior, { duda: '¿Cómo anulo?', respuesta: 'Así.' });
  assert.equal(pedidos[1].seguimiento, true);
  assert.equal(pedidos[2].anterior, undefined);
});

test('lo que nadie supo resolver se intenta con las lecciones, después de las herramientas', async () => {
  const orden = [];
  const { respuestas } = await conversar(
    () => { orden.push('lecciones'); return { estado: 'respondida', texto: 'La app no maneja fiado.' }; },
    ['Me pagaron por Nequi'],
    { chat: async () => { orden.push('herramientas'); return { content: '', toolCalls: [] }; } },
  );
  assert.deepEqual(orden, ['herramientas', 'lecciones']);
  assert.equal(respuestas[0], 'La app no maneja fiado.');
  const sin = await conversar(() => ({ estado: 'sin_leccion' }), ['blablabla zzz']);
  assert.match(sin.respuestas[0], /No logré identificar/);
});

test('si no hay lección para una acción, queda la pantalla donde se hace', async () => {
  const sin = () => ({ estado: 'sin_leccion' });
  const llm = { chat: async () => ({ content: '', toolCalls: [] }) };
  const { respuestas } = await conversar(sin, ['se vencieron tres yogures'], llm);
  assert.match(respuestas[0], /«Inventario»/);
});

test('registra solo lo que no tiene lección, y un fallo al registrar no afecta al chat', async () => {
  const sin = () => ({ estado: 'sin_leccion' });
  const casos = [
    [sin, ['¿Cómo conecto Shopify?'], ['¿Cómo conecto Shopify?']],
    [sin, ['¿Cuánto vendí hoy y cómo conecto Shopify?'], ['cómo conecto Shopify?']],
    [sin, ['blablabla zzz'], ['blablabla zzz']],
    [() => ({ estado: 'fallo' }), ['¿Cómo conecto Shopify?'], []],
    [responde('Así.'), ['¿Cómo anulo?', '¿Cuánto vendí hoy?'], []],
    [null, ['¿Cómo conecto Shopify?'], []],
  ];
  for (const [lecciones, mensajes, esperadas] of casos) {
    const { respuestas, registradas } = await conversar(lecciones, mensajes);
    assert.deepEqual(registradas, esperadas);
    assert.ok(respuestas.every((r) => !/^No pude obtener/.test(r)));
  }
});

test('un seguimiento se registra junto a la duda anterior para que se entienda', async () => {
  let n = 0;
  const { registradas } = await conversar(
    () => { n += 1; return n === 1 ? { estado: 'respondida', texto: 'Así.' } : { estado: 'sin_leccion' }; },
    ['¿Cómo anulo?', '¿Y si me equivoco?'],
  );
  assert.deepEqual(registradas, ['¿Cómo anulo? → ¿Y si me equivoco?']);
});

const TEMAS = () => ({
  estado: 'respondida', texto: 'Vuelto\nAsí.', relacionadas: [{ titulo: 'Agregar un producto nuevo', texto: 'Agregar\nAsá.' }, { titulo: 'Caja', texto: 'Caja\nAcá.' }],
});
const botones = (r) => (r.opciones || []).map((o) => o.texto);

test('ofrece otros temas, y elegir uno lo muestra sin buscar de nuevo ni empezar otra acción', async () => {
  const { respuestas: [primera, segunda, tercera], pedidos } = await conversar(
    TEMAS, ['¿Cómo doy el vuelto?', 'Agregar un producto nuevo', 'Caja'],
  );
  assert.equal(primera.respuesta, 'Vuelto\nAsí.');
  assert.deepEqual(botones(primera), ['Agregar un producto nuevo', 'Caja', 'No es lo que busco']);
  assert.equal(segunda.respuesta, 'Agregar\nAsá.');
  assert.deepEqual(botones(segunda), ['Caja', 'No es lo que busco']);
  assert.equal(tercera.respuesta, 'Caja\nAcá.');
  assert.equal(pedidos.length, 1);
});

test('"No es lo que busco" registra la duda original; los botones valen solo para la última respuesta', async () => {
  const no = await conversar(TEMAS, ['¿Cómo doy el vuelto?', 'No es lo que busco']);
  assert.deepEqual(no.registradas, ['¿Cómo doy el vuelto?']);
  assert.match(no.respuestas[1], /^Todavía no sé/);
  const viejo = await conversar(TEMAS, ['¿Cómo doy el vuelto?', '¿Cuánto vendí hoy?', 'Agregar un producto nuevo']);
  assert.match(viejo.respuestas[2].respuesta, /Vamos a crear un producto/);
});

test('una duda a mitad de crear un producto se responde y conserva los botones de ese proceso', async () => {
  const { respuestas } = await conversar(TEMAS, ['crear producto', '¿Cómo doy el vuelto?', 'Cancelar']);
  assert.match(respuestas[1].respuesta, /^Vuelto\nAsí\.[\s\S]*Seguimos con el producto/);
  assert.ok(!botones(respuestas[1]).includes('Caja'));
  assert.match(respuestas[2].respuesta, /Cancelado/);
});

test.after(() => require('../lib/prisma').$disconnect());
