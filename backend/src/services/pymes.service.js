const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const { accesoCondiciones, cumpleAcceso } = require('./acceso.util');
const { exigirCapacidad, ocultarCosto } = require('./permisos');
const { ACTIVO } = require('../lib/productoActivo.util');

// Roles asignables a un miembro invitado. OWNER no está acá: se asigna solo
// al crear la PYME (pyme.userId), nunca por este flujo de invitación.
const ROLES_COMBINABLES = ['VENDEDOR', 'INVENTARIO', 'ANALISTA'];

// Lo único que se toma del cuerpo de la petición. Dueño, PYME de la sede, inicio
// del piloto y relaciones no se cambian por aquí: permitirían mover una sede a
// otro negocio o quedarse con registros ajenos.
const CAMPOS_PYME = ['nombre', 'tipo', 'sector', 'ciudad', 'direccion', 'telefono', 'descripcion'];
const CAMPOS_SEDE = ['nombre', 'direccion', 'ciudad', 'activa'];

const elegir = (data, campos) => Object.fromEntries(campos.filter((c) => c in data).map((c) => [c, data[c]]));

const rolesValidos = (roles) =>
  Array.isArray(roles) && roles.length >= 1 && roles.every((r) => ROLES_COMBINABLES.includes(r));

const scopeQuery = async (user) => {
  if (user.rol === 'ADMIN') return {};
  const membresias = await prisma.pyme_membresia.findMany({
    where: { userId: user.id, activo: true, estado: 'ACEPTADA' },
    select: { pymeId: true },
  });
  const pymeIds = membresias.map((m) => m.pymeId);
  return { OR: [{ userId: user.id }, { id: { in: pymeIds } }] };
};

const canAccess = async (pyme, user) => {
  if (user.rol === 'ADMIN') return true;
  if (pyme.userId === user.id) return true;
  const membresia = await prisma.pyme_membresia.findFirst({
    where: { pymeId: pyme.id, userId: user.id, activo: true, estado: 'ACEPTADA' },
  });
  return !!membresia;
};

// Lo que la app necesita para decidir qué mostrar. `misAccesos`: los roles en cada
// sede (null = toda la PYME), para los botones de un registro. `miRoles`: todos
// ellos juntos, para los menús. Una persona puede tener varias membresías.
const conAccesos = (pyme, misAccesos) => ({
  ...pyme,
  miRoles: [...new Set(misAccesos.flatMap((a) => a.roles))],
  misAccesos,
});
const ACCESO_TOTAL = [{ sedeId: null, roles: ['OWNER'] }];

