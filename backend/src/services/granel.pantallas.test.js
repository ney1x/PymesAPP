/**
 * Conversiones de granel que usan las pantallas de Inventario, Alertas,
 * Contabilidad, Rendimiento y la exportación. No necesita navegador.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const app = () => import('../../../frontend/src/constants/unidades.js');
const ARROZ = { granel: true, unidadVenta: 'lb' };
const PANELA = { granel: false, unidadVenta: null };

test('formulario: los tres campos de stock de un granel se guardan en unidad base', async () => {
  const { stockDesdeForm } = await app();
  const form = { granel: true, unidadVenta: 'lb', stockActual: '60', stockMinimo: '10', stockSeguridad: '2.5' };
  assert.deepEqual(stockDesdeForm(form), { stockActual: 30000, stockMinimo: 5000, stockSeguridad: 1250 });
  assert.deepEqual(stockDesdeForm({ ...form, unidadVenta: 'L' }), { stockActual: 60000, stockMinimo: 10000, stockSeguridad: 2500 });
});

test('formulario: un producto por unidad se guarda igual, aunque conserve unidadVenta', async () => {
  const { stockDesdeForm } = await app();
  assert.deepEqual(
    stockDesdeForm({ granel: false, unidadVenta: 'lb', stockActual: '60', stockMinimo: 10, stockSeguridad: 5 }),
    { stockActual: 60, stockMinimo: 10, stockSeguridad: 5 }
  );
});

test('formulario: abrir y guardar sin tocar nada no cambia lo guardado', async () => {
  const { enUnidadVenta, stockDesdeForm, UNIDADES_GRANEL } = await app();
  for (const unidadVenta of UNIDADES_GRANEL) {
    for (const base of [0, 1, 5, 101, 1250, 33333]) {
      const visto = enUnidadVenta(base, { granel: true, unidadVenta });
      const form = { granel: true, unidadVenta, stockActual: visto, stockMinimo: visto, stockSeguridad: visto };
      assert.equal(stockDesdeForm(form).stockSeguridad, base, `${base} en ${unidadVenta}`);
    }
  }
});

test('alertas: las cantidades de un granel salen en su unidad de venta', async () => {
  const { partesCantidad, textoStock } = await app();
  assert.deepEqual(partesCantidad(2000, ARROZ), { valor: '4', unidad: 'lb' });
  assert.deepEqual(partesCantidad(8500.4, { granel: true, unidadVenta: 'kg' }), { valor: '8,5', unidad: 'kg' });
  assert.deepEqual(partesCantidad(12.6, PANELA), { valor: '13', unidad: 'uds' });
  assert.equal(textoStock(20, ARROZ), '0,04 lb'); // poco stock no se muestra como 0
  assert.equal(textoStock(7.4, PANELA), '7');
});

test('conteos: piezas y productos a granel se nombran por separado', async () => {
  const { textoPiezasYGranel } = await app();
  assert.equal(textoPiezasYGranel(25, 0), '25 unidades');
  assert.equal(textoPiezasYGranel(25, 1), '25 unidades y 1 producto a granel');
  assert.equal(textoPiezasYGranel(undefined, 2), '0 unidades y 2 productos a granel');
});
