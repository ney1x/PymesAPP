/**
 * Roles que recibe la app para decidir menús y botones, y la regla con la que
 * los aplica por sede. No necesita base de datos ni navegador.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const pymesService = require('./pymes.service');
const { CAPACIDADES } = require('./permisos');

const PYME = 9001;
const NORTE = 501;
const SUR = 502;
const EMPLEADO = { id: -5, rol: 'COMERCIANTE' };
const DUENO = { id: -6, rol: 'COMERCIANTE' };

let membresias = [];
prisma.pyme.findMany = async () => [{ id: PYME, userId: DUENO.id }];
prisma.pyme_membresia.findMany = async ({ where }) => (where.userId === EMPLEADO.id ? membresias : []);

const miembro = (rol, sedeId, extra = []) => ({ pymeId: PYME, sedeId, rol, rolesExtra: extra.map((r) => ({ rol: r })) });
const pymeDe = async (user, ...roles) => {
  membresias = roles;
  return (await pymesService.list(user))[0];
};
const app = () => import('../../../frontend/src/constants/permisos.js');

test('la app recibe todos los roles de la persona, sin repetir y en cualquier orden', async () => {
  const roles = [miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR, ['VENDEDOR'])];
  for (const orden of [roles, [...roles].reverse()]) {
    const pyme = await pymeDe(EMPLEADO, ...orden);
    assert.deepEqual([...pyme.miRoles].sort(), ['INVENTARIO', 'VENDEDOR']);
    assert.deepEqual(
      [...pyme.misAccesos].sort((a, b) => a.sedeId - b.sedeId),
      [{ sedeId: NORTE, roles: ['VENDEDOR'] }, { sedeId: SUR, roles: ['INVENTARIO', 'VENDEDOR'] }]
    );
  }
});

test('dueño y ADMIN reciben acceso a toda la PYME', async () => {
  for (const user of [DUENO, { id: -7, rol: 'ADMIN' }]) {
    const pyme = await pymeDe(user);
    assert.deepEqual(pyme.miRoles, ['OWNER']);
    assert.deepEqual(pyme.misAccesos, [{ sedeId: null, roles: ['OWNER'] }]);
  }
});

test('los menús usan cualquier rol; los botones, solo el de la sede', async () => {
  const { puede, puedeEnSede } = await app();
  const pyme = await pymeDe(EMPLEADO, miembro('INVENTARIO', SUR), miembro('VENDEDOR', NORTE));
  assert.ok(puede(pyme.miRoles, 'verInventario') && puede(pyme.miRoles, 'crearVentas'));
  assert.ok(!puede(pyme.miRoles, 'verDashboard'));

  const sedes = (p, capacidad) => [NORTE, SUR, null].filter((s) => puedeEnSede(p, s, capacidad));
  assert.deepEqual(sedes(pyme, 'gestionarProductos'), [SUR]);
  assert.deepEqual(sedes(pyme, 'crearVentas'), [NORTE]);
  assert.deepEqual(sedes(await pymeDe(EMPLEADO, miembro('INVENTARIO', null)), 'gestionarProductos'), [NORTE, SUR, null]);
  assert.deepEqual(sedes(await pymeDe(DUENO), 'crearVentas'), [NORTE, SUR, null]);
  assert.ok(!puedeEnSede(undefined, NORTE, 'crearVentas'));
});

test('la matriz de permisos de la app es igual a la del servidor', async () => {
  assert.deepEqual((await app()).CAPACIDADES, CAPACIDADES);
});
