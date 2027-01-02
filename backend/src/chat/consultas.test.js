const test = require('node:test');
const assert = require('node:assert/strict');
const { entenderConsulta, temaDe, limpiarNombre, categoriaEn } = require('./consultas');
const { normalizarTexto } = require('../services/chat.service').__testables;

const tabla = (casos) => {
  for (const [mensaje, tipo, producto] of casos) {
    const r = entenderConsulta(normalizarTexto(mensaje));
    assert.equal(r?.tipo ?? null, tipo, mensaje);
    if (producto !== undefined) assert.equal(r.producto, producto, mensaje);
  }
};

test('precio, costo, margen y datos de un producto', () => tabla([
  ['¿Cuánto cuesta la leche?', 'ficha', 'leche'],
  ['precio de la leche', 'ficha', 'leche'],
  ['a como esta el arroz', 'ficha', 'arroz'],
  ['cuanto vale la cerveza', 'ficha', 'cerveza'],
  ['a cuanto vendo los huevos', 'ficha', 'huevos'],
  ['precio de la caja de cerveza', 'ficha', 'cerveza'],
  ['codigo de la leche', 'ficha', 'leche'],
  ['que categoria es el atun', 'ficha', 'atun'],
  ['costo del arroz diana', 'costo', 'arroz diana'],
  ['cuanto me cuesta el arroz diana', 'costo', 'arroz diana'],
  ['margen de la cerveza', 'costo', 'cerveza'],
  ['cuanto gano con cada cerveza', 'costo', 'cerveza'],
  ['cuanto le gano al arroz', 'costo', 'arroz'],
]));

test('mas caro, mas barato y catalogo', () => tabla([
  ['el producto mas caro', 'precios'],
  ['que productos tienen el precio mas bajo', 'precios'],
  ['que productos no se han vendido', 'sin_movimiento'],
  ['que producto no se vende', 'sin_movimiento'],
  ['cuantos productos tengo', 'catalogo'],
  ['lista de productos', 'catalogo'],
  ['cuanto vale mi inventario', 'valor_inventario'],
  ['cuanta plata tengo en mercancia', 'valor_inventario'],
]));

test('ganancias y gastos con periodo; sin periodo lo decide primero el modelo', () => {
  tabla([
    ['cuanto gane hoy', 'ganancia'],
    ['cuanto gané el mes pasado', 'ganancia'],
    ['cuanta plata hice ayer', 'ganancia'],
    ['cuales son mis gastos', 'gasto'],
    ['en que gaste mas', 'gasto'],
    ['cuanto pago de arriendo', 'gasto'],
    ['quien gano el mundial', null],
  ]);
  for (const m of ['cuanto gane', '¿Cuáles son mis ganancias?', '¿Cuál es mi margen?', 'estoy perdiendo plata?']) {
    const r = entenderConsulta(normalizarTexto(m));
    assert.deepEqual([r?.tipo, r?.dudosa], ['ganancia', true], m);
  }
});

test('cuanto dura, predicciones y compras', () => tabla([
  ['cuando se me acaba el arroz', 'prediccion', 'arroz'],
  ['para cuantos dias me alcanza la leche', 'prediccion', 'leche'],
  ['prediccion de arroz diana', 'prediccion', 'arroz diana'],
  ['cuanta cerveza voy a vender', 'prediccion', 'cerveza'],
  ['que se va a vender mas la otra semana', 'prediccion', null],
  ['cuanto debo pedir de leche', 'compra', 'leche'],
  ['y cuanto pido de leche?', 'compra', 'leche'],
  ['cuanta cerveza pido', 'compra', 'cerveza'],
  ['deberia pedir huevos', 'compra', 'huevos'],
  ['que tengo que comprar', 'reorden'],
  ['que pido al proveedor', 'reorden'],
  ['hazme la lista de compras', 'reorden'],
]));

test('si un producto concreto esta bajo', () => tabla([
  ['¿el arroz está bajo?', 'stock', 'arroz'],
  ['¿está baja la leche?', 'stock', 'leche'],
  ['la leche esta por debajo del minimo?', 'stock', 'leche'],
  ['ya se acabo el cafe?', 'stock', 'cafe'],
]));

test('acciones que el chat no hace y preguntas sin dato guardado', () => {
  const accion = (m) => entenderConsulta(normalizarTexto(m))?.accion;
  assert.equal(accion('vende 2 leches'), 'venta');
  assert.equal(accion('registra una venta'), 'venta');
  assert.equal(accion('como registro una venta'), 'venta');
  assert.equal(accion('cambia el precio de la leche a 5000'), 'producto');
  assert.equal(accion('borra la leche'), 'producto');
  assert.equal(accion('agrega 10 leches al inventario'), 'stock');
  assert.equal(accion('invita a pedro'), 'equipo');
  assert.equal(accion('como invito a alguien'), 'equipo');
  assert.equal(accion('como importo productos de excel'), 'importar');
  assert.equal(accion('como cambio mi contraseña'), 'clave');
  tabla([
    ['quien vendio mas', 'sin_dato'],
    ['que dia vendo mas', 'sin_dato'],
    ['a que hora vendo mas', 'sin_dato'],
    ['cual fue mi mejor dia', 'sin_dato'],
    ['ultima venta', 'sin_dato'],
    ['quien es el proveedor de la leche', 'sin_dato'],
  ]);
});

