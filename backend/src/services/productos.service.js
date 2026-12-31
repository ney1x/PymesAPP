const prisma = require('../lib/prisma');
const ApiError = require('../utils/ApiError');
const iaSync = require('../lib/iaSync');
const { registrarStock } = require('../lib/stockDiario.util');
const { guardarSiNoCambio } = require('./inventario.service');
const {
  accesoCondiciones, accesoWhere, cumpleAcceso, tieneAcceso,
  exigirCapacidadEnSede, exigirSedeDestino, resolverSedeDestino,
} = require('./acceso.util');
const { ocultarCosto } = require('./permisos');
const { UNIDADES_GRANEL, factorDeProducto } = require('../lib/unidades.util');
const { ACTIVO, esInactivo } = require('../lib/productoActivo.util');

// Únicos campos que se aceptan del cliente. `pymeId` y `sedeId` van aparte porque
// exigen permiso en el destino; el resto del body (id, relaciones) se ignora.
// `estado` tampoco: solo cambia al eliminar. Una pantalla abierta desde antes lo
// manda en ACTIVO y reviviría un producto eliminado.
const CAMPOS_PRODUCTO = [
  'nombre', 'descripcion', 'codigo', 'categoria', 'precioVenta', 'costo', 'leadTimeDias', 'stockSeguridad',
  'granel', 'unidadVenta', 'unidadesPorCaja', 'codigoCaja', 'precioCaja', 'costoCaja',
];
const CAMPOS_INVENTARIO = ['stockActual', 'stockMinimo', 'stockMaximo', 'ubicacion'];

const elegir = (data, campos) => Object.fromEntries(campos.filter((c) => c in data).map((c) => [c, data[c]]));

// Presentación en caja: `unidadesPorCaja` >= 2 la habilita; si no, los tres
// campos de caja se anulan (un producto sin caja no arrastra precio/código de
// caja huérfanos). Números inválidos o vacíos -> null.
const FACTOR_CAJA_MINIMO = 2;

const normalizarCamposCaja = (data) => {
  const n = Math.floor(Number(data.unidadesPorCaja));
  const unidadesPorCaja = Number.isFinite(n) && n >= FACTOR_CAJA_MINIMO ? n : null;

  const numero = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : null;
  };
  const texto = (v) => {
    const s = String(v ?? '').trim();
    return s || null;
  };

  return {
    ...data,
    unidadesPorCaja,
    codigoCaja: unidadesPorCaja ? texto(data.codigoCaja) : null,
    precioCaja: unidadesPorCaja ? numero(data.precioCaja) : null,
    costoCaja: unidadesPorCaja ? numero(data.costoCaja) : null,
  };
};

// Venta a granel: `granel` solo cuenta si viene con una `unidadVenta` válida
// (kg | lb | oz | g | L | ml). Granel y caja son excluyentes — un producto a
// granel no arrastra config de caja.
const normalizarGranel = (data) => {
  const granelPedido = data.granel === true || data.granel === 'true' || data.granel === 1;
  const unidadVenta =
    granelPedido && UNIDADES_GRANEL.includes(data.unidadVenta) ? data.unidadVenta : null;
  const esGranel = granelPedido && !!unidadVenta;

  return {
    ...data,
    granel: esGranel,
    unidadVenta: esGranel ? unidadVenta : null,
    ...(esGranel
      ? { unidadesPorCaja: null, codigoCaja: null, precioCaja: null, costoCaja: null }
      : {}),
  };
};

// El código de caja comparte espacio de nombres con el código de unidad: la
// pistola escanea uno solo y tiene que resolver a un producto sin ambigüedad.
const validarCodigoCaja = async (pymeId, codigoCaja, codigoUnidad, productoIdActual = null) => {
  if (!codigoCaja) return;
  if (codigoCaja === codigoUnidad) {
    throw new ApiError(400, 'El código de caja no puede ser igual al código de unidad');
  }
  const choque = await prisma.producto.findFirst({
    where: {
      pymeId: Number(pymeId),
      ...ACTIVO,
      ...(productoIdActual ? { id: { not: Number(productoIdActual) } } : {}),
      OR: [{ codigo: codigoCaja }, { codigoCaja }],
    },
  });
  if (choque) {
    throw new ApiError(400, `El código de caja "${codigoCaja}" ya está en uso por "${choque.nombre}"`);
  }
};

