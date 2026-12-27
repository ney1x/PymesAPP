/**
 * Sedes que se ofrecen al crear productos: solo donde el rol lo permite. No
 * necesita base de datos: las lecturas de Prisma se responden desde abajo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const pymesService = require('./pymes.service');
const productosService = require('./productos.service');

const PYME = 9001;
const NORTE = 501;
const SUR = 502;
const EMPLEADO = { id: -5, rol: 'COMERCIANTE' };
const DUENO = { id: -6, rol: 'COMERCIANTE' };
const SEDES = [{ id: NORTE, pymeId: PYME, nombre: 'Norte' }, { id: SUR, pymeId: PYME, nombre: 'Sur' }];

let membresias = [];
const creados = [];
prisma.pyme.findMany = async ({ where }) => (where.userId === DUENO.id ? [{ id: PYME }] : []);
prisma.pyme.findUnique = async () => ({ id: PYME, userId: DUENO.id });
prisma.pyme_membresia.findMany = async ({ where }) => (where.userId === EMPLEADO.id ? membresias : []);
prisma.sede.findMany = async ({ where }) => SEDES.filter((s) => s.pymeId === where.pymeId);
prisma.sede.findFirst = async ({ where }) => SEDES.find((s) => s.id === where.id && s.pymeId === where.pymeId) ?? null;
prisma.sede.findUnique = async ({ where }) => SEDES.find((s) => s.id === where.id) ?? null;
prisma.producto.create = async ({ data }) => { creados.push(data); return { id: creados.length, ...data }; };
prisma.inventario.create = async () => ({});
prisma.inventario.findUnique = async () => null;
prisma.$transaction = async (fn) => fn(prisma);

const miembro = (rol, sedeId) => ({ pymeId: PYME, sedeId, rol, rolesExtra: [] });
const como = (...roles) => { membresias = roles; return EMPLEADO; };
const opciones = async (user) => {
  const r = await pymesService.sedesDestino(user, String(PYME), 'gestionarProductos');
  return [r.sedes.map((s) => s.id), r.todaLaPyme];
};

test('se ofrecen solo las sedes donde el rol gestiona productos', async () => {
  assert.deepEqual(await opciones(DUENO), [[NORTE, SUR], true]);
  assert.deepEqual(await opciones({ id: -7, rol: 'ADMIN' }), [[NORTE, SUR], true]);
  assert.deepEqual(await opciones(como(miembro('INVENTARIO', null))), [[NORTE, SUR], true]);
  assert.deepEqual(await opciones(como(miembro('INVENTARIO', NORTE), miembro('INVENTARIO', SUR))), [[NORTE, SUR], false]);
  assert.deepEqual(await opciones(como(miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR))), [[SUR], false]);
  assert.deepEqual(await opciones(como(miembro('VENDEDOR', null))), [[], false]);
});

test('importar respeta la sede elegida y rechaza las que no permite el rol', async () => {
  const productos = [{ nombre: 'X', precioVenta: 3, costo: 1 }];
  const user = como(miembro('INVENTARIO', NORTE), miembro('INVENTARIO', SUR));
  await productosService.bulkCreate(user, { pymeId: PYME, sedeId: SUR, productos });
  assert.equal(creados.at(-1).sedeId, SUR);
  await productosService.bulkCreate(DUENO, { pymeId: PYME, sedeId: null, productos });
  assert.equal(creados.at(-1).sedeId, null);
  await assert.rejects(
    productosService.bulkCreate(como(miembro('INVENTARIO', NORTE)), { pymeId: PYME, sedeId: SUR, productos }),
    { statusCode: 403 }
  );
  assert.equal(creados.length, 2);
});
