/** Alta de productos conversada. Sin base de datos: las dependencias son simuladas. */
const test = require('node:test');
const assert = require('node:assert/strict');
const ApiError = require('../utils/ApiError');
const { crearAltaProducto, leerNumero, pideCrearProducto } = require('./crearProducto');

const USER = { id: 1, rol: 'COMERCIANTE' };
const TIENDA = { id: 7, nombre: 'La Esquina' };
const OTRA = { id: 8, nombre: 'El Centro' };
const SIN_SEDES = { sedes: [], todaLaPyme: true };

function preparar({ negocios = [TIENDA], sedes = SIN_SEDES, enUso = {}, crear, ahora } = {}) {
  const creados = [];
  const alta = crearAltaProducto({
    negocios: async () => negocios,
    sedes: async () => sedes,
    codigoEnUso: async (pymeId, codigo) => enUso[codigo] || null,
    crear: async (user, data) => {
      if (crear) await crear(data);
      creados.push(data);
      return { id: 99, ...data };
    },
    ahora,
  });
  const decir = async (mensajes, contexto) => {
    let r;
    for (const m of mensajes) r = await alta.atender(USER, m, contexto);
    return r;
  };
  return { alta, decir, creados };
}
const textos = (r) => (r.opciones || []).map((o) => o.texto);
const HASTA_RESUMEN = ['Quiero crear un producto', 'Arroz 1 kg', 'Por unidad', '4.500', '3200', '50', 'Generar código'];

test('reconoce el pedido de crear un producto y no las preguntas ni otras consultas', () => {
  for (const m of ['quiero crear un producto', 'Crear producto', 'hola, agrega un producto nuevo', '¿Me ayudas a crear un producto?',
    'necesito registrar otro producto', 'añadir producto', 'créame un producto por favor']) {
    assert.ok(pideCrearProducto(m), m);
  }
  for (const m of ['¿Cómo creo un producto?', '¿Dónde agrego un producto?', '¿Se puede crear un producto a granel?', 'cuántos productos tengo',
    'agrega 5 unidades al producto arroz', 'cuál es el producto más vendido', 'registrar una venta', 'importar productos']) {
    assert.equal(pideCrearProducto(m), null, m);
  }
});

test('toma el nombre del mismo mensaje, pero no una frase con precios', () => {
  assert.equal(pideCrearProducto('Crea un producto llamado Café Ñandú').nombre, 'Café Ñandú');
  assert.equal(pideCrearProducto('crear producto Aceite de oliva').nombre, 'Aceite de oliva');
  assert.equal(pideCrearProducto('crear producto arroz a 4500 que me cuesta 3200').nombre, undefined);
  assert.equal(pideCrearProducto('crear un producto en mi inventario').nombre, undefined);
});

test('lee precios como se escriben en Colombia y rechaza lo dudoso', () => {
  for (const [texto, n] of [['4500', 4500], ['$4.500', 4500], ['4,500 pesos', 4500], ['1.250.000', 1250000], ['4 mil', 4000],
    ['4,5 mil', 4500], ['1,5', 1.5], ['1.500,50', 1500.5], ['0', 0]]) assert.equal(leerNumero(texto), n, texto);
  for (const texto of ['', 'arroz', '-5', '4500 o 5000', '4.50.0', '1e5', 'NaN', '12 kilos']) assert.equal(leerNumero(texto), null, texto);
});

test('pide los datos uno por uno, muestra el resumen y no crea nada hasta confirmar', async () => {
  const { decir, creados } = preparar();
  const resumen = await decir(HASTA_RESUMEN);
  assert.equal(creados.length, 0);
  for (const esperado of [/La Esquina/, /Arroz 1 kg/, /\$4\.500/, /\$3\.200/, /50 unidades/]) assert.match(resumen.respuesta, esperado);
  assert.deepEqual(textos(resumen), ['Crear', 'Editar', 'Cancelar']);

  const fin = await decir(['Crear']);
  assert.equal(creados.length, 1);
  const { codigo, ...data } = creados[0];
  assert.match(codigo, /^2\d{12}$/);
  assert.deepEqual(data, {
    pymeId: 7, nombre: 'Arroz 1 kg', precioVenta: 4500, costo: 3200, granel: false, unidadVenta: null,
    inventario: { stockActual: 50, stockMinimo: 5 },
  });
  assert.equal(fin.producto.id, 99);
  assert.match(fin.respuesta, /Arroz 1 kg/);
});