test('sinonimos y giros del habla diaria', () => tabla([
  ['que precio tiene el atun', 'ficha', 'atun'],
  ['valor del pan frances', 'ficha', 'pan frances'],
  ['en cuanto compro la leche', 'costo', 'leche'],
  ['cuanto me dura el arroz', 'prediccion', 'arroz'],
  ['me alcanza la leche para el fin de semana?', 'prediccion', 'leche'],
  ['cuanto voy a necesitar de huevos', 'prediccion', 'huevos'],
  ['que hace falta comprar', 'reorden'],
  ['que tengo que surtir', 'reorden'],
  ['entonces cuanta pido?', 'compra_anterior'],
  ['que vendi ayer', 'ventas_total'],
  ['cuantos clientes atendi hoy', 'ventas_total'],
  ['ticket promedio', 'ventas_total'],
  ['cuanto me quedo este mes', 'ganancia'],
  ['que se vende mas los fines de semana', 'sin_dato'],
  ['anula la ultima venta', 'accion'],
  ['como vendo fiado', 'accion'],
  ['que es el stock minimo', 'concepto'],
]));

test('sin una regla exacta, el tema sale de las palabras', () => {
  for (const [m, tema] of [
    ['el cafe cuanto vale', 'ficha'], ['precio cafe', 'ficha'], ['cuanto cobro por un huevo', 'ficha'],
    ['hasta cuando me dura la leche', 'prediccion'], ['cuanta leche necesito para la semana', 'prediccion'],
    ['haz un pedido de leche', 'compra'], ['vendi algo de vino este mes', 'ventas'],
    ['cuanto papel higienico debo tener como minimo', 'stock'], ['cafe', 'ficha'],
  ]) assert.equal(temaDe(m), tema, m);
});

test('compara dos periodos y no toma un mes por un producto', () => {
  const r = entenderConsulta('vendi mas hoy o ayer');
  assert.equal(r.tipo, 'comparar_ventas');
  assert.deepEqual(r.periodos.map((p) => p.etiqueta), ['Hoy', 'Ayer']);
  tabla([
    ['cual fue la utilidad de noviembre', 'ganancia'],
    ['cuanto gane con la cerveza este mes', 'ganancia_producto', 'cerveza'],
    ['elimina la ultima venta', 'accion'],
    ['apunta que juan me debe 5000', 'accion'],
  ]);
});

test('mas giros: dejar, mover, traer y medios de pago', () => {
  const accion = (m) => entenderConsulta(normalizarTexto(m))?.accion;
  assert.equal(accion('como agrego un producto nuevo'), 'crear');
  assert.equal(accion('como le cambio el nombre a un producto'), 'producto');
  assert.equal(accion('como saco a un empleado'), 'equipo');
  assert.equal(accion('como cobro con nequi'), 'pago');
  tabla([
    ['que debo traer del mayorista', 'reorden'],
    ['como me fue ayer', 'ganancia'],
    ['cuanto he hecho hoy', 'ganancia'],
    ['cual fue la venta mas grande', 'sin_dato'],
  ]);
});

test('deja pasar lo que ya respondia el clasificador', () => {
  for (const m of [
    'cuanto stock tengo de arroz', 'cuanto tengo de gaseosa', 'cuanto tengo?', 'cuanto vendi hoy', 'ventas de leche', 'cual es el producto mas vendido',
    'cual es el producto mas rentable', 'que debo reordenar', 'que deberia comprar?', 'que debo comprar', 'deberia comprar mas?',
    'que productos estan bajos', 'dame un resumen', 'y el menos?', 'y de arroz?', 'hola', 'gracias', 'tengo huevos?',
    'y cuanto vendi?', 'ventas de ayer', 'cuanto me queda de arroz', 'cuanto he vendido de gaseosa', 'por que bajaron mis ventas', 'cuanto voy a vender mañana', 'asdfgh',
  ]) assert.equal(entenderConsulta(normalizarTexto(m)), null, m);
});

test('limpia articulos, empaques y verbos alrededor del nombre', () => {
  for (const [texto, esperado] of [
    ['la leche', 'leche'], ['cajas de cerveza tengo', 'cerveza'], ['libras de azucar quedan', 'azucar'],
    ['huevos se', 'huevos'], ['arroz diana', 'arroz diana'], ['caja', 'caja'], ['papel higienico x4', 'papel higienico x4'],
  ]) assert.equal(limpiarNombre(texto), esperado, texto);
});

test('reconoce una categoria del negocio en singular o plural', () => {
  const categorias = ['Bebidas', 'Lácteos', 'Aseo', 'Panadería'];
  assert.equal(categoriaEn('cual es la bebida mas vendida', categorias), 'Bebidas');
  assert.equal(categoriaEn('que lacteos tengo', categorias), 'Lácteos');
  assert.equal(categoriaEn('que productos de aseo estan bajos', categorias), 'Aseo');
  assert.equal(categoriaEn('cuanta leche hay', categorias), null);
});
