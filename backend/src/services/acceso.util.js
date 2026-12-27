const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const { CAPACIDADES, ocultarCostoVenta } = require('./permisos');

const SIN_CAPACIDAD = 'Tu rol no tiene permiso para esta acción';

// Condiciones OR que describen todo lo que el usuario puede ver a nivel
// pyme+sede: ADMIN sin restricción, dueño histórico ve toda su(s) pyme(s),
// cada membresía sin sedeId ve toda la pyme, y con sedeId solo esa sede.
// Detalle interno de accesoWhere (abajo) — no usar directo en un `where`,
// devuelve [{}] para ADMIN y eso rompe si se pega crudo en un OR.
//
// Con `capacidad`, solo cuentan las membresías cuyo rol la da: alguien puede ser
// analista en una sede y vendedor en otra de la misma PYME.
const accesoCondiciones = async (user, capacidad = null) => {
  if (user.rol === 'ADMIN') return [{}];

  const [pymesPropias, membresias] = await Promise.all([
    prisma.pyme.findMany({ where: { userId: user.id }, select: { id: true } }),
    prisma.pyme_membresia.findMany({
      where: { userId: user.id, activo: true, estado: 'ACEPTADA' },
      include: { rolesExtra: true },
    }),
  ]);

  const condiciones = pymesPropias.map((p) => ({ pymeId: p.id }));
  for (const m of membresias) {
    const roles = [m.rol, ...m.rolesExtra.map((r) => r.rol)];
    if (capacidad && !roles.some((rol) => CAPACIDADES[rol]?.[capacidad])) continue;
    condiciones.push(m.sedeId ? { pymeId: m.pymeId, sedeId: m.sedeId } : { pymeId: m.pymeId });
  }

  return condiciones.length ? condiciones : [{ pymeId: -1 }];
};

// Fragmento de `where` listo para spreadear (no un array para pegar en OR):
// {} sin restricción para ADMIN, { OR: [...] } para el resto. `accesoCondiciones`
// nunca debe usarse directo como `OR: await accesoCondiciones(user)` — Prisma
// compila un OR con un objeto vacío como `1=0` (nada), no como "sin filtro",
// así que esa forma dejaba al ADMIN sin ver nada en ninguna consulta.
// `relacion` envuelve cada condición bajo ese campo (p. ej. 'producto' en
// inventario, que no tiene pymeId propio).
const accesoWhere = async (user, relacion, capacidad = null) => {
  if (user.rol === 'ADMIN') return {};
  const condiciones = await accesoCondiciones(user, capacidad);
  return { OR: relacion ? condiciones.map((c) => ({ [relacion]: c })) : condiciones };
};

// Mismo criterio que accesoWhere, para una entidad ya cargada: ¿la cubre alguna
// de las condiciones de accesoCondiciones?
const cumpleAcceso = (entidad, condiciones) =>
  condiciones.some((c) => Object.entries(c).every(([campo, valor]) => entidad[campo] === valor));

// Chequeo puntual sobre una entidad ya cargada (debe traer pymeId, sedeId y
// pyme.userId). Usado en getById/update/remove donde ya se tiene el registro.
const tieneAcceso = async (entidad, user) => {
  if (user.rol === 'ADMIN') return true;
  if (entidad.pyme?.userId === user.id) return true;

  const membresia = await prisma.pyme_membresia.findFirst({
    where: { pymeId: entidad.pymeId, userId: user.id, activo: true, estado: 'ACEPTADA' },
  });
  if (!membresia) return false;
  if (membresia.sedeId && entidad.sedeId && membresia.sedeId !== entidad.sedeId) return false;
  return true;
};

// Sanea el sedeId pedido por query/body contra la restricción real del
// usuario para esa pyme: si su membresía lo limita a una sede, esa manda sin
// importar qué haya pedido (evita que cambie el query param a mano).
const resolverSedeId = async (pymeId, user, sedeIdSolicitado) => {
  if (!pymeId || user.rol === 'ADMIN') {
    return sedeIdSolicitado ? Number(sedeIdSolicitado) : undefined;
  }

  const pyme = await prisma.pyme.findUnique({ where: { id: Number(pymeId) } });
  if (pyme?.userId === user.id) {
    return sedeIdSolicitado ? Number(sedeIdSolicitado) : undefined;
  }

  const membresia = await prisma.pyme_membresia.findFirst({
    where: { pymeId: Number(pymeId), userId: user.id, activo: true, estado: 'ACEPTADA' },
  });
  if (membresia?.sedeId) return membresia.sedeId;

  return sedeIdSolicitado ? Number(sedeIdSolicitado) : undefined;
};

