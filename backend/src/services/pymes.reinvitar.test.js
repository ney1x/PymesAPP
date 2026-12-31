/**
 * Volver a invitar a quien salió de un negocio: la membresía se reabre como
 * invitación pendiente, con los roles nuevos y sin acceso hasta que la acepte.
 * También: invitaciones retiradas, sedes de otro negocio y salir de todas las sedes.
 * Usa MySQL de verdad, en una base aparte que se crea y se borra aquí; sin MySQL
 * se omite.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const prisma = require('../lib/prisma');

const BASE = `pymes_test_reinvitar_${process.pid}`;
const TABLAS = ['mensaje', 'user', 'pyme', 'sede', 'producto', 'inventario', 'venta', 'pyme_membresia', 'pyme_membresia_rol'];
const URL_ORIGINAL = process.env.DATABASE_URL;

let db;
let pymesService;
let invitaciones;
let notificaciones;
let acceso;
let permisos;
let requirePymeRole;

test.before(async () => {
  try {
    await prisma.$executeRawUnsafe(`CREATE DATABASE ${BASE}`);
  } catch (err) {
    if (process.env.CI) throw err;
    return;
  }
  const [{ actual }] = await prisma.$queryRaw`SELECT DATABASE() AS actual`;
  for (const t of TABLAS) await prisma.$executeRawUnsafe(`CREATE TABLE ${BASE}.${t} LIKE \`${actual}\`.${t}`);
  const url = new URL(URL_ORIGINAL);
  url.pathname = `/${BASE}`;
  db = new PrismaClient({ datasources: { db: { url: url.href } } });

  // Los servicios se cargan después de cambiar el cliente, para que usen la base aparte.
  require.cache[require.resolve('../lib/prisma')].exports = db;
  pymesService = require('./pymes.service');
  invitaciones = require('./invitaciones.service');
  notificaciones = require('./notificaciones.service');
  acceso = require('./acceso.util');
  permisos = require('./permisos');
  ({ requirePymeRole } = require('../middlewares/auth.middleware'));
});
test.after(async () => {
  if (db) {
    await db.$disconnect();
    await prisma.$executeRawUnsafe(`DROP DATABASE ${BASE}`);
  }
  await prisma.$disconnect();
});

const DUENO = { id: 1, rol: 'COMERCIANTE' };
const ANA = { id: 2, rol: 'COMERCIANTE', email: 'ana@example.com' };
const PYME = 1;
const NORTE = 1;

const conMysql = (nombre, fn) => test(nombre, async (t) => {
  if (!db) return t.skip('sin MySQL');
  for (const tabla of TABLAS) await db.$executeRawUnsafe(`TRUNCATE TABLE ${tabla}`);
  await db.user.createMany({
    data: [
      { id: DUENO.id, nombre: 'Dueño', email: 'dueno@example.com', password: 'x' },
      { id: ANA.id, nombre: 'Ana', email: ANA.email, password: 'x' },
    ],
  });
  await db.pyme.create({ data: { id: PYME, nombre: 'Tienda', userId: DUENO.id } });
  await db.sede.create({ data: { id: NORTE, pymeId: PYME, nombre: 'Norte' } });
  return fn(t);
});

const invitar = async (roles, sedeId = null) =>
  (await pymesService.inviteMiembro(PYME, DUENO, { email: ANA.email, roles, sedeId })).membresia;
const miembro = async (roles, sedeId) => {
  const m = await invitar(roles, sedeId);
  await invitaciones.aceptar(m.id, ANA);
  return m;
};
const filas = () => db.pyme_membresia.findMany({ include: { rolesExtra: true }, orderBy: { id: 'asc' } });
const rolesDe = (m) => [m.rol, ...m.rolesExtra.map((r) => r.rol)];
const pasaRuta = (...roles) => new Promise((resolve) => {
  requirePymeRole(...roles)({ params: { id: PYME }, user: ANA }, {}, (err) => resolve(!err));
});

// Todas las puertas por las que se resuelve el acceso de una persona a un negocio.
const sinAcceso = async () => {
  assert.deepEqual(await pymesService.list(ANA), []);
  await assert.rejects(pymesService.getById(PYME, ANA), { statusCode: 403 });
  assert.deepEqual(await acceso.accesoCondiciones(ANA), [{ pymeId: -1 }]);
  assert.deepEqual(await permisos.rolesEnPyme(ANA, PYME), []);
  assert.deepEqual(await permisos.pymeIdsConCapacidad(ANA, 'verVentas'), []);
  assert.equal(await pasaRuta('VENDEDOR', 'INVENTARIO', 'ANALISTA'), false);
};
const yaEsMiembro = { statusCode: 409 };

const SALIDAS = {
  'quitado del equipo': (m) => pymesService.removeMiembro(PYME, m.id),
  'abandonó el negocio': () => pymesService.leaveMembresia(PYME, ANA),
};
for (const [salida, salir] of Object.entries(SALIDAS)) {
  for (const [alcance, sedeId] of [['toda la PYME', null], ['una sede', NORTE]]) {
    conMysql(`${salida} (${alcance}): se reinvita con los roles nuevos y sin acceso hasta aceptar`, async () => {
      const anterior = await miembro(['INVENTARIO', 'ANALISTA'], sedeId);
      await salir(anterior);
      await sinAcceso();

      const reabierta = await invitar(['VENDEDOR'], sedeId);
      assert.equal(reabierta.id, anterior.id);
      const [fila, ...otras] = await filas();
      assert.equal(otras.length, 0);
      assert.deepEqual(rolesDe(fila), ['VENDEDOR']);
      assert.deepEqual(
        [fila.activo, fila.estado, fila.respondidoAt, fila.decisionVistaPorOwner, fila.sedeId],
        [true, 'PENDIENTE', null, true, sedeId]
      );
      await sinAcceso();

      // Le llega la invitación; al aceptarla entra solo con el rol nuevo.
      assert.deepEqual((await invitaciones.listPendientes(ANA)).map((i) => i.id), [fila.id]);
      await invitaciones.aceptar(fila.id, ANA);
      const [pyme] = await pymesService.list(ANA);
      assert.deepEqual(pyme.misAccesos, [{ sedeId, roles: ['VENDEDOR'] }]);
      assert.equal(await permisos.tieneCapacidad(ANA, PYME, 'crearVentas'), true);
      assert.equal(await permisos.tieneCapacidad(ANA, PYME, 'gestionarProductos'), false);
    });
  }
}

conMysql('reinvitado que rechaza: sigue sin acceso y se le puede volver a invitar', async () => {
  const m = await miembro(['ANALISTA']);
  await pymesService.removeMiembro(PYME, m.id);
  await invitar(['VENDEDOR']);
  await invitaciones.rechazar(m.id, ANA);
  await sinAcceso();
  assert.equal((await invitar(['INVENTARIO'])).estado, 'PENDIENTE');
  await sinAcceso();
});

conMysql('invitación retirada antes de responder: se puede volver a invitar', async () => {
  const m = await invitar(['ANALISTA']);
  await pymesService.removeMiembro(PYME, m.id);
  await invitar(['VENDEDOR']);
  assert.deepEqual((await invitaciones.listPendientes(ANA)).map(rolesDe), [['VENDEDOR']]);
  await sinAcceso();
});

conMysql('rechazó y lo quitaron de la lista: la nueva invitación sí le llega', async () => {
  const m = await invitar(['ANALISTA']);
  await invitaciones.rechazar(m.id, ANA);
  await pymesService.removeMiembro(PYME, m.id);
  await invitar(['VENDEDOR']);
  assert.deepEqual((await invitaciones.listPendientes(ANA)).map(rolesDe), [['VENDEDOR']]);
});

conMysql('miembro activo o invitación pendiente: 409 y nada cambia', async () => {
  const m = await invitar(['ANALISTA', 'INVENTARIO']);
  const pendiente = await filas();
  await assert.rejects(invitar(['VENDEDOR']), yaEsMiembro);
  assert.deepEqual(await filas(), pendiente);

  await invitaciones.aceptar(m.id, ANA);
  const activo = await filas();
  await assert.rejects(invitar(['VENDEDOR']), yaEsMiembro);
  assert.deepEqual(await filas(), activo);
});

// MySQL admite varias filas sin sede para la misma persona (NULL no choca en el
// índice único): una salida vieja no debe tapar la membresía vigente.
conMysql('membresía inactiva y otra activa para toda la PYME: 409', async () => {
  const vieja = await miembro(['ANALISTA']);
  await pymesService.removeMiembro(PYME, vieja.id);
  const vigente = await miembro(['VENDEDOR'], NORTE);
  await pymesService.updateMiembro(PYME, vigente.id, { sedeId: null });

  const antes = await filas();
  await assert.rejects(invitar(['INVENTARIO']), yaEsMiembro);
  assert.deepEqual(await filas(), antes);
});

conMysql('invitación retirada: no se puede aceptar ni rechazar, y el dueño no recibe aviso', async () => {
  const m = await invitar(['VENDEDOR']);
  await pymesService.removeMiembro(PYME, m.id);
  const antes = await filas();
  const retirada = { statusCode: 400, message: 'Esta invitación fue retirada' };
  await assert.rejects(invitaciones.aceptar(m.id, ANA), retirada);
  await assert.rejects(invitaciones.rechazar(m.id, ANA), retirada);
  assert.deepEqual(await filas(), antes);
  assert.equal((await notificaciones.resumen(DUENO)).decisionesPendientes, 0);

  // Si la vuelven a invitar, responde con normalidad.
  await invitar(['VENDEDOR']);
  await invitaciones.aceptar(m.id, ANA);
  assert.equal((await notificaciones.resumen(DUENO)).decisionesPendientes, 1);
});

conMysql('sede de otro negocio o inexistente: ni invitar ni mover a un miembro', async () => {
  await db.pyme.create({ data: { id: 2, nombre: 'Ajena', userId: 99 } });
  await db.sede.create({ data: { id: 50, pymeId: 2, nombre: 'Sede ajena' } });
  const m = await miembro(['VENDEDOR'], NORTE);
  const antes = await filas();
  for (const sedeId of [50, 9999]) {
    const ajena = { statusCode: 400, message: 'La sede no pertenece a esta PYME' };
    await assert.rejects(invitar(['VENDEDOR'], sedeId), ajena);
    await assert.rejects(pymesService.updateMiembro(PYME, m.id, { roles: ['ANALISTA'], sedeId }), ajena);
  }
  assert.deepEqual(await filas(), antes);
});

conMysql('mover a un miembro a otra sede propia o a toda la PYME sigue funcionando', async () => {
  await db.sede.create({ data: { id: 2, pymeId: PYME, nombre: 'Sur' } });
  const m = await miembro(['VENDEDOR'], NORTE);
  for (const sedeId of [2, null]) {
    await pymesService.updateMiembro(PYME, m.id, { sedeId });
    const [fila] = await filas();
    assert.deepEqual([fila.sedeId, rolesDe(fila)], [sedeId, ['VENDEDOR']]);
  }
});

conMysql('abandonar cierra todas las sedes de ese negocio, y solo de ese', async () => {
  await db.sede.create({ data: { id: 2, pymeId: PYME, nombre: 'Sur' } });
  await db.sede.create({ data: { id: 3, pymeId: PYME, nombre: 'Este' } });
  await db.pyme.create({ data: { id: 2, nombre: 'Otra', userId: 99 } });
  await db.user.create({ data: { id: 3, nombre: 'Beto', email: 'beto@example.com', password: 'x' } });
  await miembro(['VENDEDOR'], NORTE);
  await miembro(['ANALISTA'], 2);
  const pendiente = await invitar(['INVENTARIO'], 3);
  const aceptada = { rol: 'VENDEDOR', estado: 'ACEPTADA' };
  await db.pyme_membresia.createMany({
    data: [{ ...aceptada, pymeId: 2, userId: ANA.id }, { ...aceptada, pymeId: PYME, userId: 3 }],
  });

  await pymesService.leaveMembresia(PYME, ANA);
  assert.deepEqual(await acceso.accesoCondiciones(ANA), [{ pymeId: 2 }]);
  assert.deepEqual(await acceso.accesoCondiciones({ id: 3, rol: 'COMERCIANTE' }), [{ pymeId: PYME }]);
  // Una invitación sin responder a otra sede sigue ahí para que decida.
  assert.deepEqual((await invitaciones.listPendientes(ANA)).map((i) => i.id), [pendiente.id]);
  await assert.rejects(pymesService.leaveMembresia(PYME, ANA), { statusCode: 404 });
});
