const { createHash } = require('node:crypto');
const env = require('../../config/env');

const TIEMPO_MAXIMO_MS = 120_000;
// En una pregunta hay una persona esperando.
const TIEMPO_CONSULTA_MS = 30_000;
const LOTE = 16;
const DIMENSION_SIMULADA = 256;

// Qwen3-Embedding espera una instrucción solo en la pregunta, nunca en el documento.
const INSTRUCCION_QWEN = 'Dada una duda sobre una app de inventario, encuentra las lecciones que la responden';

function normalizar(valores) {
  const norma = Math.sqrt((valores || []).reduce((s, x) => s + x * x, 0));
  if (!(norma > 0) || !Number.isFinite(norma) || !valores.every(Number.isFinite)) {
    throw new Error('Embedding inválido: vacío, nulo o con valores no numéricos');
  }
  return Float32Array.from(valores, (x) => x / norma);
}

async function pedirAOllama({ url, modelo, signal }, textos) {
  const resp = await fetch(`${url.replace(/\/+$/, '')}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo, input: textos }),
    signal,
  });
  if (!resp.ok) throw new Error(`Ollama error ${resp.status}: ${await resp.text()}`);
  const { data = [] } = await resp.json();
  const porIndice = new Map(data.map((d) => [d.index, d.embedding]));
  return textos.map((_, i) => {
    if (!porIndice.has(i)) throw new Error('Ollama no devolvió un embedding por cada texto');
    return normalizar(porIndice.get(i));
  });
}

// Para desarrollar sin Ollama: acerca textos que comparten palabras, no significados.
function simular(texto) {
  const v = new Array(DIMENSION_SIMULADA).fill(0);
  const palabras = texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || [texto];
  for (const p of palabras) v[createHash('sha256').update(p).digest().readUInt16LE(0) % DIMENSION_SIMULADA] += 1;
  return normalizar(v);
}

/**
 * Único punto que convierte texto en vector, para lecciones ('documento') y para
 * preguntas ('consulta'). Los vectores de modelos distintos no son comparables.
 */
function crearEmbeddings({ proveedor, url, modelo }) {
  if (proveedor === 'simulado') {
    return { modelo: 'simulado', embed: async (textos) => textos.map(simular) };
  }
  if (proveedor !== 'ollama') throw new Error(`Proveedor de embeddings no soportado: ${proveedor}`);
  return {
    modelo,
    async embed(textos, tipo = 'documento', cancelar) {
      const entrada = tipo === 'consulta' && modelo.startsWith('qwen3-embedding')
        ? textos.map((t) => `Instruct: ${INSTRUCCION_QWEN}\nQuery:${t}`)
        : textos;
      const vectores = [];
      for (let i = 0; i < entrada.length; i += LOTE) {
        const limite = AbortSignal.timeout(tipo === 'consulta' ? TIEMPO_CONSULTA_MS : TIEMPO_MAXIMO_MS);
        const signal = cancelar ? AbortSignal.any([limite, cancelar]) : limite;
        vectores.push(...await pedirAOllama({ url, modelo, signal }, entrada.slice(i, i + LOTE)));
      }
      return vectores;
    },
  };
}

let compartido;
function obtenerEmbeddings() {
  compartido ??= crearEmbeddings({
    proveedor: env.embeddingProvider, url: env.ollamaUrl, modelo: env.embeddingModel,
  });
  return compartido;
}

const aBuffer = (vector) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
// Copia los bytes: un Buffer puede empezar en una posición que Float32Array no admite.
const desdeBuffer = (buffer) => new Float32Array(Uint8Array.from(buffer).buffer);

module.exports = { crearEmbeddings, obtenerEmbeddings, aBuffer, desdeBuffer };