test('confirmar dos veces no crea dos productos', async () => {
  const { decir, creados } = preparar();
  const r = await decir([...HASTA_RESUMEN, 'Crear', 'Crear']);
  assert.equal(creados.length, 1);
  assert.match(r.respuesta, /No hay ningún producto/);
});

test('a granel el stock se guarda en gramos y el precio queda por libra', async () => {
  const { decir, creados } = preparar();
  const r = await decir(['crear producto', 'Azúcar', 'Por libra', '2800', '2100', '60,5', '7701234567890']);
  assert.match(r.respuesta, /60,5 lb/);
  await decir(['sí']);
  const onza = preparar();
  await onza.decir(['crear producto', 'Canela', 'Por onza', '900', '500', '3', 'Generar código', 'Crear']);
  assert.deepEqual(onza.creados[0].inventario, { stockActual: 94, stockMinimo: 156 });
  assert.deepEqual(creados[0].inventario, { stockActual: 30250, stockMinimo: 2500 });
  assert.equal(creados[0].granel, true);
  assert.equal(creados[0].unidadVenta, 'lb');
  assert.equal(creados[0].codigo, '7701234567890');
});

test('un dato inválido se vuelve a pedir y no avanza', async () => {
  const { decir } = preparar();
  const precio = await decir(['crear producto', 'Arroz', 'Por unidad', 'caro']);
  assert.match(precio.respuesta, /precio/i);
  assert.match((await decir(['0'])).respuesta, /mayor que cero/);
  assert.match((await decir(['4500', '3200', '2,5'])).respuesta, /enter/);
  assert.match((await decir(['10 kilos'])).respuesta, /No entendí/);
});

test('avisa si el costo supera el precio', async () => {
  const { decir } = preparar();
  const r = await decir(['crear producto', 'Arroz', 'Por unidad', '3200', '4500', '5', 'Generar código']);
  assert.match(r.respuesta, /perderías dinero/);
});

test('cancelar descarta el borrador en cualquier paso', async () => {
  const { decir, creados } = preparar();
  assert.match((await decir(['crear producto', 'Arroz', 'cancelar'])).respuesta, /cancel/i);
  assert.equal(await decir(['Por unidad']), null);
  assert.equal(creados.length, 0);
});

test('editar cambia solo ese dato y vuelve al resumen', async () => {
  const { decir, creados } = preparar();
  const campos = await decir([...HASTA_RESUMEN, 'Editar']);
  assert.ok(textos(campos).includes('Stock mínimo'));
  const r = await decir(['Precio de venta', '5000']);
  assert.deepEqual(textos(r), ['Crear', 'Editar', 'Cancelar']);
  await decir(['Editar', 'Stock mínimo', '12', 'Crear']);
  assert.equal(creados[0].precioVenta, 5000);
  assert.equal(creados[0].costo, 3200);
  assert.equal(creados[0].inventario.stockMinimo, 12);
});

test('cambiar la forma de venta vuelve a pedir lo que dependía de ella', async () => {
  const { decir, creados } = preparar();
  const r = await decir([...HASTA_RESUMEN, 'Editar', 'Forma de venta', 'Por kilo']);
  assert.match(r.respuesta, /precio/i);
  await decir(['9000', '6000', '2', 'Crear']);
  assert.deepEqual(creados[0].inventario, { stockActual: 2000, stockMinimo: 5000 });
  assert.equal(creados[0].precioVenta, 9000);
});

test('con varios negocios pregunta cuál, salvo que haya uno elegido en pantalla', async () => {
  const { decir } = preparar({ negocios: [TIENDA, OTRA] });
  assert.deepEqual(textos(await decir(['crear producto'])), ['La Esquina', 'El Centro', 'Cancelar']);
  assert.match((await decir(['Otro lugar'])).respuesta, /No entendí/);
  assert.match((await decir(['el centro'])).respuesta, /cómo se llama/i);
  const elegido = preparar({ negocios: [TIENDA, OTRA] });
  assert.match((await elegido.decir(['crear producto'], { pymeId: 8 })).respuesta, /cómo se llama/i);
});

