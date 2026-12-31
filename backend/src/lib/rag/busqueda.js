const prisma = require('../prisma');
const env = require('../../config/env');
const { obtenerEmbeddings, desdeBuffer } = require('./embeddings');
const { masParecidos } = require('./similitud');

const CANTIDAD = 4;

/**
 * Único acceso a la búsqueda de lecciones. Compara contra todos los fragmentos en
 * memoria: exacto y suficiente para miles. Con decenas de miles, reemplazar solo
 * este archivo por una base vectorial.
 */
function crearBuscador({ db = prisma, embeddings = obtenerEmbeddings() } = {}) {
  async function buscar(pregunta, { cantidad = CANTIDAD, umbral = env.ragUmbral, signal } = {}) {
    const filas = await db.fragmento.findMany({
      where: { modelo: embeddings.modelo, lecciones: { some: { leccion: { estado: 'PUBLICADA' } } } },
      select: {
        id: true,
        texto: true,
        vector: true,
        lecciones: {
          where: { leccion: { estado: 'PUBLICADA' } },
          select: { leccion: { select: { id: true, titulo: true } } },
        },
      },
    });
    if (!filas.length) return [];
    const [consulta] = await embeddings.embed([pregunta], 'consulta', signal);
    const fragmentos = filas.map((f) => ({
      id: f.id, texto: f.texto, lecciones: f.lecciones.map((l) => l.leccion), vector: desdeBuffer(f.vector),
    }));
    return masParecidos(consulta, fragmentos, { cantidad, umbral });
  }

  return { buscar };
}

module.exports = { crearBuscador, CANTIDAD };
