/**
 * Pasa a las claves de `claveMotor` el historial que el motor de IA guardó con
 * las anteriores: código de barras + número de sede (o de PYME, sin sede). Esas
 * se repetían entre negocios, así que una fila puede sumar ventas de varios.
 *
 * Lo que no es con seguridad de un solo negocio no se le da a ninguno: se rehace
 * con las ventas de la app y lo original queda en la tienda `anterior-<número>`,
 * que el motor no consulta. Después ya no hay claves viejas, así que correrlo de
 * nuevo no cambia nada.
 */
const { Prisma } = require('@prisma/client');
const prisma = require('./prisma');
const { registrarProducto, toDateOnly } = require('./iaSync');
const { claveMotor } = require('./motor.util');

const LOTE = 500;

// Las series viejas, cada una con los productos que vendieron en esa tienda. No
// basta con que un producto tenga hoy ese código: pudo venderlo otro negocio.
const buscarSeries = async (db) => {
  const viejas = await db.$queryRaw`
    SELECT DISTINCT item_id AS codigo, store_id AS tienda FROM ventas WHERE store_id REGEXP '^[0-9]+$'
  `;
  if (!viejas.length) return [];
  const series = new Map(viejas.map((v) => [JSON.stringify([v.codigo, v.tienda]), { ...v, duenos: [] }]));
  const vendidos = await db.$queryRaw`
    SELECT v.codigo, v.tienda, s.productoId, s.pymeId, s.sedeId
    FROM (SELECT DISTINCT item_id AS codigo, store_id AS tienda FROM ventas WHERE store_id REGEXP '^[0-9]+$') v
    JOIN producto p ON p.codigo = v.codigo
    JOIN (SELECT DISTINCT productoId, pymeId, sedeId FROM venta) s ON s.productoId = p.id
  `;
  for (const { codigo, tienda, ...dueno } of vendidos) {
    if (String(dueno.sedeId ?? dueno.pymeId) === tienda) series.get(JSON.stringify([codigo, tienda])).duenos.push(dueno);
  }
  return [...series.values()];
};

// ¿Hay o hubo otra tienda con el mismo número? El de una sede puede ser el de otra
// PYME, y al revés. Se compara con el último número usado, no con las que existen:
// una tienda borrada también pudo vender.
const numeroRepetido = ({ pymeId, sedeId }, { ultimaPyme, ultimaSede }) => (
  sedeId ? sedeId !== pymeId && sedeId <= ultimaPyme : pymeId <= ultimaSede
);

const registrar = async (tx, { productoId, pymeId, sedeId }) => registrarProducto({
  producto: await tx.producto.findUniqueOrThrow({ where: { id: productoId } }),
  pyme: await tx.pyme.findUniqueOrThrow({ where: { id: pymeId } }),
  sede: sedeId ? await tx.sede.findUniqueOrThrow({ where: { id: sedeId } }) : null,
}, tx);

const trasladar = async (tx, { codigo, tienda }, { itemId, storeId }) => {
  await tx.$executeRaw`
    INSERT INTO ventas (item_id, store_id, fecha, unidades)
    SELECT ${itemId}, ${storeId}, vieja.fecha, vieja.unidades
    FROM ventas AS vieja WHERE vieja.item_id = ${codigo} AND vieja.store_id = ${tienda}
    ON DUPLICATE KEY UPDATE unidades = ventas.unidades + VALUES(unidades)
  `;
  await tx.$executeRaw`DELETE FROM ventas WHERE item_id = ${codigo} AND store_id = ${tienda}`;
  await tx.$executeRaw`
    UPDATE precios SET item_id = ${itemId}, store_id = ${storeId}
    WHERE item_id = ${codigo} AND store_id = ${tienda}
  `;
};

