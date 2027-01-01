const chatService = require('../services/chat.service');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middlewares/auth.middleware');
const { chatLimiter } = require('../middlewares/rateLimit.middleware');
const ApiError = require('../utils/ApiError');
const { Router } = require('express');

// Una pregunta sobre el inventario cabe de sobra; un texto largo solo ocupa al modelo.
const MAX_MENSAJE = 500;

const router = Router();
router.use(authenticate);

router.post(
  '/',
  chatLimiter,
  asyncHandler(async (req, res) => {
    const requestStartedAt = Date.now();
    const { mensaje, pymeId } = req.body;
    if (!mensaje || typeof mensaje !== 'string') {
      throw new ApiError(400, 'Mensaje requerido');
    }
    if (mensaje.length > MAX_MENSAJE) {
      throw new ApiError(400, `El mensaje es muy largo: máximo ${MAX_MENSAJE} caracteres.`);
    }

    // Si el cliente cierra la conexion (timeout, navegador cerrado, retry
    // del usuario) el backend ya no debe seguir corriendo la llamada a
    // Ollama indefinidamente — se aborta de verdad hasta el fetch.
    // OJO: `req.on('close')` dispara apenas Node termina de LEER el body
    // del request (no cuando el cliente se desconecta) — con eso abortabamos
    // requests que iban perfectamente bien. `res.on('close')` es lo correcto:
    // dispara cuando la respuesta termina de enviarse O cuando la conexion
    // se corta antes de terminar; el flag `respondido` distingue ambos casos.
    const controller = new AbortController();
    let respondido = false;
    res.on('close', () => {
      if (!respondido) controller.abort(new Error('Cliente desconectado'));
    });

    // Solo preselecciona el negocio; los permisos los comprueba el servicio.
    const elegida = Number.isInteger(Number(pymeId)) && Number(pymeId) > 0 ? Number(pymeId) : undefined;
    const resultado = await chatService.procesarMensaje(req.user, mensaje, controller.signal, { pymeId: elegida });
    const { respuesta, opciones, productoCreado } = typeof resultado === 'string' ? { respuesta: resultado } : resultado;
    respondido = true;
    console.log(`[CHAT] response: ${Date.now() - requestStartedAt}ms`);
    res.json({
      ok: true,
      respuesta,
      ...(opciones?.length ? { opciones } : {}),
      ...(productoCreado ? { productoCreado } : {}),
    });
  })
);

router.delete(
  '/historial',
  asyncHandler(async (req, res) => {
    chatService.limpiarHistorial(req.user.id);
    res.json({ ok: true, mensaje: 'Historial limpiado' });
  })
);

module.exports = router;
