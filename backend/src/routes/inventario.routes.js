const inventarioService = require('../services/inventario.service');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middlewares/validate.middleware');
const { body, param, query } = require('express-validator');
const { authenticate } = require('../middlewares/auth.middleware');
const { Router } = require('express');

const router = Router();
router.use(authenticate);

router.get(
  '/',
  validate([
    query('alertas').optional().isIn(['true', 'false']),
    query('pymeId').optional().isInt(),
    query('sedeId').optional().isInt(),
  ]),
  asyncHandler(async (req, res) => {
    const inventarios = await inventarioService.list(req.user, req.query);
    res.json({ ok: true, inventarios });
  })
);

router.get(
  '/ajustes',
  validate([
    query('pymeId').isInt().withMessage('pymeId es requerido'),
    query('desde').optional().isISO8601(),
    query('hasta').optional().isISO8601(),
  ]),
  asyncHandler(async (req, res) => {
    const ajustes = await inventarioService.listAjustes(req.user, req.query);
    res.json({ ok: true, ajustes });
  })
);

router.post(
  '/ajustes',
  validate([
    body('productoId').isInt().withMessage('Producto inválido'),
    body('motivo').isIn(inventarioService.MOTIVOS_AJUSTE).withMessage('Motivo inválido'),
    body('cantidad').optional().isInt({ min: 1 }).withMessage('Cantidad inválida'),
    body('stockContado').optional().isInt({ min: 0 }).withMessage('Stock contado inválido'),
    body('nota').optional({ nullable: true }).isString(),
  ]),
  asyncHandler(async (req, res) => {
    const resultado = await inventarioService.crearAjuste(req.user, req.body);
    res.status(201).json({ ok: true, ...resultado });
  })
);

router.put(
  '/:id',
  validate([
    param('id').isInt().withMessage('ID inválido'),
    body('stockActual').optional().isInt({ min: 0 }).withMessage('Stock inválido'),
    body('stockAnterior').optional().isInt().withMessage('Stock anterior inválido'),
    body('stockMinimo').optional().isInt({ min: 0 }).withMessage('Stock mínimo inválido'),
    body('stockMaximo').optional().isInt({ min: 0 }).withMessage('Stock máximo inválido'),
    body('ubicacion').optional().isString(),
  ]),
  asyncHandler(async (req, res) => {
    const inventario = await inventarioService.update(req.params.id, req.user, req.body);
    res.json({ ok: true, inventario });
  })
);

module.exports = router;