const list = async (user, { search } = {}) => {
  const pymes = await prisma.pyme.findMany({
    where: {
      ...(await scopeQuery(user)),
      ...(search ? { nombre: { contains: search } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    include: {
      _count: { select: { productos: { where: ACTIVO }, ventas: true } },
    },
  });

  if (user.rol === 'ADMIN') {
    return pymes.map((p) => conAccesos(p, ACCESO_TOTAL));
  }

  const membresias = await prisma.pyme_membresia.findMany({
    where: { userId: user.id, pymeId: { in: pymes.map((p) => p.id) }, activo: true, estado: 'ACEPTADA' },
    include: { rolesExtra: true },
  });
  const accesosEn = (pymeId) => membresias
    .filter((m) => m.pymeId === pymeId)
    .map((m) => ({ sedeId: m.sedeId ?? null, roles: [m.rol, ...m.rolesExtra.map((r) => r.rol)] }));

  return pymes.map((p) => conAccesos(p, p.userId === user.id ? ACCESO_TOTAL : accesosEn(p.id)));
};

const getById = async (id, user) => {
  const pyme = await prisma.pyme.findUnique({
    where: { id: Number(id) },
    include: { productos: { where: ACTIVO, include: { inventario: true } } },
  });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');
  if (!(await canAccess(pyme, user))) throw new ApiError(403, 'No tiene acceso a esta PYME');

  // Mismo alcance que el listado de productos: solo las sedes del usuario, y
  // sin costo donde su rol no lo ve.
  const [visibles, conCosto] = await Promise.all([
    accesoCondiciones(user),
    accesoCondiciones(user, 'verCostoProducto'),
  ]);
  pyme.productos = pyme.productos
    .filter((p) => cumpleAcceso(p, visibles))
    .map((p) => (cumpleAcceso(p, conCosto) ? p : ocultarCosto(p)));
  return pyme;
};

const create = async (user, data) => {
  return prisma.pyme.create({
    data: { ...elegir(data, CAMPOS_PYME), userId: user.id },
  });
};

const update = async (id, user, data) => {
  const pyme = await prisma.pyme.findUnique({ where: { id: Number(id) } });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');
  if (!(await canAccess(pyme, user))) throw new ApiError(403, 'No tiene acceso a esta PYME');
  await exigirCapacidad(user, pyme.id, 'gestionarPyme');

  return prisma.pyme.update({ where: { id: pyme.id }, data: elegir(data, CAMPOS_PYME) });
};

const remove = async (id, user) => {
  const pyme = await prisma.pyme.findUnique({ where: { id: Number(id) } });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');
  if (!(await canAccess(pyme, user))) throw new ApiError(403, 'No tiene acceso a esta PYME');
  await exigirCapacidad(user, pyme.id, 'gestionarPyme');

  const productos = await prisma.producto.findMany({
    where: { pymeId: pyme.id },
    select: { id: true },
  });
  const productoIds = productos.map((p) => p.id);

  await prisma.$transaction([
    // Primero el inventario, igual que una venta: en otro orden se bloquean entre sí.
    prisma.inventario.deleteMany({ where: { productoId: { in: productoIds } } }),
    prisma.venta.deleteMany({ where: { pymeId: pyme.id } }),
    prisma.factura.deleteMany({ where: { pymeId: pyme.id } }),
    prisma.gasto.deleteMany({ where: { pymeId: pyme.id } }),
    prisma.prediccion.deleteMany({ where: { productoId: { in: productoIds } } }),
    prisma.producto.deleteMany({ where: { pymeId: pyme.id } }),
    prisma.pyme.delete({ where: { id: pyme.id } }),
  ]);

  return pyme;
};

// --- Miembros (equipo por PYME) ---

// El dueño es `pyme.userId`, no una fila de membresía: se agrega al inicio
// como OWNER para que Equipo muestre quién creó la PYME.
const listMiembros = async (pymeId) => {
  const [pyme, membresias] = await Promise.all([
    prisma.pyme.findUnique({
      where: { id: Number(pymeId) },
      include: { user: { select: { id: true, nombre: true, email: true } } },
    }),
    prisma.pyme_membresia.findMany({
      where: { pymeId: Number(pymeId), activo: true },
      include: {
        user: { select: { id: true, nombre: true, email: true } },
        sede: { select: { id: true, nombre: true } },
        rolesExtra: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  if (!pyme || membresias.some((m) => m.rol === 'OWNER')) return membresias;
  const owner = {
    id: `owner-${pyme.id}`,
    pymeId: pyme.id,
    userId: pyme.userId,
    rol: 'OWNER',
    estado: 'ACEPTADA',
    sedeId: null,
    sede: null,
    rolesExtra: [],
    createdAt: pyme.createdAt,
    user: pyme.user,
  };
  return [owner, ...membresias];
};

const exigirSedeDePyme = async (pymeId, sedeId) => {
  if (!sedeId) return; // toda la PYME
  const sede = await prisma.sede.findFirst({ where: { id: Number(sedeId), pymeId: Number(pymeId) } });
  if (!sede) throw new ApiError(400, 'La sede no pertenece a esta PYME');
};

// Invita por email: el usuario debe existir ya (registrado por su cuenta) —
// el OWNER no puede crear cuentas ajenas ni asignarles una clave temporal;
// solo puede dar acceso a alguien que ya tiene credenciales propias.
// `roles` es un array (1 a 3 de ROLES_COMBINABLES) — el primero se guarda en
// `rol`, el resto en `rolesExtra`, así una persona puede ser p. ej. VENDEDOR
// + ANALISTA a la vez.
const inviteMiembro = async (pymeId, invitador, { email, roles, sedeId }) => {
  if (!rolesValidos(roles)) throw new ApiError(400, 'Rol inválido');
  const [rol, ...extra] = roles;
  await exigirSedeDePyme(pymeId, sedeId);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new ApiError(404, 'No existe ninguna cuenta con ese correo. La persona debe registrarse primero.');
  }

  // Sin sede puede haber más de una fila (NULL no choca en el @@unique): basta
  // con que una esté vigente para no invitar de nuevo.
  const existentes = await prisma.pyme_membresia.findMany({
    where: { userId: user.id, pymeId: Number(pymeId), sedeId: sedeId ? Number(sedeId) : null },
  });
  if (existentes.some((m) => m.activo && m.estado !== 'RECHAZADA')) {
    throw new ApiError(409, 'Este usuario ya es miembro de la PYME o tiene una invitación pendiente');
  }

  const [existente] = existentes;
  if (existente) {
    // Rechazó, lo quitaron o se fue: reabrir la misma fila como invitación nueva
    // en vez de acumular filas muertas (el @@unique userId+pymeId+sedeId no lo
    // permitiría). `activo` y `estado` cambian juntos: activa pero ACEPTADA le
    // devolvería el acceso sin que acepte.
    const reabierta = await prisma.pyme_membresia.update({
      where: { id: existente.id },
      data: {
        rol,
        activo: true,
        estado: 'PENDIENTE',
        invitadoPorId: invitador.id,
        respondidoAt: null,
        decisionVistaPorOwner: true,
        rolesExtra: { deleteMany: {}, create: extra.map((r) => ({ rol: r })) },
      },
      include: { user: { select: { id: true, nombre: true, email: true } }, rolesExtra: true },
    });
    return { membresia: reabierta };
  }

  const membresia = await prisma.pyme_membresia.create({
    data: {
      userId: user.id,
      pymeId: Number(pymeId),
      sedeId: sedeId ? Number(sedeId) : null,
      rol,
      invitadoPorId: invitador.id,
      rolesExtra: { create: extra.map((r) => ({ rol: r })) },
    },
    include: { user: { select: { id: true, nombre: true, email: true } }, rolesExtra: true },
  });

  return { membresia };
};

const updateMiembro = async (pymeId, miembroId, { roles, sedeId }) => {
  const membresia = await prisma.pyme_membresia.findFirst({
    where: { id: Number(miembroId), pymeId: Number(pymeId) },
  });
  if (!membresia) throw new ApiError(404, 'Miembro no encontrado');
  if (roles && !rolesValidos(roles)) throw new ApiError(400, 'Rol inválido');
  const [rol, ...extra] = roles || [];
  await exigirSedeDePyme(pymeId, sedeId);

  return prisma.pyme_membresia.update({
    where: { id: membresia.id },
    data: {
      ...(roles ? { rol, rolesExtra: { deleteMany: {}, create: extra.map((r) => ({ rol: r })) } } : {}),
      ...(sedeId !== undefined ? { sedeId: sedeId ? Number(sedeId) : null } : {}),
    },
    include: { rolesExtra: true },
  });
};

const removeMiembro = async (pymeId, miembroId) => {
  const membresia = await prisma.pyme_membresia.findFirst({
    where: { id: Number(miembroId), pymeId: Number(pymeId) },
  });
  if (!membresia) throw new ApiError(404, 'Miembro no encontrado');
  if (membresia.rol === 'OWNER') throw new ApiError(400, 'No se puede eliminar al OWNER de la PYME');

  await prisma.pyme_membresia.update({ where: { id: membresia.id }, data: { activo: false } });
  return true;
};

// Autoservicio: un miembro invitado abandona la PYME por su cuenta, sin que
// el OWNER tenga que sacarlo desde Equipo. Mismo efecto que removeMiembro
// (activo: false), pero resuelto contra la membresía del propio usuario en
// vez de un miembroId — así "Mis PYMES" no necesita conocer el id interno
// de la membresía, solo el id de la PYME que ya tiene en pantalla.
// Cierra todas sus membresías aceptadas en esa PYME (puede tener una por sede);
// una invitación sin responder se deja para que la acepte o la rechace.
const leaveMembresia = async (pymeId, user) => {
  const vigentes = { pymeId: Number(pymeId), userId: user.id, activo: true, estado: 'ACEPTADA' };
  const membresias = await prisma.pyme_membresia.findMany({ where: vigentes });
  if (!membresias.length) throw new ApiError(404, 'No sos miembro de esta PYME');
  if (membresias.some((m) => m.rol === 'OWNER')) {
    throw new ApiError(400, 'El dueño no puede abandonar su propia PYME');
  }

  await prisma.pyme_membresia.updateMany({ where: vigentes, data: { activo: false } });
  return true;
};

// --- Sedes ---

const listSedes = async (pymeId) => {
  return prisma.sede.findMany({
    where: { pymeId: Number(pymeId) },
    orderBy: { createdAt: 'asc' },
  });
};

// Sedes donde el rol del usuario da la capacidad, para elegir dónde crear algo.
// `todaLaPyme`: además puede dejarlo sin sede.
const sedesDestino = async (user, pymeId, capacidad) => {
  const id = Number(pymeId);
  const [sedes, condiciones] = await Promise.all([listSedes(id), accesoCondiciones(user, capacidad)]);
  return {
    sedes: sedes.filter((s) => cumpleAcceso({ pymeId: id, sedeId: s.id }, condiciones)),
    todaLaPyme: cumpleAcceso({ pymeId: id, sedeId: null }, condiciones),
  };
};

const createSede = async (pymeId, data) => {
  return prisma.sede.create({
    data: {
      pymeId: Number(pymeId),
      nombre: data.nombre,
      direccion: data.direccion,
      ciudad: data.ciudad,
    },
  });
};

const updateSede = async (pymeId, sedeId, data) => {
  const sede = await prisma.sede.findFirst({ where: { id: Number(sedeId), pymeId: Number(pymeId) } });
  if (!sede) throw new ApiError(404, 'Sede no encontrada');
  return prisma.sede.update({ where: { id: sede.id }, data: elegir(data, CAMPOS_SEDE) });
};

const removeSede = async (pymeId, sedeId) => {
  const sede = await prisma.sede.findFirst({ where: { id: Number(sedeId), pymeId: Number(pymeId) } });
  if (!sede) throw new ApiError(404, 'Sede no encontrada');

  const totalSedes = await prisma.sede.count({ where: { pymeId: Number(pymeId) } });
  if (totalSedes <= 1) throw new ApiError(400, 'No se puede eliminar la única sede de la PYME');

  await prisma.sede.delete({ where: { id: sede.id } });
  return true;
};

module.exports = {
  list,
  getById,
  create,
  update,
  remove,
  listMiembros,
  inviteMiembro,
  updateMiembro,
  removeMiembro,
  leaveMembresia,
  listSedes, sedesDestino,
  createSede,
  updateSede,
  removeSede,
};
