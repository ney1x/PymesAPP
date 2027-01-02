const test = require('node:test');
const assert = require('node:assert/strict');
const { esPreguntaDeAyuda, textoAyuda } = require('./ayudaRol');
const { entenderConsulta } = require('./consultas');
const { normalizarTexto, interpretarMensaje } = require('../services/chat.service').__testables;

const de = (...roles) => textoAyuda([{ nombre: 'Tienda La Esquina', roles }]);

test('reconoce las formas de preguntar que se puede hacer', () => {
  for (const m of [
    '¿Qué puedo hacer?', 'que puedo hacer aqui', 'que puedo hacer con mi rol', 'que puedo ver',
    'que puedo preguntarte', 'que puedes hacer', 'que sabes hacer', 'que me puedes decir',
    'ayuda', 'ayudame', 'en que me ayudas', 'para que sirves', 'opciones', 'menu',
    'cual es mi rol', 'que rol tengo', 'que permisos tengo',
    'por que no puedo ver las ventas', 'no puedo ver el inventario', 'no me deja entrar a contabilidad',
  ]) assert.equal(esPreguntaDeAyuda(normalizarTexto(m)), true, m);
});

test('no confunde con ayuda una pregunta sobre el negocio', () => {
  for (const m of [
    'que puedo hacer para vender mas', 'que puedo pedir al proveedor', 'cuanta leche hay',
    'por que bajaron mis ventas', 'no puedo vender arroz', 'que productos estan bajos',
    'cuanto puedo ganar', 'ayudame a saber cuanta leche hay',
  ]) assert.equal(esPreguntaDeAyuda(normalizarTexto(m)), false, m);
});

test('el VENDEDOR ve lo suyo y lo que su rol no incluye', () => {
  const t = de('VENDEDOR');
  assert.match(t, /^Tu rol es Vendedor en Tienda La Esquina\./);
  const [puede, noPuede] = t.split('Tu rol no incluye');
  assert.match(puede, /cuánto vendí hoy/);
  assert.match(puede, /Registrar ventas/);
  assert.doesNotMatch(puede, /gané|resumen|crear producto|Invitar/);
  assert.match(noPuede, /ganancias y gastos/);
  assert.match(noPuede, /crear productos/);
  assert.match(noPuede, /predicciones/);
});

test('INVENTARIO crea productos y no consulta ventas; ANALISTA al reves', () => {
  const [inventario, sinInventario] = de('INVENTARIO').split('Tu rol no incluye');
  assert.match(inventario, /«crear producto»/);
  assert.match(sinInventario, /ventas/);
  const [analista, sinAnalista] = de('ANALISTA').split('Tu rol no incluye');
  assert.match(analista, /cuánto gané este mes/);
  assert.match(analista, /Registrar gastos/);
  assert.match(sinAnalista, /crear productos/);
});

test('los roles combinados suman lo que puede cada uno', () => {
  const t = de('VENDEDOR', 'ANALISTA');
  assert.match(t, /^Tus roles son Vendedor y Analista en/);
  assert.match(t, /Registrar ventas/);
  assert.match(t, /cuánto gané este mes/);
});

test('el dueño no tiene nada bloqueado', () => {
  const t = de('OWNER');
  assert.match(t, /Dueño/);
  assert.match(t, /Invitar/);
  assert.doesNotMatch(t, /no incluye/);
});

test('cada ejemplo que ofrece la ayuda se entiende', () => {
  const ejemplos = [...de('OWNER').matchAll(/«(.+?)»/g)].map((m) => m[1]);
  assert.ok(ejemplos.length >= 8);
  for (const ejemplo of ejemplos.filter((e) => e !== 'crear producto')) {
    const entendido = entenderConsulta(normalizarTexto(ejemplo)) || interpretarMensaje(ejemplo).intent !== 'UNKNOWN';
    assert.ok(entendido, ejemplo);
  }
});

test('con varios negocios dice el rol en cada uno', () => {
  const t = textoAyuda([{ nombre: 'Norte', roles: ['OWNER'] }, { nombre: 'Sur', roles: ['VENDEDOR'] }]);
  assert.match(t, /Norte: Dueño/);
  assert.match(t, /Sur: Vendedor/);
});

test('sin negocio explica como empezar', () => {
  const t = textoAyuda([]);
  assert.match(t, /Todavía no perteneces a ningún negocio/);
  assert.doesNotMatch(t, /undefined/);
});
