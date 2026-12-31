const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const { obtenerIndexador } = require('../lib/rag/indexador');

const ESTADOS = ['BORRADOR', 'PUBLICADA'];
const TITULO_MAXIMO = 200;

// Devuelve la lección completa y ya validada; el resto de campos se ignora.
function validar({ titulo, contenido, estado }) {
  if (typeof titulo !== 'string' || !titulo.trim()) throw new ApiError(400, 'El título es obligatorio');
  if (titulo.trim().length > TITULO_MAXIMO) throw new ApiError(400, `El título admite hasta ${TITULO_MAXIMO} caracteres`);
  if (typeof contenido !== 'string') throw new ApiError(400, 'El contenido debe ser texto');
  if (!ESTADOS.includes(estado)) throw new ApiError(400, 'Estado inválido');
  if (estado === 'PUBLICADA' && !contenido.trim()) throw new ApiError(400, 'Una lección publicada necesita contenido');
  return { titulo: titulo.trim(), contenido, estado };
}

/**
 * Lecciones del asistente. Son globales: quien exponga estas funciones debe exigir
 * el rol ADMIN global.
 */
function crearLecciones({ db = prisma, alCambiar = () => obtenerIndexador().despertar() } = {}) {
  async function existente(tx, id) {
    const leccion = await tx.leccion.findUnique({ where: { id } });
    if (!leccion) throw new ApiError(404, 'Lección no encontrada');
    return leccion;
  }

  async function listar() {
    const lecciones = await db.leccion.findMany({
      select: {
        id: true, titulo: true, contenido: true, estado: true, indiceEstado: true, indiceError: true, updatedAt: true,
        _count: { select: { fragmentos: true } },
      },
      orderBy: { titulo: 'asc' },
    });
    return lecciones.map(({ _count, ...l }) => ({ ...l, fragmentos: _count.fragmentos }));
  }

  async function crear({ titulo, contenido = '', estado = 'BORRADOR' }) {
    const leccion = await db.leccion.create({ data: validar({ titulo, contenido, estado }) });
    alCambiar();
    return leccion;
  }

  async function actualizar(id, cambios) {
    const leccion = await db.$transaction(async (tx) => {
      // Bloquea la fila: una edición simultánea no debe reponer el estado que leyó antes.
      await tx.$queryRaw`SELECT id FROM leccion WHERE id = ${id} FOR UPDATE`;
      const actual = await existente(tx, id);
      const { titulo = actual.titulo, contenido = actual.contenido, estado = actual.estado } = cambios;
      const guardada = await tx.leccion.update({
        where: { id },
        data: {
          ...validar({ titulo, contenido, estado }),
          version: { increment: 1 },
          indiceEstado: 'PENDIENTE',
          indiceIntentos: 0,
          indiceReintento: null,
          indiceError: null,
        },
      });
      // Retirar una lección tiene efecto ya, aunque el indexador esté parado.
      if (guardada.estado === 'BORRADOR') await tx.leccion_fragmento.deleteMany({ where: { leccionId: id } });
      return guardada;
    });
    alCambiar();
    return leccion;
  }

  async function eliminar(id) {
    await existente(db, id);
    await db.leccion.delete({ where: { id } });
    alCambiar();
  }

  return { listar, crear, actualizar, eliminar };
}

module.exports = { ...crearLecciones(), crearLecciones };
