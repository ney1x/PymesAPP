const { createHash } = require('node:crypto');
const prisma = require('../prisma');
const { fragmentar, VERSION } = require('./fragmentar');
const { obtenerEmbeddings, aBuffer } = require('./embeddings');

const REVISION_MS = 30_000;
const ESPERA_BASE_MS = 30_000;
const ESPERA_MAXIMA_MS = 60 * 60_000;

const sha256 = (texto) => createHash('sha256').update(texto).digest('hex');

function crearIndexador({ db = prisma, embeddings = obtenerEmbeddings(), ahora = () => new Date() } = {}) {
  const { modelo, embed } = embeddings;
  const firma = `${modelo}|f${VERSION}`;

  const pendientes = () => db.leccion.findMany({
    where: {
      estado: 'PUBLICADA',
      AND: [
        { OR: [{ indiceEstado: { not: 'LISTO' } }, { indiceFirma: { not: firma } }] },
        { OR: [{ indiceReintento: null }, { indiceReintento: { lte: ahora() } }] },
      ],
    },
    orderBy: { id: 'asc' },
  });

  async function indexar(leccion) {
    const textos = fragmentar(leccion.titulo, leccion.contenido);
    const hashes = textos.map(sha256);
    const guardados = await db.fragmento.findMany({ where: { modelo, hash: { in: hashes } }, select: { hash: true } });
    const conocidos = new Set(guardados.map((f) => f.hash));
    const nuevos = textos.filter((_, i) => !conocidos.has(hashes[i]));
    const vectores = await embed(nuevos);

    await db.$transaction(async (tx) => {
      // Reclama la fila antes de escribir. Si la lección se editó o se retiró
      // mientras se calculaba, este resultado ya no vale y se descarta.
      const { count } = await tx.leccion.updateMany({
        where: { id: leccion.id, version: leccion.version, estado: 'PUBLICADA' },
        data: {
          indiceEstado: 'LISTO', indiceFirma: firma, indiceIntentos: 0, indiceReintento: null, indiceError: null,
          updatedAt: leccion.updatedAt,
        },
      });
      if (!count) return;
      await tx.fragmento.createMany({
        skipDuplicates: true,
        data: nuevos.map((texto, i) => ({
          hash: sha256(texto), modelo, texto, dimension: vectores[i].length, vector: aBuffer(vectores[i]),
        })),
      });
      const filas = await tx.fragmento.findMany({ where: { modelo, hash: { in: hashes } }, select: { id: true, hash: true } });
      const ids = new Map(filas.map((f) => [f.hash, f.id]));
      await tx.leccion_fragmento.deleteMany({ where: { leccionId: leccion.id } });
      await tx.leccion_fragmento.createMany({
        data: hashes.map((h, orden) => ({ leccionId: leccion.id, fragmentoId: ids.get(h), orden })),
      });
    });
  }

  async function anotarFallo(leccion, err) {
    console.error(`[rag] No se pudo indexar la lección ${leccion.id}:`, err.message);
    const espera = Math.min(ESPERA_BASE_MS * 2 ** leccion.indiceIntentos, ESPERA_MAXIMA_MS);
    await db.leccion.updateMany({
      where: { id: leccion.id, version: leccion.version },
      data: {
        indiceEstado: 'ERROR',
        indiceIntentos: leccion.indiceIntentos + 1,
        indiceReintento: new Date(ahora().getTime() + espera),
        indiceError: String(err.message).slice(0, 500),
        updatedAt: leccion.updatedAt,
      },
    });
  }

  // Vuelve a consultar hasta que no quede ninguna: así recoge las que se editaron
  // durante el cálculo. Si todas fallan, para: seguirá la próxima revisión.
  async function pasada() {
    let avanzo;
    do {
      avanzo = false;
      for (const leccion of await pendientes()) {
        try {
          await indexar(leccion);
          avanzo = true;
        } catch (err) {
          await anotarFallo(leccion, err);
        }
      }
    } while (avanzo);
    await db.fragmento.deleteMany({ where: { lecciones: { none: {} } } });
  }

  // Una sola pasada a la vez por proceso; un aviso durante la pasada pide otra. Con
  // varios procesos los datos no se corrompen, pero puede haber fallos pasajeros que
  // el reintento corrige; si se escala el backend, conviene un bloqueo en la base.
  let enCurso = null;
  let repetir = false;
  function procesarPendientes() {
    if (enCurso) {
      repetir = true;
      return enCurso;
    }
    enCurso = (async () => {
      do {
        repetir = false;
        await pasada();
      } while (repetir);
    })().finally(() => { enCurso = null; });
    return enCurso;
  }

  const despertar = () => {
    procesarPendientes().catch((err) => console.error('[rag] Falló el indexado:', err.message));
  };

  // La revisión periódica atiende los reintentos y lo que quedó a medias al reiniciar.
  function arrancar() {
    despertar();
    return setInterval(despertar, REVISION_MS).unref();
  }

  return { procesarPendientes, despertar, arrancar };
}

let compartido;
const obtenerIndexador = () => (compartido ??= crearIndexador());

module.exports = { crearIndexador, obtenerIndexador };