// ¿Alguna membresía del usuario en esta PYME, en cualquier sede, da la capacidad?
const tieneCapacidadEnAlgunaSede = async (user, pymeId, capacidad) => {
  const condiciones = await accesoCondiciones(user, capacidad);
  return condiciones.some((c) => c.pymeId === undefined || c.pymeId === Number(pymeId));
};

// `where` de una consulta que exige una capacidad: solo las PYMES y sedes donde
// el rol del usuario la da (puede tener roles distintos en cada una). Con
// `pymeId` puntual sin la capacidad es un 403; en "todas mis PYMES" las que no
// la dan simplemente no aparecen. Cuenta todas las membresías de la persona, no
// solo la primera; pedir una `sedeId` sin permiso da vacío, porque se suma (AND)
// a las condiciones de acceso.
const alcanceConCapacidad = async (user, capacidad, { pymeId, sedeId } = {}) => {
  if (pymeId && !(await tieneCapacidadEnAlgunaSede(user, pymeId, capacidad))) {
    throw new ApiError(403, SIN_CAPACIDAD);
  }
  return {
    ...(await accesoWhere(user, null, capacidad)),
    ...(pymeId ? { pymeId: Number(pymeId) } : {}),
    ...(sedeId ? { sedeId: Number(sedeId) } : {}),
  };
};

// Para guardar: exige que alguna membresía dé la capacidad justo en la sede de la
// entidad ({ pymeId, sedeId }). Sin sede, solo vale un rol en toda la PYME.
const exigirCapacidadEnSede = async (user, entidad, capacidad) => {
  if (!cumpleAcceso(entidad, await accesoCondiciones(user, capacidad))) {
    throw new ApiError(403, SIN_CAPACIDAD);
  }
};

// Igual, para la sede de destino que pide el cliente: además debe ser de esa PYME.
const exigirSedeDestino = async (user, { pymeId, sedeId }, capacidad) => {
  await exigirCapacidadEnSede(user, { pymeId, sedeId }, capacidad);
  if (sedeId !== null && !(await prisma.sede.findFirst({ where: { id: sedeId, pymeId } }))) {
    throw new ApiError(400, 'La sede no pertenece a esta PYME');
  }
};

// Sede donde se crea un registro. Sin sede pedida: toda la PYME (null) si el rol
// la cubre; si no, la primera sede donde el rol da la capacidad.
const resolverSedeDestino = async (user, { pymeId, sedeId }, capacidad) => {
  if (sedeId) {
    const pedida = Number(sedeId);
    await exigirSedeDestino(user, { pymeId, sedeId: pedida }, capacidad);
    return pedida;
  }
  const condiciones = await accesoCondiciones(user, capacidad);
  if (cumpleAcceso({ pymeId, sedeId: null }, condiciones)) return null;
  const propia = condiciones.find((c) => c.pymeId === pymeId);
  if (!propia) throw new ApiError(403, SIN_CAPACIDAD);
  return propia.sedeId;
};

// Quita el costo de las ventas (con su producto incluido) que el usuario no puede
// ver. Mira la sede de la venta y la actual del producto, que pudo cambiar.
const ocultarCostosDeVentas = async (user, ventas) => {
  const condiciones = await accesoCondiciones(user, 'verCostoProducto');
  return ventas.map((v) => (
    cumpleAcceso(v, condiciones) && cumpleAcceso(v.producto, condiciones) ? v : ocultarCostoVenta(v)
  ));
};

module.exports = {
  accesoCondiciones, accesoWhere, alcanceConCapacidad, cumpleAcceso, tieneAcceso,
  tieneCapacidadEnAlgunaSede, resolverSedeId, exigirCapacidadEnSede, exigirSedeDestino,
  resolverSedeDestino, ocultarCostosDeVentas,
};
