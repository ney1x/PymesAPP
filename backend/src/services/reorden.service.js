const prisma = require('../lib/prisma');
const mlClient = require('../lib/mlClient');
const { accesoWhere } = require('./acceso.util');
const { claveMotor, enParalelo } = require('../lib/motor.util');
const { factorDeProducto } = require('../lib/unidades.util');
const { ACTIVO } = require('../lib/productoActivo.util');

const DIAS_FORECAST_DEFAULT = 30;

// La demanda de los próximos 30 días casi no cambia en una hora, y calcularla es
// lo que tarda. El stock no se recuerda: siempre se usa el actual.
const VIGENCIA_MS = 60 * 60 * 1000;
const MAX_RECORDADAS = 20000;
const recordadas = new Map();

const predecirDemanda = (producto, diasForecast) => {
  const pedido = { ...claveMotor(producto), horizonteDias: diasForecast };
  const clave = JSON.stringify(pedido);
  const previa = recordadas.get(clave);
  if (previa && previa.vence > Date.now()) return previa.prediccion;

  if (recordadas.size >= MAX_RECORDADAS) recordadas.clear();
  const prediccion = mlClient.predict(pedido);
  recordadas.set(clave, { prediccion, vence: Date.now() + VIGENCIA_MS });
  // Un fallo no se recuerda, ni un producto sin historial: puede venderse ya mismo.
  prediccion.then(
    (p) => { if (p.metodo === 'sin_datos') recordadas.delete(clave); },
    () => recordadas.delete(clave)
  );
  return prediccion;
};

// Con el motor caído, cada consulta puede tardar 8 s en rendirse: tras unos
// fallos seguidos, el resto de la lista ya no se le pregunta. Si respondió, aunque
// sea con error (`status`), el problema es de ese producto y se sigue.
const FALLOS_MAXIMOS = 3;

/**
 * Punto de reorden y cantidad sugerida de compra, misma fórmula que
 * IA_INVENTARIO/src/inventario/reorder.py, pero alimentada por
 * mlClient.predict (que ya tiene el fallback LightGBM -> RandomForest
 * -> heurística -> sin_datos) en vez de llamar al motor directo.
 */
const analizarProducto = async (producto, diasForecast = DIAS_FORECAST_DEFAULT, motor = { fallos: 0 }) => {
  const stockActual = producto.inventario?.stockActual ?? 0;
  const leadTimeDias = producto.leadTimeDias ?? 7;
  const stockSeguridad = producto.stockSeguridad ?? 0;

  let demandaPredicha = 0;
  let metodo = 'sin_datos';
  if (motor.fallos < FALLOS_MAXIMOS) {
    try {
      const prediccion = await predecirDemanda(producto, diasForecast);
      demandaPredicha = prediccion.demandaPredicha || 0;
      metodo = prediccion.metodo || 'ml';
      motor.fallos = 0;
    } catch (err) {
      if (!err.status) motor.fallos += 1;
      console.error('[reorden] No se pudo consultar el servicio de ML:', err.message);
    }
  }

  const demandaDiaria = demandaPredicha / diasForecast;
  const puntoReorden = demandaDiaria * leadTimeDias + stockSeguridad;
  const stockObjetivo = demandaDiaria * diasForecast + stockSeguridad;
  const comprar = stockActual <= puntoReorden;
  const cantidad = Math.max(0, Math.round(stockObjetivo - stockActual));

  // Todo lo de arriba está en unidad base. Si el producto se compra por caja,
  // se ofrece además el equivalente redondeado hacia arriba (no se pide media
  // caja) — informativo, la cantidad base sigue mandando.
  const unidadesPorCaja =
    Number(producto.unidadesPorCaja) >= 2 ? Number(producto.unidadesPorCaja) : null;
  const equivalenteCajas = unidadesPorCaja ? Math.ceil(cantidad / unidadesPorCaja) : null;

  return {
    producto: {
      id: producto.id,
      nombre: producto.nombre,
      codigo: producto.codigo,
      pymeId: producto.pymeId,
      unidadesPorCaja,
      granel: !!producto.granel,
      unidadVenta: producto.unidadVenta ?? null,
    },
    stockActual,
    leadTimeDias,
    stockSeguridad,
    demandaPredicha: Math.round(demandaPredicha),
    demandaDiaria: Math.round(demandaDiaria * 100) / 100,
    puntoReorden: Math.round(puntoReorden * 100) / 100,
    stockObjetivo: Math.round(stockObjetivo * 100) / 100,
    comprar,
    cantidad,
    equivalenteCajas,
    diasForecast,
    metodo,
  };
};

const listar = async (user, { pymeId, diasForecast } = {}) => {
  const productos = await prisma.producto.findMany({
    where: {
      ...(await accesoWhere(user)),
      ...ACTIVO,
      ...(pymeId ? { pymeId: Number(pymeId) } : {}),
    },
    include: { inventario: true },
  });

  const dias = Number(diasForecast) > 0 ? Number(diasForecast) : DIAS_FORECAST_DEFAULT;

  const motor = { fallos: 0 };
  const resultados = await enParalelo(
    productos.filter((p) => p.inventario),
    (producto) => analizarProducto(producto, dias, motor)
  );

  // Se comparan libras o litros con piezas, no gramos: si no, el granel iría
  // siempre primero.
  const cantidadDeVenta = (r) => r.cantidad / factorDeProducto(r.producto);
  return resultados.sort(
    (a, b) => Number(b.comprar) - Number(a.comprar) || cantidadDeVenta(b) - cantidadDeVenta(a)
  );
};

module.exports = { analizarProducto, listar };
