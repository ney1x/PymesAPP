const test = require('node:test');
const assert = require('node:assert/strict');
const { detectarDuda } = require('./dudas');
const { detectarIntencion } = require('../services/chat.service').__testables;

const esDato = (texto) => !['unknown', 'greeting', 'help', 'conversational'].includes(detectarIntencion(texto));
const detectar = (mensaje, opciones) => detectarDuda(mensaje, { esDato, ...opciones });

test('reconoce las dudas de uso y los consejos', () => {
  for (const m of [
    '¿Cómo registro una venta?', '¿Qué es el stock mínimo?', '¿Qué significa punto de reorden?', '¿Cómo puedo vender más arroz?',
    '¿Qué hago con un producto que no se vende?', 'como anulo una factura', 'Hola, ¿cómo invito a un vendedor?',
    'no sé cómo agregar un producto', '¿Me puedes decir cómo ajusto el inventario?', 'Explícame el margen bruto',
    '¿Para qué sirve el stock de seguridad?', '¿Qué son los ingresos?', '¿Cómo se calcula la predicción?',
    '¿Cómo vendo queso y pan?', '¿Cómo creo un producto y luego lo vendo?',
  ]) assert.deepEqual(detectar(m), { tipo: 'duda', duda: m }, m);
});

test('reconoce la duda aunque antes cuente lo que pasó, y otras formas de preguntar', () => {
  for (const m of [
    'Me equivoqué en una venta, ¿qué hago?', 'Tengo mis productos en un Excel, ¿los puedo subir?', '¿Dónde anoto el arriendo?',
    '¿A cuánto debería vender algo que me costó 3000?', '¿Qué diferencia hay entre margen bruto y utilidad neta?', '¿Se puede vender fiado?',
  ]) assert.deepEqual(detectar(m), { tipo: 'duda', duda: m }, m);
});

test('las preguntas sobre los datos del negocio siguen yendo a los datos', () => {
  for (const m of [
    '¿Cómo van mis ventas?', '¿Cómo va el negocio?', '¿Cómo están mis ventas?', '¿Cómo me fue ayer?', '¿Cómo cerré el mes?',
    'dime cómo van las ventas', 'hola, como estas?', '¿Qué es lo que más vendo?', '¿Cuál es mi producto más vendido?',
    '¿Cuánto stock tengo de arroz?', '¿Qué debo reordenar?', '¿Cómo estuvo la venta de hoy?', '¿Cómo quedó el stock de arroz?',
    '¿Cómo me puedes ayudar?', '¿Cómo puedes ayudarme?', 'arroz', 'gracias',
    '¿Dónde vendo más?', '¿Cuánto tengo de arroz, el que se puede vender suelto?', '¿Cuánto debería comprar de arroz?',
  ]) assert.equal(detectar(m), null, m);
});

test('separa el dato de la duda en una pregunta mixta, en cualquier orden', () => {
  assert.deepEqual(detectar('¿Cuánto stock tengo de arroz y cómo lo ajusto?'), {
    tipo: 'mixta', dato: '¿Cuánto stock tengo de arroz', duda: 'cómo lo ajusto?',
  });
  assert.deepEqual(detectar('¿Cómo ajusto el stock y cuánto tengo de arroz?'), {
    tipo: 'mixta', dato: 'cuánto tengo de arroz?', duda: '¿Cómo ajusto el stock',
  });
  assert.deepEqual(detectar('¿Cuánto vendí hoy? ¿Cómo anulo una venta?'), {
    tipo: 'mixta', dato: '¿Cuánto vendí hoy?', duda: '¿Cómo anulo una venta?',
  });
});

test('un seguimiento solo cuenta justo después de una duda', () => {
  assert.equal(detectar('¿Y si me equivoco?'), null);
  assert.deepEqual(detectar('¿Y si me equivoco?', { trasDuda: true }), { tipo: 'seguimiento', duda: '¿Y si me equivoco?' });
  assert.equal(detectar('¿Y cuánto stock tengo de arroz?', { trasDuda: true }), null);
  assert.equal(detectar('¿Y de gaseosa?', { trasDuda: true }), null);
});

test('"qué pasa si" es una duda; "qué pasa con mis ventas" sigue siendo un dato', () => {
  for (const m of ['¿Qué pasa con mis ventas si borro un producto?', '¿Qué pasa si me equivoco en una venta?', '¿Qué pasa cuando se vence algo?']) {
    assert.deepEqual(detectar(m), { tipo: 'duda', duda: m }, m);
  }
  for (const m of ['¿Qué pasa con mis ventas?', '¿Qué pasa con el arroz?', '¿Qué pasó con las ventas de ayer?']) assert.equal(detectar(m), null, m);
});
