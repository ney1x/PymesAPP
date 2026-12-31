const { Router } = require('express');
const { body, param } = require('express-validator');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middlewares/validate.middleware');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { createLLMProvider } = require('../lib/llm');
const { obtenerEmbeddings } = require('../lib/rag/embeddings');
const { crearBuscador } = require('../lib/rag/busqueda');
const { crearRedactor } = require('../lib/rag/respuesta');
const leccionesService = require('../services/lecciones.service');
const preguntasService = require('../services/preguntas.service');

const router = Router();
// Las lecciones son globales: solo el ADMIN de la app, no el dueño de una PYME.
router.use(authenticate, authorize('ADMIN'));

const idParam = validate([param('id').isInt().withMessage('ID inválido').toInt()]);

router.get('/', asyncHandler(async (_req, res) => {
  res.json({
    ok: true,
    lecciones: await leccionesService.listar(),
    configuracion: { habilitado: env.ragHabilitado, modelo: obtenerEmbeddings().modelo, umbral: env.ragUmbral },
  });
}));

router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ ok: true, leccion: await leccionesService.crear(req.body) });
}));

// Funciona aunque las lecciones estén desactivadas en el chat: sirve para decidir
// cuándo activarlas y con qué umbral.
router.post(
  '/probar',
  validate([body('pregunta').isString().trim().isLength({ min: 1, max: 500 }).withMessage('Escribe una pregunta de hasta 500 caracteres')]),
  asyncHandler(async (req, res) => {
    const { pregunta } = req.body;
    let fragmentos;
    try {
      fragmentos = (await crearBuscador().buscar(pregunta, { umbral: -1 }))
        .map((f) => ({ ...f, supera: f.puntaje >= env.ragUmbral }));
    } catch (err) {
      console.error('[rag] Falló la prueba de una pregunta:', err.message);
      throw new ApiError(503, 'No se pudo consultar el modelo de embeddings. Revisa que Ollama esté en marcha.');
    }
    const redactor = crearRedactor({ buscar: async () => fragmentos.filter((f) => f.supera), llm: createLLMProvider });
    res.json({ ok: true, fragmentos, respuesta: await redactor.responder({ duda: pregunta }) });
  })
);

router.get('/preguntas', asyncHandler(async (_req, res) => {
  res.json({ ok: true, preguntas: await preguntasService.listar() });
}));

router.delete('/preguntas/:id', idParam, asyncHandler(async (req, res) => {
  await preguntasService.descartar(req.params.id);
  res.json({ ok: true });
}));

router.put('/:id', idParam, asyncHandler(async (req, res) => {
  res.json({ ok: true, leccion: await leccionesService.actualizar(req.params.id, req.body) });
}));

router.delete('/:id', idParam, asyncHandler(async (req, res) => {
  await leccionesService.eliminar(req.params.id);
  res.json({ ok: true });
}));

module.exports = router;
