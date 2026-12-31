// Prueba del backend demo fuera del navegador: node demo/test-node.cjs
const Module = require('module');
const { shimPara } = require('./aliases.cjs');

const original = Module._resolveFilename;
Module._resolveFilename = function resolver(request, parent, ...rest) {
  if (parent && /backend[\\/]src|frontend[\\/]demo/.test(parent.filename || '')) {
    const directo = shimPara(request, null);
    if (directo) return directo;
    const resuelto = original.call(this, request, parent, ...rest);
    return shimPara(request, resuelto) || resuelto;
  }
  return original.call(this, request, parent, ...rest);
};

const { dispatch } = require('./server');

const call = async (method, url, data, params) => {
  const t = Date.now();
  const r = await dispatch({ method, url, data, params });
  const ms = Date.now() - t;
  const resumen = JSON.stringify(r.body).slice(0, 200);
  console.log(`${r.status} ${method} ${url} ${params ? JSON.stringify(params) : ''} ${ms}ms -> ${resumen}`);
  return r.body;
};

(async () => {
  const t0 = Date.now();
  await call('POST', '/auth/login', { email: 'dueno@pymesapp.demo', password: 'demo123' });
  console.log(`  (seed + login ${Date.now() - t0}ms)`);
  await call('GET', '/auth/me');
  const { pymes } = await call('GET', '/pymes');
  const pymeId = pymes[0].id;
  await call('GET', '/productos', null, { pymeId });
  await call('GET', '/inventario', null, { pymeId, alertas: 'true' });
  const dash = await call('GET', '/dashboard', null, { pymeId });
  console.log('  resumen', dash.data.resumen);
  console.log('  top', dash.data.topProductos.map((p) => p.nombre).join(', '));
  console.log('  ranking', dash.data.rankingRentabilidad.map((p) => `${p.nombre}:${Math.round(p.rentabilidadPredicha)}`).join(' | '));
  const cont = await call('GET', '/contabilidad', null, { pymeId, rango: 'este-mes' });
  console.log('  contab', cont.data.resumen);
  const cont3 = await call('GET', '/contabilidad', null, { pymeId, rango: 'trimestre' });
  console.log('  contab trimestre', cont3.data.resumen);
  await call('GET', '/gastos', null, { pymeId, rango: 'este-mes' });
  await call('GET', '/predicciones', null, { pymeId });
  const reo = await call('GET', '/reorden', null, { pymeId });
  console.log('  reorden', reo.reorden.filter((r) => r.comprar).map((r) => `${r.producto.nombre}:${r.cantidad}`).join(' | '));
  await call('GET', '/facturas', null, { pymeId });
  await call('GET', '/notificaciones');
  await call('GET', '/notificaciones/decisiones');
  await call('GET', '/mensajes');
  await call('GET', `/pymes/${pymeId}/miembros`);
  await call('GET', `/pymes/${pymeId}/sedes`);
  await call('GET', '/invitaciones');
  await call('POST', '/facturas', {
    pymeId,
    montoRecibido: 100000,
    lineas: [
      { productoId: 1, cantidad: 2, presentacion: 'UNIDAD' },
      { productoId: 15, cantidad: 1, presentacion: 'CAJA' },
      { productoId: 2, granel: { modo: 'IMPORTE', valor: 2000 } },
      { productoId: 4, granel: { modo: 'MEDIDA', valor: 1.5, unidad: 'lb' } },
    ],
  });
  await call('POST', '/facturas', { pymeId, lineas: [{ productoId: 19, cantidad: 999 }] });
  await call('POST', '/predicciones/generar', null, { pymeId });

  // Un guardado que falla no deja nada a medias (código repetido, con stock nuevo).
  const stockDe = async (id) => (await call('GET', '/inventario', null, { pymeId })).inventarios.find((i) => i.productoId === id).stockActual;
  const previo = await stockDe(1);
  const repetido = (await call('GET', '/productos/2')).producto.codigo;
  const fallido = await call('PUT', '/productos/1', { pymeId, codigo: repetido, inventario: { stockActual: previo + 7, stockAnterior: previo } });
  if (fallido.ok || (await stockDe(1)) !== previo) throw new Error('La transacción fallida dejó cambios');

  // Eliminar un producto vendido lo oculta sin tocar los ingresos.
  const ingresos = async () => (await call('GET', '/dashboard', null, { pymeId })).data.resumen.ingresos;
  const ingresosAntes = await ingresos();
  await call('DELETE', '/productos/15');
  const { productos: quedan } = await call('GET', '/productos', null, { pymeId });
  if (quedan.some((p) => p.id === 15) || (await ingresos()) !== ingresosAntes) throw new Error('Eliminar un producto cambió los ingresos o no lo ocultó');

  // Panel de Rendimiento: piloto, ajuste de merma, venta y reporte con datos crudos.
  await call('POST', '/rendimiento/piloto', { pymeId });
  await call('POST', '/inventario/ajustes', { productoId: 1, motivo: 'VENCIDO', cantidad: 2, nota: 'prueba' });
  await call('POST', '/inventario/ajustes', { productoId: 1, motivo: 'CONTEO', stockContado: 5 });
  await call('POST', '/facturas', { pymeId, lineas: [{ productoId: 1, cantidad: 5, presentacion: 'UNIDAD' }] });
  const rend = await call('GET', '/rendimiento', null, { pymeId, detalle: '1' });
  console.log('  rendimiento pronóstico', rend.data.pronostico.resumen);
  console.log('  rendimiento inventario', rend.data.inventario.resumen);
  console.log('  rendimiento negocio', rend.data.negocio.resumen, 'semanas', rend.data.negocio.semanas.length);
  console.log('  rendimiento datos', Object.fromEntries(Object.entries(rend.data.datos).map(([k, v]) => [k, v.length])));
  console.log('  avisos', rend.data.avisos);
  const sinPiloto = await call('GET', '/rendimiento', null, { pymeId, desde: new Date(Date.now() - 60 * 864e5).toISOString() });
  console.log('  60 días (con datos de ejemplo)', sinPiloto.data.pronostico.resumen, sinPiloto.data.pronostico.porMetodo.map((m) => m.metodo));

  const preguntas = [
    'hola',
    'cuanto stock hay de leche',
    'cual es el producto mas vendido',
    'y el menos?',
    'que productos debo pedir',
    'resumen del negocio',
    'cuanto gane este mes',
    'cual es el producto mas rentable',
    'deberia comprar mas arroz?',
    'predice la demanda de cerveza',
    'cuantas ventas tuvo la gaseosa',
  ];
  for (const m of preguntas) {
    const r = await call('POST', '/chat', { mensaje: m });
    console.log('   >', m, '=>', r && r.respuesta);
  }
  await call('POST', '/auth/logout');
  await call('POST', '/auth/login', { email: 'vendedor@pymesapp.demo', password: 'demo123' });
  await call('GET', '/dashboard', null, { pymeId });
  await call('GET', '/productos', null, { pymeId });
})().catch((e) => {
  console.error('FALLO', e);
  process.exit(1);
});
