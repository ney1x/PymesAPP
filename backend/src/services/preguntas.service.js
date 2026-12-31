const crypto = require('crypto');
const prisma = require('../lib/prisma');

const DIA_MS = 86_400_000;
const DIAS_GUARDADAS = 90;
const LARGO_MAXIMO = 500;

const esImporte = (numero) => /^\d{1,3}(?:[.,]\d{3})+$/.test(numero);
// Correos y números de siete cifras o más (teléfonos, documentos), salvo importes
// como 3.000.000. Un nombre escrito en la pregunta no se detecta.
const ocultarDatos = (texto) => texto
  .replace(/[^\s@¿¡(]+@[^\s@]+\.[^\s@?!,;)]+/g, '[correo]')
  .replace(/\+?\(?\d(?:[\s().-]*\d){6,}/g, (n) => (esImporte(n) ? n : '[teléfono]'));

const clave = (texto) => crypto.createHash('sha256')
  .update(texto.normalize('NFD').replace(/[^\p{L}\p{N}\s]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim())
  .digest('hex');

// Cuenta desde la última vez que alguien la hizo.
const purgar = () => prisma.pregunta_sin_respuesta.deleteMany({
  where: { ultimaVez: { lt: new Date(Date.now() - DIAS_GUARDADAS * DIA_MS) } },
});

/** Guarda una duda sin lección. No recibe quién la hizo: no debe quedar registrado. */
async function registrar(pregunta) {
  const texto = ocultarDatos(pregunta.trim()).slice(0, LARGO_MAXIMO);
  await prisma.pregunta_sin_respuesta.upsert({
    where: { clave: clave(texto) },
    create: { clave: clave(texto), texto },
    update: { veces: { increment: 1 }, ultimaVez: new Date() },
  });
}

async function listar() {
  await purgar();
  return prisma.pregunta_sin_respuesta.findMany({
    select: { id: true, texto: true, veces: true, createdAt: true, ultimaVez: true },
    orderBy: [{ veces: 'desc' }, { ultimaVez: 'desc' }],
    take: 200,
  });
}

const descartar = (id) => prisma.pregunta_sin_respuesta.delete({ where: { id } });

// Al arrancar y una vez al día, aunque nadie abra la pantalla.
function programarPurga() {
  const ejecutar = () => purgar().catch((err) => console.error('[rag] No se pudieron borrar las preguntas antiguas:', err.message));
  ejecutar();
  return setInterval(ejecutar, DIA_MS).unref();
}

module.exports = { registrar, listar, descartar, purgar, programarPurga };
