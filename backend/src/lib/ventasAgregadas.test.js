const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('./prisma');
const ventasAgregadas = require('./ventasAgregadas');

// Captura la consulta que se mandaría a MySQL, con sus valores aparte.
let consulta;
let respuesta = [];
prisma.$queryRaw = async (textos, ...valores) => {
  const { Prisma } = require('@prisma/client');
  consulta = Prisma.sql(textos, ...valores);
  return respuesta;
};
const condicion = () => consulta.sql.split('WHERE')[1].split('GROUP BY')[0].replace(/\s+/g, ' ').trim();

test('el alcance de la persona se traduce completo a SQL, con los valores aparte', async () => {
  const desde = new Date('2026-01-01');
  await ventasAgregadas.porHora({ OR: [{ pymeId: 1, sedeId: 11 }, { pymeId: 2 }], pymeId: 1, sedeId: 12 }, { desde });
  assert.equal(
    condicion(),
    '(((v.pymeId = ? AND v.sedeId = ?) OR (v.pymeId = ?)) AND v.pymeId = ? AND v.sedeId = ?) AND v.fecha >= ?'
  );
  assert.deepEqual(consulta.values, [1, 11, 2, 1, 12, desde]);
});

test('las tres consultas aplican el alcance', async () => {
  respuesta = [{ n: 0n }];
  await ventasAgregadas.contarFacturas({ pymeId: 7 });
  assert.equal(condicion(), '(v.pymeId = ?)');
  respuesta = [];
  await ventasAgregadas.porProducto({ pymeId: 7 });
  assert.equal(condicion(), '(v.pymeId = ?)');
});

test('sin restricción solo para el alcance vacío del ADMIN; un OR sin opciones no da nada', async () => {
  await ventasAgregadas.porHora({});
  assert.equal(condicion(), 'TRUE');
  await ventasAgregadas.porHora({ OR: [] });
  assert.equal(condicion(), '(FALSE)');
});

test('un filtro desconocido o inválido falla en vez de ignorarse', async () => {
  for (const alcance of [{ productoId: 1 }, { pymeId: undefined }, { pymeId: NaN }, { sedeId: { in: [1] } }, { OR: [{ pyme: {} }] }]) {
    await assert.rejects(ventasAgregadas.porHora(alcance), /Alcance de ventas no soportado/);
  }
});

test('los totales de MySQL llegan como números y la hora como fecha', async () => {
  respuesta = [{ hora: '2026-12-27T15:00:00Z', sedeId: null, ingresos: 10.5, costo: 4, margen: 6.5, unidades: '3', piezas: '2', ventas: 1n }];
  const [fila] = await ventasAgregadas.porHora({ pymeId: 1 });
  assert.deepEqual(fila, { hora: new Date('2026-12-27T15:00:00Z'), sedeId: null, ingresos: 10.5, costo: 4, margen: 6.5, unidades: 3, piezas: 2, ventas: 1 });
});
