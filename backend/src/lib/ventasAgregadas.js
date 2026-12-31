/**
 * Sumas de ventas hechas por MySQL. Con un año de ventas, traer cada línea para
 * sumarla en Node tardaba segundos y ocupaba cientos de MB.
 *
 * `alcance` es el `where` que arma acceso.util (qué PYMES y sedes puede ver la
 * persona). Va con SQL crudo porque groupBy de Prisma no agrupa por fecha ni
 * multiplica columnas. La demo y los tests usan ventasAgregadas.memoria.js, que
 * debe dar lo mismo.
 */
const { Prisma } = require('@prisma/client');
const prisma = require('./prisma');

const COLUMNAS = { pymeId: Prisma.sql`v.pymeId`, sedeId: Prisma.sql`v.sedeId` };

const juntar = (partes, separador, vacio) => (partes.length ? Prisma.sql`(${Prisma.join(partes, separador)})` : vacio);

// Un filtro que no se sabe traducir es un error: ignorarlo mostraría ventas ajenas.
const alcanceSql = (alcance) => juntar(
  Object.entries(alcance).map(([campo, valor]) => {
    if (campo === 'OR' && Array.isArray(valor)) return juntar(valor.map(alcanceSql), ' OR ', Prisma.sql`FALSE`);
    if (!COLUMNAS[campo] || !Number.isInteger(valor)) throw new Error(`Alcance de ventas no soportado: ${campo}`);
    return Prisma.sql`${COLUMNAS[campo]} = ${valor}`;
  }),
  ' AND ',
  Prisma.sql`TRUE`
);

const filtro = (alcance, { desde, hasta } = {}) => Prisma.join([
  alcanceSql(alcance),
  ...(desde ? [Prisma.sql`v.fecha >= ${desde}`] : []),
  ...(hasta ? [Prisma.sql`v.fecha <= ${hasta}`] : []),
], ' AND ');

// SUM y COUNT llegan como Decimal o BigInt.
const aNumeros = (fila, campos) => {
  for (const c of campos) fila[c] = Number(fila[c]);
  return fila;
};

const SUMAS = ['ingresos', 'costo', 'margen', 'unidades', 'piezas', 'ventas'];

// Una fila por hora (UTC) y sede. Por hora, y no por día, para que quien llama
// pueda agrupar en su zona horaria. `piezas`: unidades sin contar el granel, que
// está en gramos o mililitros.
const porHora = async (alcance, rango) => {
  const filas = await prisma.$queryRaw`
    SELECT DATE_FORMAT(v.fecha, '%Y-%m-%dT%H:00:00Z') AS hora, v.sedeId AS sedeId,
      SUM(v.total) AS ingresos,
      SUM(v.costoUnitario * v.cantidad) AS costo,
      SUM((v.precioUnitario - v.costoUnitario) * v.cantidad) AS margen,
      SUM(v.cantidad * v.factorPresentacion) AS unidades,
      SUM(IF(v.presentacion = 'GRANEL', 0, v.cantidad * v.factorPresentacion)) AS piezas,
      COUNT(*) AS ventas
    FROM venta v
    WHERE ${filtro(alcance, rango)}
    GROUP BY hora, v.sedeId
    ORDER BY hora`;
  return filas.map((f) => ({ ...aNumeros(f, SUMAS), hora: new Date(f.hora) }));
};

// `unidades` de un producto a granel va en gramos o mililitros.
const porProducto = async (alcance, rango) => {
  const filas = await prisma.$queryRaw`
    SELECT s.*, p.nombre AS nombre, p.categoria AS categoria, p.granel AS granel, p.unidadVenta AS unidadVenta
    FROM (
      SELECT v.productoId AS productoId,
        SUM(v.total) AS ingresos,
        SUM(v.costoUnitario * v.cantidad) AS costo,
        SUM(v.cantidad * v.factorPresentacion) AS unidades
      FROM venta v
      WHERE ${filtro(alcance, rango)}
      GROUP BY v.productoId
    ) s
    JOIN producto p ON p.id = s.productoId`;
  return filas.map((f) => ({ ...aNumeros(f, ['ingresos', 'costo', 'unidades']), granel: !!f.granel }));
};

const contarFacturas = async (alcance, rango) => {
  const [{ n }] = await prisma.$queryRaw`
    SELECT COUNT(DISTINCT v.facturaId) AS n FROM venta v WHERE ${filtro(alcance, rango)}`;
  return Number(n);
};

module.exports = { porHora, porProducto, contarFacturas };
