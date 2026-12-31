/**
 * Mismas sumas que ventasAgregadas.js, hechas en JavaScript sobre findMany. Las
 * usan la demo (que no tiene SQL) y los tests sin base de datos.
 */
const HORA_MS = 60 * 60 * 1000;

module.exports = (prisma) => {
  const leer = (alcance, { desde, hasta } = {}) => prisma.venta.findMany({
    where: {
      ...alcance,
      ...(desde || hasta ? { fecha: { ...(desde ? { gte: desde } : {}), ...(hasta ? { lte: hasta } : {}) } } : {}),
    },
    include: { producto: true },
  });

  const agrupar = (ventas, claveDe, inicial, sumar) => {
    const grupos = new Map();
    for (const v of ventas) {
      const clave = claveDe(v);
      if (!grupos.has(clave)) grupos.set(clave, inicial(v));
      sumar(grupos.get(clave), v, v.cantidad * (v.factorPresentacion ?? 1));
    }
    return [...grupos.values()];
  };

  const porHora = async (alcance, rango) => {
    const horaDe = (v) => Math.floor(new Date(v.fecha).getTime() / HORA_MS) * HORA_MS;
    return agrupar(
      await leer(alcance, rango),
      (v) => `${horaDe(v)}|${v.sedeId}`,
      (v) => ({ hora: new Date(horaDe(v)), sedeId: v.sedeId ?? null, ingresos: 0, costo: 0, margen: 0, unidades: 0, piezas: 0, ventas: 0 }),
      (g, v, unidades) => {
        g.ingresos += v.total;
        g.costo += v.costoUnitario * v.cantidad;
        g.margen += (v.precioUnitario - v.costoUnitario) * v.cantidad;
        g.unidades += unidades;
        if (v.presentacion !== 'GRANEL') g.piezas += unidades;
        g.ventas += 1;
      }
    ).sort((a, b) => a.hora - b.hora);
  };

  const porProducto = async (alcance, rango) => agrupar(
    await leer(alcance, rango),
    (v) => v.productoId,
    (v) => ({ productoId: v.productoId, nombre: v.producto.nombre, categoria: v.producto.categoria ?? null, granel: !!v.producto.granel, unidadVenta: v.producto.unidadVenta ?? null, ingresos: 0, costo: 0, unidades: 0 }),
    (g, v, unidades) => {
      g.ingresos += v.total;
      g.costo += v.costoUnitario * v.cantidad;
      g.unidades += unidades;
    }
  );

  const contarFacturas = async (alcance, rango) =>
    new Set((await leer(alcance, rango)).map((v) => v.facturaId).filter(Boolean)).size;

  return { porHora, porProducto, contarFacturas };
};
