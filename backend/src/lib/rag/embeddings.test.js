const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEmbeddings, aBuffer, desdeBuffer } = require('./embeddings');

const fetchOriginal = global.fetch;
test.afterEach(() => { global.fetch = fetchOriginal; });

const punto = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const simular = (responder) => {
  const cuerpos = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    cuerpos.push({ url, ...body });
    return { ok: true, json: async () => responder(body) };
  };
  return cuerpos;
};
const ollama = (modelo = 'qwen3-embedding:0.6b') =>
  crearEmbeddings({ proveedor: 'ollama', url: 'http://ollama:11434/v1/', modelo });

test('lecciones y preguntas usan el mismo modelo; solo la pregunta lleva instrucción', async () => {
  const cuerpos = simular(({ input }) => ({ data: input.map((_, index) => ({ index, embedding: [3, 4] })) }));
  const e = ollama();
  await e.embed(['lección']);
  await e.embed(['pregunta'], 'consulta');
  assert.equal(cuerpos[0].url, 'http://ollama:11434/v1/embeddings');
  assert.equal(cuerpos[0].model, cuerpos[1].model);
  assert.deepEqual(cuerpos[0].input, ['lección']);
  assert.match(cuerpos[1].input[0], /^Instruct: .+\nQuery: ?pregunta$/);
});

test('bge-m3 no lleva instrucción', async () => {
  const cuerpos = simular(({ input }) => ({ data: input.map((_, index) => ({ index, embedding: [1] })) }));
  await ollama('bge-m3').embed(['pregunta'], 'consulta');
  assert.deepEqual(cuerpos[0].input, ['pregunta']);
});

test('normaliza, respeta el orden por index y divide en lotes', async () => {
  const cuerpos = simular(({ input }) => ({
    data: input.map((t, index) => ({ index, embedding: [Number(t), 1] })).reverse(),
  }));
  const vectores = await ollama().embed(Array.from({ length: 20 }, (_, i) => String(i)));
  assert.equal(cuerpos.length, 2);
  vectores.forEach((v, i) => {
    assert.ok(Math.abs(punto(v, v) - 1) < 1e-6);
    assert.ok(Math.abs(v[0] / v[1] - i) < 1e-4);
  });
});

test('rechaza respuestas incompletas o inválidas', async () => {
  for (const data of [[], [{ index: 0, embedding: [0, 0] }], [{ index: 0, embedding: [1, null] }], [{ index: 0, embedding: [] }]]) {
    simular(() => ({ data }));
    await assert.rejects(ollama().embed(['x']), /embedding/i);
  }
});

test('informa el error de Ollama', async () => {
  global.fetch = async () => ({ ok: false, status: 404, text: async () => 'model not found' });
  await assert.rejects(ollama().embed(['x']), /404: model not found/);
});

test('sin textos no llama a Ollama', async () => {
  global.fetch = async () => assert.fail('no debía llamar');
  assert.deepEqual(await ollama().embed([]), []);
});

test('el simulado es estable, no usa red y acerca textos parecidos', async () => {
  global.fetch = async () => assert.fail('no debía llamar');
  const e = crearEmbeddings({ proveedor: 'simulado', modelo: 'qwen3-embedding:0.6b' });
  assert.equal(e.modelo, 'simulado');
  const [a, igual, cerca, lejos] = await e.embed(['anular una factura', 'Anular una FACTURA', 'cómo anular factura', 'invitar vendedor']);
  assert.deepEqual(a, igual);
  assert.ok(punto(a, cerca) > punto(a, lejos));
});

test('un proveedor desconocido falla', () => {
  assert.throws(() => crearEmbeddings({ proveedor: 'otro' }), /no soportado/);
});

test('el vector sobrevive al paso por la base', () => {
  const v = Float32Array.from([0.1, -0.5, 1]);
  const desplazado = Buffer.concat([Buffer.from([9]), aBuffer(v)]).subarray(1);
  assert.deepEqual(desdeBuffer(desplazado), v);
});

test('una pregunta cancelada interrumpe la llamada a Ollama', async () => {
  global.fetch = async (_url, { signal }) => { signal.throwIfAborted(); };
  const cancelado = AbortSignal.abort(new Error('cliente desconectado'));
  await assert.rejects(ollama().embed(['x'], 'consulta', cancelado), /cliente desconectado/);
});
