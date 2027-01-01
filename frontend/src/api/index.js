import client from './client';

export const authApi = {
  login: (data) => client.post('/auth/login', data),
  register: (data) => client.post('/auth/register', data),
  logout: () => client.post('/auth/logout'),
  me: () => client.get('/auth/me'),
  updateMe: (data) => client.put('/auth/me', data),
  forgotPassword: (data) => client.post('/auth/forgot-password', data),
  resetPassword: (data) => client.post('/auth/reset-password', data),
  verifyEmail: (data) => client.post('/auth/verify-email', data),
};

// Crear/borrar/abandonar una PYME o aceptar una invitación cambia los roles
// del usuario: el menú (Layout) escucha este evento y recarga sus pestañas.
export const PYMES_CAMBIARON = 'pymes-cambiaron';
const avisarPymes = async (promesa) => {
  const res = await promesa;
  window.dispatchEvent(new Event(PYMES_CAMBIARON));
  return res;
};

export const pymesApi = {
  list: (params) => client.get('/pymes', { params }),
  create: (data) => avisarPymes(client.post('/pymes', data)),
  update: (id, data) => avisarPymes(client.put(`/pymes/${id}`, data)),
  remove: (id) => avisarPymes(client.delete(`/pymes/${id}`)),
  leave: (id) => avisarPymes(client.delete(`/pymes/${id}/membresia`)),
  miembros: {
    list: (pymeId) => client.get(`/pymes/${pymeId}/miembros`),
    invite: (pymeId, data) => client.post(`/pymes/${pymeId}/miembros`, data),
    update: (pymeId, miembroId, data) => client.patch(`/pymes/${pymeId}/miembros/${miembroId}`, data),
    remove: (pymeId, miembroId) => client.delete(`/pymes/${pymeId}/miembros/${miembroId}`),
  },
  sedes: {
    list: (pymeId) => client.get(`/pymes/${pymeId}/sedes`),
    destino: (pymeId, capacidad) => client.get(`/pymes/${pymeId}/sedes/destino`, { params: { capacidad } }),
    create: (pymeId, data) => client.post(`/pymes/${pymeId}/sedes`, data),
    update: (pymeId, sedeId, data) => client.put(`/pymes/${pymeId}/sedes/${sedeId}`, data),
    remove: (pymeId, sedeId) => client.delete(`/pymes/${pymeId}/sedes/${sedeId}`),
  },
  mensajes: {
    listEnviados: (pymeId) => client.get(`/pymes/${pymeId}/mensajes`),
    enviar: (pymeId, data) => client.post(`/pymes/${pymeId}/mensajes`, data),
  },
};

export const invitacionesApi = {
  list: () => client.get('/invitaciones'),
  aceptar: (id) => avisarPymes(client.post(`/invitaciones/${id}/aceptar`)),
  rechazar: (id) => client.post(`/invitaciones/${id}/rechazar`),
};

export const mensajesApi = {
  list: (params) => client.get('/mensajes', { params }),
  marcarLeido: (id) => client.post(`/mensajes/${id}/leido`),
};

export const notificacionesApi = {
  resumen: () => client.get('/notificaciones'),
  decisiones: () => client.get('/notificaciones/decisiones'),
  descartarDecision: (id) => client.post(`/notificaciones/decisiones/${id}/visto`),
};

export const productosApi = {
  list: (params) => client.get('/productos', { params }),
  create: (data) => client.post('/productos', data),
  importar: (data) => client.post('/productos/importar', data),
  update: (id, data) => client.put(`/productos/${id}`, data),
  remove: (id) => client.delete(`/productos/${id}`),
};

export const inventarioApi = {
  list: (params) => client.get('/inventario', { params }),
  update: (id, data) => client.put(`/inventario/${id}`, data),
  ajuste: (data) => client.post('/inventario/ajustes', data),
  ajustes: (params) => client.get('/inventario/ajustes', { params }),
};

export const rendimientoApi = {
  get: (params) => client.get('/rendimiento', { params }),
  iniciarPiloto: (pymeId) => client.post('/rendimiento/piloto', { pymeId }),
};

export const ventasApi = {
  list: (params) => client.get('/ventas', { params }),
  create: (data) => client.post('/ventas', data),
};

export const facturasApi = {
  list: (params) => client.get('/facturas', { params }),
  create: (data) => client.post('/facturas', data),
};

export const prediccionesApi = {
  list: (params) => client.get('/predicciones', { params }),
  generarTodo: (params) => client.post('/predicciones/generar', null, { params }),
  generarProducto: (productoId) => client.post(`/predicciones/generar/${productoId}`),
};

export const dashboardApi = {
  get: (params) => client.get('/dashboard', { params }),
};

export const contabilidadApi = {
  get: (params) => client.get('/contabilidad', { params }),
};

export const gastosApi = {
  list: (params) => client.get('/gastos', { params }),
  create: (data) => client.post('/gastos', data),
  update: (id, data) => client.put(`/gastos/${id}`, data),
  remove: (id) => client.delete(`/gastos/${id}`),
  duplicarMes: (data) => client.post('/gastos/duplicar-mes', data),
};

export const reordenApi = {
  list: (params) => client.get('/reorden', { params }),
};

// El chat puede crear productos: la pantalla abierta debajo recarga su lista.
export const PRODUCTOS_CAMBIARON = 'productos-cambiaron';

export const chatApi = {
  enviar: async (mensaje, pymeId, config) => {
    const res = await client.post('/chat', { mensaje, ...(pymeId ? { pymeId: Number(pymeId) } : {}) }, config);
    if (res.productoCreado) window.dispatchEvent(new Event(PRODUCTOS_CAMBIARON));
    return res;
  },
  limpiarHistorial: () => client.delete('/chat/historial'),
};

// Solo para el ADMIN global.
export const leccionesApi = {
  list: () => client.get('/lecciones'),
  create: (data) => client.post('/lecciones', data),
  update: (id, data) => client.put(`/lecciones/${id}`, data),
  remove: (id) => client.delete(`/lecciones/${id}`),
  probar: (pregunta) => client.post('/lecciones/probar', { pregunta }),
  preguntas: () => client.get('/lecciones/preguntas'),
  descartarPregunta: (id) => client.delete(`/lecciones/preguntas/${id}`),
};
