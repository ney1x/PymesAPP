const rendimientoService = require('../services/rendimiento.service');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middlewares/validate.middleware');
const { query, body } = require('express-validator');
const { authenticate } = require('../middlewares/auth.middleware');
const { Router } = require('express');

const router = Router();
router.use(authenticate);

router.get(
  '/',
  validate([
    query('pymeId').isInt().withMessage('Elige una PYME'),
    query('desde').optional().isISO8601().withMessage('desde debe ser fecha ISO'),
    query('hasta').optional().isISO8601().withMessage('hasta debe ser fecha ISO'),
    query('detalle').optional().isIn(['0', '1']),
  ]),
  asyncHandler(async (req, res) => {
    const data = await rendimientoService.get(req.user, req.query);
    res.json({ ok: true, data });
  })
);

router.post(
  '/piloto',
  validate([body('pymeId').isInt().withMessage('pymeId es requerido')]),
  asyncHandler(async (req, res) => {
    const data = await rendimientoService.iniciarPiloto(req.user, req.body);
    res.json({ ok: true, data });
  })
);

module.exports = router;
