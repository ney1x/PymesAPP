/**
 * Editar una sede o una PYME solo cambia sus datos: el cuerpo de la petición no
 * puede moverla a otro negocio ni tocar registros ajenos. No necesita base de
 * datos: Prisma se responde desde abajo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const pymesService = require('./pymes.service');

const PYME = 9001;
const AJENA = 9002;
const NORTE = 501;
const DUENO = { id: -6, rol: 'COMERCIANTE' };
const OTRO = -7;

let sede;
let pyme;
let creada;
test.beforeEach(() => {
  sede = { id: NORTE, pymeId: PYME, nombre: 'Norte', direccion: 'Calle 1', ciudad: 'Cali', activa: true };
  pyme = { id: PYME, userId: DUENO.id, nombre: 'Tienda', tipo: 'TIENDA', pilotoInicio: null };
  creada = null;
});

prisma.sede.findFirst = async ({ where }) => (where.id === sede.id && where.pymeId === sede.pymeId ? sede : null);
prisma.sede.update = async ({ data }) => { sede = { ...sede, ...data }; return sede; };
prisma.pyme.findUnique = async ({ where }) => (where.id === pyme.id ? pyme : null);
prisma.pyme.findMany = async ({ where }) => (where.userId === pyme.userId ? [pyme] : []);
prisma.pyme.update = async ({ data }) => { pyme = { ...pyme, ...data }; return pyme; };
prisma.pyme.create = async ({ data }) => { creada = data; return { id: 1, ...data }; };
prisma.pyme_membresia.findMany = async () => [];
prisma.pyme_membresia.findFirst = async () => null;

test('sede: enviar pymeId u otros campos internos no la mueve de negocio', async () => {
  const antes = { ...sede };
  await pymesService.updateSede(PYME, NORTE, {
    nombre: 'Norte 2',
    id: 1,
    pymeId: AJENA,
    pyme: { connect: { id: AJENA } },
    createdAt: '2000-01-01T00:00:00.000Z',
    productos: { connect: [{ id: 77 }] },
  });
  assert.deepEqual(sede, { ...antes, nombre: 'Norte 2' });
});

test('sede: se editan nombre, dirección, ciudad y si está activa', async () => {
  const cambios = { nombre: 'Centro', direccion: 'Cra 45', ciudad: 'Medellín', activa: false };
  await pymesService.updateSede(PYME, NORTE, cambios);
  assert.deepEqual(sede, { id: NORTE, pymeId: PYME, ...cambios });
});

test('sede: lo que no se envía queda igual', async () => {
  const antes = { ...sede };
  await pymesService.updateSede(PYME, NORTE, { nombre: 'Centro' });
  assert.deepEqual(sede, { ...antes, nombre: 'Centro' });
});

const DATOS_PYME = {
  nombre: 'Nueva', tipo: 'FARMACIA', sector: 'Salud', ciudad: 'Cali',
  direccion: 'Calle 10', telefono: '300', descripcion: 'Texto',
};
const INTERNOS_PYME = {
  id: 1,
  userId: OTRO,
  pilotoInicio: '2000-01-01T00:00:00.000Z',
  productos: { connect: [{ id: 77 }] },
  sedes: { connect: [{ id: 88 }] },
};

test('pyme: editar cambia sus datos, no el dueño ni registros ajenos', async () => {
  const antes = { ...pyme };
  await pymesService.update(PYME, DUENO, { ...DATOS_PYME, ...INTERNOS_PYME });
  assert.deepEqual(pyme, { ...antes, ...DATOS_PYME });
});

test('pyme: crear no se lleva sedes ni productos ajenos', async () => {
  await pymesService.create(DUENO, { ...DATOS_PYME, ...INTERNOS_PYME });
  assert.deepEqual(creada, { ...DATOS_PYME, userId: DUENO.id });
});