test('con muchos negocios no llena el chat de botones', async () => {
  const muchos = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, nombre: `Tienda ${i + 1}` }));
  const { decir } = preparar({ negocios: muchos });
  const r = await decir(['crear producto']);
  assert.equal(textos(r).length, 9);
  assert.match(r.respuesta, /escribe su nombre/);
  assert.match((await decir(['tienda 30'])).respuesta, /cómo se llama/i);
});

test('sin permiso no empieza, tampoco en el negocio elegido', async () => {
  const { decir } = preparar({ negocios: [] });
  assert.match((await decir(['crear producto'])).respuesta, /permiso/);
  assert.equal(await decir(['Arroz']), null);
  const ajeno = preparar();
  assert.match((await ajeno.decir(['crear producto'], { pymeId: 999 })).respuesta, /permiso/);
  const sinSede = preparar({ sedes: { sedes: [], todaLaPyme: false } });
  assert.match((await sinSede.decir(['crear producto'])).respuesta, /permiso/);
});

test('con varias sedes pregunta cuál y respeta "toda la PYME"', async () => {
  const sedes = { sedes: [{ id: 1, nombre: 'Norte' }, { id: 2, nombre: 'Sur' }], todaLaPyme: true };
  const resto = ['Arroz', 'Por unidad', '4500', '3200', '5', 'Generar código', 'Crear'];
  const a = preparar({ sedes });
  assert.deepEqual(textos(await a.decir(['crear producto'])), ['Norte', 'Sur', 'Toda la PYME (sin sede)', 'Cancelar']);
  await a.decir(['Sur', ...resto]);
  assert.equal(a.creados[0].sedeId, 2);
  const b = preparar({ sedes });
  await b.decir(['crear producto', 'Toda la PYME (sin sede)', ...resto]);
  assert.equal(b.creados[0].sedeId, null);
  const limitado = preparar({ sedes: { ...sedes, todaLaPyme: false } });
  assert.deepEqual(textos(await limitado.decir(['crear producto'])), ['Norte', 'Sur', 'Cancelar']);
});

test('un código ya usado se rechaza al escribirlo', async () => {
  const { decir } = preparar({ enUso: { 'ARZ-1': 'Arroz viejo' } });
  const r = await decir([...HASTA_RESUMEN.slice(0, -1), 'ARZ-1']);
  assert.match(r.respuesta, /Arroz viejo/);
  assert.deepEqual(textos(await decir(['ARZ-2'])), ['Crear', 'Editar', 'Cancelar']);
});

test('si crear falla, conserva el borrador y explica el motivo', async () => {
  const fallos = [Object.assign(new Error('unique'), { code: 'P2002' }), new ApiError(403, 'Sin permiso en la sede')];
  const { decir, creados } = preparar({ crear: async () => { if (fallos.length) throw fallos.shift(); } });
  assert.match((await decir([...HASTA_RESUMEN, 'Crear'])).respuesta, /código/);
  assert.match((await decir(['ARZ-9', 'Crear'])).respuesta, /Sin permiso en la sede/);
  await decir(['Crear']);
  assert.equal(creados.length, 1);
});

test('una pregunta a mitad del proceso no se guarda como dato', async () => {
  const { decir } = preparar();
  const r = await decir(['crear producto', '¿Cuánto stock hay de leche?']);
  assert.equal(r.interrupcion, true);
  assert.match(r.respuesta, /cómo se llama/i);
  assert.match((await decir(['Panela'])).respuesta, /Cómo lo vendes/);
});

test('el borrador vence y cada usuario tiene el suyo', async () => {
  let reloj = 0;
  const { alta, decir } = preparar({ ahora: () => reloj });
  await decir(['crear producto']);
  assert.equal(await alta.atender({ id: 2 }, 'Arroz'), null);
  reloj += 31 * 60 * 1000;
  assert.equal(await decir(['Arroz']), null);
});

test('un nombre vacío o demasiado largo no se acepta', async () => {
  const { decir } = preparar();
  assert.match((await decir(['crear producto', '...'])).respuesta, /nombre/i);
  assert.match((await decir(['a'.repeat(101)])).respuesta, /100/);
});
