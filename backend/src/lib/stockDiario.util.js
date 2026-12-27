// Registro del stock de cada producto al cierre de cada día (tabla
// stock_diario). Se llama cada vez que el stock cambia; el último registro
// del día es el stock de cierre. Best effort: nunca debe bloquear ni revertir
// una venta o un ajuste si la foto del stock falla.

const ZONA = 'America/Bogota';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

// "YYYY-MM-DD" en hora de Colombia.
const fechaLocal = (d = new Date()) => fmt.format(new Date(d));

const registrarStock = async (db, productoIds, cuando = new Date()) => {
  const ids = [...new Set((productoIds || []).map(Number).filter(Boolean))];
  const fecha = fechaLocal(cuando);
  for (const productoId of ids) {
    try {
      const inv = await db.inventario.findUnique({
        where: { productoId },
        include: { producto: { select: { pymeId: true } } },
      });
      if (!inv) continue;
      await db.stock_diario.upsert({
        where: { productoId_fecha: { productoId, fecha } },
        create: {
          productoId,
          pymeId: inv.producto.pymeId,
          sedeId: inv.sedeId ?? null,
          fecha,
          stock: inv.stockActual,
        },
        update: { stock: inv.stockActual },
      });
    } catch (err) {
      console.error(`[stock_diario] No se pudo registrar el stock del producto ${productoId}:`, err.message);
    }
  }
};

module.exports = { fechaLocal, registrarStock, ZONA };