const archivar = async (tx, serie) => {
  const storeId = `anterior-${serie.tienda}`;
  await tx.$executeRaw`
    INSERT IGNORE INTO bodegas (store_id, state_id, nombre)
    SELECT ${storeId}, vieja.state_id, vieja.nombre FROM bodegas AS vieja WHERE vieja.store_id = ${serie.tienda}
  `;
  await trasladar(tx, serie, { itemId: serie.codigo, storeId });
};

// Los precios no se rehacen: se vuelven a guardar con la próxima venta.
const rehacer = async (tx, dueno) => {
  const { itemId, storeId } = await registrar(tx, dueno);
  const ventas = await tx.venta.findMany({
    where: dueno,
    select: { fecha: true, cantidad: true, factorPresentacion: true },
  });
  const porDia = new Map();
  for (const v of ventas) {
    const dia = toDateOnly(v.fecha);
    porDia.set(dia, (porDia.get(dia) ?? 0) + v.cantidad * v.factorPresentacion);
  }
  const filas = [...porDia].map(([dia, unidades]) => Prisma.sql`(${itemId}, ${storeId}, ${dia}, ${unidades})`);
  for (let i = 0; i < filas.length; i += LOTE) {
    await tx.$executeRaw`
      INSERT INTO ventas (item_id, store_id, fecha, unidades)
      VALUES ${Prisma.join(filas.slice(i, i + LOTE))}
      ON DUPLICATE KEY UPDATE unidades = VALUES(unidades)
    `;
  }
};

const reasignarHistorial = async (db = prisma) => {
  const resultado = { movidas: 0, separadas: 0, sinDueno: 0, fallidas: 0 };
  const series = await buscarSeries(db);
  if (!series.length) return resultado;

  const ultimas = {
    ultimaPyme: (await db.pyme.aggregate({ _max: { id: true } }))._max.id ?? 0,
    ultimaSede: (await db.sede.aggregate({ _max: { id: true } }))._max.id ?? 0,
  };
  for (const serie of series) {
    const { duenos } = serie;
    const esDeUno = duenos.length === 1 && !numeroRepetido(duenos[0], ultimas);
    try {
      await db.$transaction(async (tx) => {
        if (esDeUno) return trasladar(tx, serie, await registrar(tx, duenos[0]));
        for (const dueno of duenos) await rehacer(tx, dueno);
        return archivar(tx, serie);
      }, { timeout: 60000 });
      if (esDeUno) resultado.movidas += 1;
      else resultado[duenos.length ? 'separadas' : 'sinDueno'] += 1;
    } catch (err) {
      resultado.fallidas += 1;
      console.error(`[motor] No se pudo reasignar ${serie.codigo} (tienda ${serie.tienda}):`, err.message);
    }
  }
  console.log('[motor] Historial reasignado por negocio:', resultado);
  return resultado;
};

/**
 * Llena las series vacías del motor con las ventas de la app de una PYME, y
 * devuelve cuántas llenó. Es para ventas creadas sin pasar por la API, como las
 * del seed: el motor no se entera de ellas. Las series con historial no se tocan.
 */
const completarHistorial = async (pymeId, db = prisma) => {
  // Lo guardado con claves viejas va primero: si se moviera después, se sumaría
  // a lo que se llena aquí.
  const { fallidas } = await reasignarHistorial(db);
  if (fallidas) return 0;

  const duenos = await db.venta.findMany({
    where: { pymeId },
    distinct: ['productoId', 'sedeId'],
    select: { productoId: true, pymeId: true, sedeId: true },
  });
  let completadas = 0;
  for (const dueno of duenos) {
    const { itemId, storeId } = claveMotor({ id: dueno.productoId, ...dueno });
    const guardadas = await db.$queryRaw`
      SELECT 1 FROM ventas WHERE item_id = ${itemId} AND store_id = ${storeId} LIMIT 1
    `;
    if (guardadas.length) continue;
    await db.$transaction((tx) => rehacer(tx, dueno), { timeout: 60000 });
    completadas += 1;
  }
  return completadas;
};

module.exports = { completarHistorial, reasignarHistorial };