const findOwned = async (id, user) => {
  const producto = await prisma.producto.findUnique({
    where: { id: Number(id) },
    include: { pyme: true },
  });
  if (!producto) throw new ApiError(404, 'Producto no encontrado');
  if (!(await tieneAcceso(producto, user))) {
    throw new ApiError(403, 'No tiene acceso a este producto');
  }
  return producto;
};

const findEditable = async (id, user) => {
  const producto = await prisma.producto.findUnique({ where: { id: Number(id) }, include: { pyme: true } });
  if (!producto || esInactivo(producto)) throw new ApiError(404, 'Producto no encontrado');
  await exigirCapacidadEnSede(user, producto, 'gestionarProductos');
  return producto;
};

const list = async (user, { pymeId, sedeId, search } = {}) => {
  const where = {
    ...(await accesoWhere(user)),
    ...ACTIVO,
    ...(pymeId ? { pymeId: Number(pymeId) } : {}),
    ...(sedeId ? { sedeId: Number(sedeId) } : {}),
    ...(search ? { nombre: { contains: search } } : {}),
  };

  const productos = await prisma.producto.findMany({
    where,
    include: {
      inventario: true,
      _count: { select: { ventas: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const condicionesCosto = await accesoCondiciones(user, 'verCostoProducto');
  return productos.map((p) => (cumpleAcceso(p, condicionesCosto) ? p : ocultarCosto(p)));
};

const getById = async (id, user) => {
  const producto = await findOwned(id, user);
  const full = await prisma.producto.findUnique({
    where: { id: producto.id },
    include: { inventario: true, pyme: true },
  });
  if (!cumpleAcceso(full, await accesoCondiciones(user, 'verCostoProducto'))) ocultarCosto(full);
  return full;
};

const create = async (user, data) => {
  const { inventario } = data;
  const productoData = normalizarGranel(normalizarCamposCaja(elegir(data, CAMPOS_PRODUCTO)));

  const pyme = await prisma.pyme.findUnique({
    where: { id: Number(data.pymeId) },
  });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');
  const sedeId = await resolverSedeDestino(user, { pymeId: pyme.id, sedeId: data.sedeId }, 'gestionarProductos');

  const margen = productoData.precioVenta - productoData.costo;

  await validarCodigoCaja(pyme.id, productoData.codigoCaja, productoData.codigo);

  const creado = await prisma.$transaction(async (tx) => {
    const producto = await tx.producto.create({
      data: { ...productoData, pymeId: pyme.id, sedeId },
    });

    await tx.inventario.create({
      data: {
        productoId: producto.id,
        sedeId,
        stockActual: inventario?.stockActual ?? 0,
        stockMinimo: inventario?.stockMinimo ?? 5,
        stockMaximo: inventario?.stockMaximo ?? null,
        ubicacion: inventario?.ubicacion ?? null,
      },
    });

    return { ...producto, margen };
  });
  await registrarStock(prisma, [creado.id]);
  return creado;
};

const bulkCreate = async (user, { pymeId, sedeId: sedePedida, productos: filas }) => {
  const pyme = await prisma.pyme.findUnique({ where: { id: Number(pymeId) } });
  if (!pyme) throw new ApiError(404, 'PYME no encontrada');
  const sedeId = await resolverSedeDestino(user, { pymeId: pyme.id, sedeId: sedePedida }, 'gestionarProductos');
  const sede = sedeId ? await prisma.sede.findUnique({ where: { id: sedeId } }) : null;

  const resultado = { creados: 0, errores: [] };

  for (let i = 0; i < filas.length; i++) {
    const fila = filas[i] || {};
    const numeroFila = i + 2; // +1 encabezado, +1 base 1

    try {
      const nombre = String(fila.nombre || '').trim();
      if (!nombre) throw new Error('nombre es obligatorio');

      const precioVenta = Number(fila.precioVenta);
      if (!Number.isFinite(precioVenta) || precioVenta < 0) throw new Error('precioVenta inválido');

      const costo = Number(fila.costo);
      if (!Number.isFinite(costo) || costo < 0) throw new Error('costo inválido');

      const stockActual = Number.isFinite(Number(fila.stockActual)) ? Number(fila.stockActual) : 0;
      const stockMinimo = Number.isFinite(Number(fila.stockMinimo)) ? Number(fila.stockMinimo) : 5;
      const ventas = Number.isFinite(Number(fila.ventas)) ? Number(fila.ventas) : 0;
      const codigo = String(fila.codigo || '').trim() || `IMP-${Date.now()}-${i}`;
      const categoria = fila.categoria ? String(fila.categoria).trim() : null;

      const esGranel = ['1', 'si', 'sí', 'true', 'x', 'granel'].includes(
        String(fila.granel ?? '').trim().toLowerCase()
      );
      const { granel, unidadVenta, unidadesPorCaja, codigoCaja, precioCaja, costoCaja } =
        normalizarGranel(
          normalizarCamposCaja({
            granel: esGranel,
            unidadVenta: fila.unidadVenta,
            unidadesPorCaja: fila.unidadesPorCaja,
            codigoCaja: fila.codigoCaja,
            precioCaja: fila.precioCaja,
            costoCaja: fila.costoCaja,
          })
        );
      if (esGranel && !granel) throw new Error(`unidadVenta inválida para granel (usa ${UNIDADES_GRANEL.join(', ')})`);
      await validarCodigoCaja(pyme.id, codigoCaja, codigo);

      // En el archivo, el stock y las ventas de un granel van en libras, litros…
      // igual que en el formulario; se guardan en g/ml, y el precio de la venta
      // por g/ml (como en facturas.service).
      const factor = factorDeProducto({ granel, unidadVenta });
      const enBase = (v) => (granel ? Math.round(v * factor) : v);
      const cantidadVendida = Math.round(ventas * factor);

      const producto = await prisma.$transaction(async (tx) => {
        const creado = await tx.producto.create({
          data: {
            pymeId: pyme.id, sedeId, nombre, codigo, categoria, precioVenta, costo,
            granel, unidadVenta, unidadesPorCaja, codigoCaja, precioCaja, costoCaja,
          },
        });

        await tx.inventario.create({
          data: { productoId: creado.id, sedeId, stockActual: enBase(stockActual), stockMinimo: enBase(stockMinimo) },
        });

        if (ventas > 0) {
          await tx.venta.create({
            data: {
              pymeId: pyme.id,
              sedeId,
              productoId: creado.id,
              cantidad: cantidadVendida,
              ...(granel ? { presentacion: 'GRANEL' } : {}),
              precioUnitario: precioVenta / factor,
              costoUnitario: costo / factor,
              total: precioVenta * ventas,
            },
          });
        }

        return creado;
      });
      await registrarStock(prisma, [producto.id]);

      if (ventas > 0) {
        try {
          await iaSync.syncVenta({
            producto,
            pyme,
            sede,
            cantidad: cantidadVendida,
            precioUnitario: precioVenta / factor,
            fecha: new Date(),
          });
        } catch (err) {
          console.error('[iaSync]', err.message);
        }
      }

      resultado.creados += 1;
    } catch (err) {
      resultado.errores.push({ fila: numeroFila, motivo: err.message });
    }
  }

  return resultado;
};

const update = async (id, user, data) => {
  const producto = await findEditable(id, user);
  const rest = elegir(data, CAMPOS_PRODUCTO);
  const inventario = data.inventario ? elegir(data.inventario, CAMPOS_INVENTARIO) : null;

  // Mover el producto exige el permiso también en el destino. Al cambiar de PYME
  // la sede anterior deja de valer: queda sin sede salvo que se pida una.
  const pymeId = data.pymeId ? Number(data.pymeId) : producto.pymeId;
  const sedeActual = pymeId === producto.pymeId ? producto.sedeId : null;
  const sedePedida = data.sedeId ? Number(data.sedeId) : null;
  const sedeId = data.sedeId === undefined ? sedeActual : sedePedida;
  const cambiaDestino = pymeId !== producto.pymeId || sedeId !== producto.sedeId;
  if (cambiaDestino) await exigirSedeDestino(user, { pymeId, sedeId }, 'gestionarProductos');

  // Solo se tocan los campos de caja / granel si el request los trae (el form
  // de producto los manda siempre; "asignar código" desde el POS o la edición
  // rápida de stock no, y no deben borrar la config existente).
  const CAMPOS_CAJA = ['unidadesPorCaja', 'codigoCaja', 'precioCaja', 'costoCaja'];
  const CAMPOS_GRANEL = ['granel', 'unidadVenta'];
  const tocaCaja = CAMPOS_CAJA.some((k) => k in rest);
  const tocaGranel = CAMPOS_GRANEL.some((k) => k in rest);
  let productoData = tocaCaja ? normalizarCamposCaja(rest) : rest;
  if (tocaGranel) productoData = normalizarGranel(productoData);

  if (tocaCaja) {
    await validarCodigoCaja(
      pymeId,
      productoData.codigoCaja,
      productoData.codigo ?? producto.codigo,
      producto.id
    );
  }

  const stockAnterior = data.inventario?.stockAnterior;
  const updated = await prisma.$transaction(async (tx) => {
    if (inventario?.stockActual !== undefined && stockAnterior !== undefined) {
      await guardarSiNoCambio(tx, producto.id, inventario, stockAnterior);
    } else if (inventario) {
      await tx.inventario.upsert({
        where: { productoId: producto.id },
        update: inventario,
        create: {
          productoId: producto.id,
          sedeId,
          stockActual: inventario.stockActual ?? 0,
          stockMinimo: inventario.stockMinimo ?? 5,
          stockMaximo: inventario.stockMaximo ?? null,
          ubicacion: inventario.ubicacion ?? null,
        },
      });
    }
    return tx.producto.update({
      where: { id: producto.id, ...ACTIVO }, // pudo eliminarse mientras se editaba
      data: { ...productoData, ...(cambiaDestino ? { pymeId, sedeId } : {}) },
    });
  });
  if (inventario) await registrarStock(prisma, [producto.id]);

  return { ...updated, margen: updated.precioVenta - updated.costo };
};

// El código es único en la PYME, también frente a los inactivos: se le agrega una
// marca para que el original quede libre, como cuando el producto se borraba.
const LARGO_CODIGO = 191;
const codigoLiberado = ({ id, codigo }) => {
  const marca = ` (eliminado ${id})`;
  return codigo.slice(0, LARGO_CODIGO - marca.length) + marca;
};

const borrar = async ({ id }) => {
  try {
    await prisma.$transaction([
      // Primero el inventario, igual que una venta: en otro orden se bloquean entre sí.
      prisma.inventario.deleteMany({ where: { productoId: id } }),
      prisma.prediccion.deleteMany({ where: { productoId: id } }),
      prisma.producto.delete({ where: { id } }),
    ]);
    return true;
  } catch (err) {
    // Llave foránea: se vendió justo después de contar sus ventas. No se borró nada.
    if (err.code === 'P2003') return false;
    throw err;
  }
};

// Sin ventas se borra. Con ventas se desactiva: borrarlas cambiaría los ingresos y
// el margen ya registrados, y las facturas no cuadrarían con sus líneas.
const remove = async (id, user) => {
  const producto = await findEditable(id, user);
  const ventas = await prisma.venta.count({ where: { productoId: producto.id } });
  if (!ventas && (await borrar(producto))) return producto;
  return prisma.producto.update({
    where: { id: producto.id, ...ACTIVO },
    data: { estado: 'INACTIVO', codigo: codigoLiberado(producto) },
  });
};

module.exports = { list, getById, create, bulkCreate, update, remove };
