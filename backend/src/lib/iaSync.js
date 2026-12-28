/**
 * Espejo de ventas hacia el esquema del motor de IA (ai_inventory:
 * productos/bodegas/precios/ventas, ver IA_INVENTARIO/src/db).
 *
 * Misma base física que Prisma, tablas distintas y desacopladas
 * (@@ignore en schema.prisma) — acá se escriben con SQL crudo porque
 * Prisma Client no las expone.
 *
 * `item_id` y `store_id` salen de `claveMotor`, que no se repite entre
 * negocios. La tienda es la sede (bodega/tienda física), no la PYME: una PYME
 * con varias sedes debe entrenar/predecir cada una por separado, igual que M5
 * trata cada tienda del dataset original como una serie distinta. Si el
 * producto no tiene sede asignada, la tienda es la PYME.
 *
 * Nunca debe bloquear ni revertir el flujo de ventas de la app: quien
 * llama a syncVenta debe envolverlo en try/catch y solo loguear errores.
 */

const prisma = require('./prisma');
const { unidadBaseDe } = require('./unidades.util');
const { claveMotor } = require('./motor.util');

const toDateOnly = (fecha) => {
  const d = new Date(fecha);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

// Las ventas y los precios solo se pueden guardar si el motor ya conoce el
// producto y su tienda.
const registrarProducto = async ({ producto, pyme, sede }, db = prisma) => {
  const { itemId, storeId } = claveMotor({ id: producto.id, pymeId: pyme.id, sedeId: sede?.id });
  const nombreBodega = sede ? `${pyme.nombre} - ${sede.nombre}` : pyme.nombre;
  const ciudadBodega = sede?.ciudad ?? pyme.ciudad ?? null;

  await db.$executeRaw`
    INSERT INTO bodegas (store_id, state_id, nombre)
    VALUES (${storeId}, ${ciudadBodega}, ${nombreBodega})
    ON DUPLICATE KEY UPDATE state_id = VALUES(state_id), nombre = VALUES(nombre)
  `;

  // `unidad`: g / ml para productos a granel (la cantidad espejada abajo va
  // en esa unidad base), null para los que se venden por unidad entera.
  const unidad = producto.granel ? unidadBaseDe(producto.unidadVenta) : null;
  await db.$executeRaw`
    INSERT INTO productos (item_id, dept_id, cat_id, nombre, unidad)
    VALUES (${itemId}, ${producto.categoria || null}, ${producto.categoria || null}, ${producto.nombre}, ${unidad})
    ON DUPLICATE KEY UPDATE dept_id = VALUES(dept_id), cat_id = VALUES(cat_id), nombre = VALUES(nombre), unidad = VALUES(unidad)
  `;

  return { itemId, storeId };
};

const syncVenta = async ({ producto, pyme, sede, cantidad, precioUnitario, fecha }) => {
  const { itemId, storeId } = await registrarProducto({ producto, pyme, sede });
  const fechaSql = toDateOnly(fecha || new Date());

  const ultimoPrecio = await prisma.$queryRaw`
    SELECT sell_price FROM precios
    WHERE item_id = ${itemId} AND store_id = ${storeId}
    ORDER BY fecha_inicio DESC
    LIMIT 1
  `;
  const precioActual = ultimoPrecio[0] ? Number(ultimoPrecio[0].sell_price) : undefined;
  if (precioActual === undefined || precioActual !== Number(precioUnitario)) {
    await prisma.$executeRaw`
      INSERT INTO precios (item_id, store_id, fecha_inicio, sell_price)
      VALUES (${itemId}, ${storeId}, ${fechaSql}, ${precioUnitario})
    `;
  }

  await prisma.$executeRaw`
    INSERT INTO ventas (item_id, store_id, fecha, unidades)
    VALUES (${itemId}, ${storeId}, ${fechaSql}, ${cantidad})
    ON DUPLICATE KEY UPDATE unidades = unidades + VALUES(unidades)
  `;
};

module.exports = { syncVenta, registrarProducto, toDateOnly };
