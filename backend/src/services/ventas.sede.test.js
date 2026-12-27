/**
 * Alcance por sede de las ventas que informa el asistente. No necesita base de
 * datos: las lecturas de Prisma se responden desde los arreglos de abajo,
 * aplicando de verdad el `where` que arma cada servicio.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../lib/prisma');
const chatService = require('./chat.service');
const ventasService = require('./ventas.service');

const PYME = 9001;
const NORTE = 501;
const SUR = 502;
const EMPLEADO = { id: -5, rol: 'COMERCIANTE' };
const SIN_PERMISO = 'Tu rol no tiene permiso para ver esa información.';

const producto = (id, nombre, sedeId) => ({
  id, nombre, codigo: `P${id}`, categoria: null, pymeId: PYME, sedeId, precioVenta: 10, costo: 5, inventario: null,
});
const PRODUCTOS = [producto(1, 'Gaseosa', NORTE), producto(2, 'Jabon', SUR)];

const venta = (id, productoId, sedeId, cantidad) => ({
  id, productoId, sedeId, cantidad, pymeId: PYME, facturaId: null, factorPresentacion: 1,
  precioUnitario: 10, costoUnitario: 5, total: cantidad * 10, fecha: new Date(),
  producto: PRODUCTOS.find((p) => p.id === productoId),
});
const VENTAS = [
  venta(1, 1, NORTE, 3),
  venta(2, 1, SUR, 100), // la gaseosa se vendía en Sur antes de pasar a Norte
  venta(3, 2, SUR, 7),
];

const cumple = (fila, where = {}) => Object.entries(where).every(([campo, valor]) => {
  if (campo === 'OR') return valor.some((c) => cumple(fila, c));
  if (valor && typeof valor === 'object' && !(valor instanceof Date)) {
    return (!valor.in || valor.in.includes(fila[campo]))
      && (!valor.gte || fila[campo] >= valor.gte)
      && (!valor.lte || fila[campo] <= valor.lte);
  }
  return fila[campo] === valor;
});

let membresias = [];
prisma.pyme.findMany = async () => [];
prisma.pyme_membresia.findMany = async () => membresias;
prisma.producto.findMany = async ({ where }) => PRODUCTOS.filter((p) => cumple(p, where)).map((p) => ({ ...p }));
prisma.venta.findMany = async ({ where }) => VENTAS.filter((v) => cumple(v, where));

const miembro = (rol, sedeId, extra = []) => ({
  pymeId: PYME, sedeId, rol, rolesExtra: extra.map((r) => ({ rol: r })),
});

async function preguntar(mensaje, ...roles) {
  membresias = roles;
  chatService.limpiarHistorial(EMPLEADO.id);
  chatService.llm = { chat: async () => { throw new Error('no debe usar el modelo'); } };
  return chatService.procesarMensaje(EMPLEADO, mensaje);
}

test('un vendedor de una sede no ve las ventas que ese producto tuvo en otra', async () => {
  const r = await preguntar('cuanto he vendido de gaseosa', miembro('VENDEDOR', NORTE));
  assert.match(r, /se vendieron 3 unidades de Gaseosa, por un total de \$30\./);
});

test('un vendedor de toda la PYME sigue viendo la suma de sus sedes', async () => {
  const r = await preguntar('cuanto he vendido de gaseosa', miembro('VENDEDOR', null));
  assert.match(r, /se vendieron 103 unidades de Gaseosa, por un total de \$1030\./);
});

test('un administrador ve las ventas de todas las sedes', async () => {
  const ventas = await ventasService.historialProducto({ id: 1, rol: 'ADMIN' }, 1);
  assert.equal(ventas.reduce((s, v) => s + v.cantidad, 0), 103);
});

test('analista en una sede y vendedor en otra: los márgenes son solo de la primera', async () => {
  const r = await preguntar('cual es el producto mas rentable', miembro('ANALISTA', NORTE), miembro('VENDEDOR', SUR));
  assert.match(r, /Gaseosa, con un margen de \$15 /);
  assert.doesNotMatch(r, /Jabon/);
});

test('vendedor en una sede e inventario en otra: las ventas son solo de la primera', async () => {
  const roles = [miembro('VENDEDOR', NORTE), miembro('INVENTARIO', SUR)];
  assert.equal(await preguntar('cuanto vendi hoy', ...roles), 'Hoy vendiste $30 en 1 venta.');
  assert.equal(await preguntar('cuanto he vendido de jabon', ...roles), SIN_PERMISO);
  assert.doesNotMatch(await preguntar('cual es el producto mas vendido', ...roles), /Jabon/);
});

test('un rol extra también da acceso a las ventas de su sede', async () => {
  const r = await preguntar('cuanto he vendido de jabon', miembro('INVENTARIO', SUR, ['VENDEDOR']));
  assert.match(r, /se vendieron 7 unidades de Jabon/);
});
