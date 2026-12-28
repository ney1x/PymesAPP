/*
 * Prisma en memoria para el modo demo.
 *
 * Implementa el subconjunto de la API de Prisma Client que usan los
 * servicios del backend (findMany/findFirst/findUnique/count/create/
 * createMany/update/updateMany/upsert/delete/deleteMany/aggregate/groupBy/
 * $transaction) sobre arrays en memoria, persistidos en localStorage.
 * Así el backend real (rutas + servicios) corre tal cual dentro del
 * navegador, sin MySQL ni servidor.
 */

const STORAGE_KEY = 'pymesapp_demo_db_v1';

// Campos por modelo con su valor por defecto (null = opcional).
// `$now` = fecha actual al crear. Las relaciones se describen aparte.
const MODELS = {
  user: {
    fields: {
      id: null, nombre: null, email: null, password: null, rol: 'COMERCIANTE', telefono: null,
      resetCodeHash: null, resetCodeExpiresAt: null, resetCodeIntentos: 0,
      emailVerificado: false, verifCodeHash: null, verifCodeExpiresAt: null, verifCodeIntentos: 0,
      createdAt: '$now', updatedAt: '$now',
    },
    dates: ['resetCodeExpiresAt', 'verifCodeExpiresAt', 'createdAt', 'updatedAt'],
    relations: {
      pymes: { model: 'pyme', many: true, from: 'id', to: 'userId' },
      membresias: { model: 'pyme_membresia', many: true, from: 'id', to: 'userId' },
      invitaciones: { model: 'pyme_membresia', many: true, from: 'id', to: 'invitadoPorId' },
      mensajesEnviados: { model: 'mensaje', many: true, from: 'id', to: 'remitenteId' },
      mensajesRecibidos: { model: 'mensaje', many: true, from: 'id', to: 'destinatarioId' },
      gastosRegistrados: { model: 'gasto', many: true, from: 'id', to: 'registradoPorId' },
    },
  },
  pyme: {
    fields: {
      id: null, nombre: null, tipo: 'MINIMARKET', sector: null, ciudad: null, direccion: null,
      telefono: null, descripcion: null, userId: null, pilotoInicio: null, createdAt: '$now', updatedAt: '$now',
    },
    dates: ['pilotoInicio', 'createdAt', 'updatedAt'],
    relations: {
      productos: { model: 'producto', many: true, from: 'id', to: 'pymeId' },
      sedes: { model: 'sede', many: true, from: 'id', to: 'pymeId' },
      membresias: { model: 'pyme_membresia', many: true, from: 'id', to: 'pymeId' },
      mensajes: { model: 'mensaje', many: true, from: 'id', to: 'pymeId' },
      user: { model: 'user', from: 'userId', to: 'id' },
      ventas: { model: 'venta', many: true, from: 'id', to: 'pymeId' },
      facturas: { model: 'factura', many: true, from: 'id', to: 'pymeId' },
      gastos: { model: 'gasto', many: true, from: 'id', to: 'pymeId' },
    },
  },
  sede: {
    fields: {
      id: null, pymeId: null, nombre: null, direccion: null, ciudad: null, activa: true,
      createdAt: '$now', updatedAt: '$now',
    },
    dates: ['createdAt', 'updatedAt'],
    relations: {
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      productos: { model: 'producto', many: true, from: 'id', to: 'sedeId' },
      ventas: { model: 'venta', many: true, from: 'id', to: 'sedeId' },
      facturas: { model: 'factura', many: true, from: 'id', to: 'sedeId' },
      inventarios: { model: 'inventario', many: true, from: 'id', to: 'sedeId' },
      membresias: { model: 'pyme_membresia', many: true, from: 'id', to: 'sedeId' },
      gastos: { model: 'gasto', many: true, from: 'id', to: 'sedeId' },
    },
  },
  producto: {
    fields: {
      id: null, pymeId: null, sedeId: null, nombre: null, descripcion: null, codigo: null,
      categoria: null, precioVenta: null, costo: null, leadTimeDias: 7, stockSeguridad: 0,
      estado: 'ACTIVO', granel: false, unidadVenta: null, unidadesPorCaja: null, codigoCaja: null,
      precioCaja: null, costoCaja: null, createdAt: '$now', updatedAt: '$now',
    },
    dates: ['createdAt', 'updatedAt'],
    relations: {
      inventario: { model: 'inventario', from: 'id', to: 'productoId' },
      predicciones: { model: 'prediccion', many: true, from: 'id', to: 'productoId' },
      stockDiario: { model: 'stock_diario', many: true, from: 'id', to: 'productoId' },
      ajustes: { model: 'ajuste_inventario', many: true, from: 'id', to: 'productoId' },
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
      ventas: { model: 'venta', many: true, from: 'id', to: 'productoId' },
    },
  },
  inventario: {
    fields: {
      id: null, productoId: null, sedeId: null, stockActual: 0, stockMinimo: 5, stockMaximo: null,
      ubicacion: null, updatedAt: '$now',
    },
    dates: ['updatedAt'],
    relations: {
      producto: { model: 'producto', from: 'productoId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
    },
  },
  prediccion: {
    fields: {
      id: null, productoId: null, fecha: '$now', demandaPredicha: 0, nivelConfianza: 0,
      rentabilidadPredicha: 0, horizonteDias: 7, estado: 'PENDIENTE', metodo: null, createdAt: '$now',
    },
    dates: ['fecha', 'createdAt'],
    relations: {
      producto: { model: 'producto', from: 'productoId', to: 'id' },
    },
  },
  pyme_membresia: {
    fields: {
      id: null, userId: null, pymeId: null, sedeId: null, rol: null, estado: 'PENDIENTE',
      invitadoPorId: null, decisionVistaPorOwner: true, activo: true, createdAt: '$now', respondidoAt: null,
    },
    dates: ['createdAt', 'respondidoAt'],
    relations: {
      user: { model: 'user', from: 'userId', to: 'id' },
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
      invitadoPor: { model: 'user', from: 'invitadoPorId', to: 'id' },
      rolesExtra: { model: 'pyme_membresia_rol', many: true, from: 'id', to: 'membresiaId' },
    },
  },
  pyme_membresia_rol: {
    fields: { id: null, membresiaId: null, rol: null },
    dates: [],
    relations: {
      membresia: { model: 'pyme_membresia', from: 'membresiaId', to: 'id' },
    },
  },
  mensaje: {
    fields: {
      id: null, pymeId: null, remitenteId: null, destinatarioId: null, rolDestino: null,
      prioridad: 'NORMAL', envioLoteId: null, contenido: null, leido: false, createdAt: '$now',
    },
    dates: ['createdAt'],
    relations: {
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      remitente: { model: 'user', from: 'remitenteId', to: 'id' },
      destinatario: { model: 'user', from: 'destinatarioId', to: 'id' },
    },
  },
  venta: {
    fields: {
      id: null, pymeId: null, sedeId: null, productoId: null, facturaId: null, cantidad: null,
      presentacion: 'UNIDAD', factorPresentacion: 1, precioUnitario: null, costoUnitario: null,
      total: null, fecha: '$now',
    },
    dates: ['fecha'],
    relations: {
      producto: { model: 'producto', from: 'productoId', to: 'id' },
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
      factura: { model: 'factura', from: 'facturaId', to: 'id' },
    },
  },
  factura: {
    fields: { id: null, pymeId: null, sedeId: null, total: null, montoRecibido: null, fecha: '$now' },
    dates: ['fecha'],
    relations: {
      ventas: { model: 'venta', many: true, from: 'id', to: 'facturaId' },
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
    },
  },
  gasto: {
    fields: {
      id: null, pymeId: null, sedeId: null, categoria: null, descripcion: null, monto: null,
      fecha: '$now', registradoPorId: null, createdAt: '$now', updatedAt: '$now',
    },
    dates: ['fecha', 'createdAt', 'updatedAt'],
    relations: {
      pyme: { model: 'pyme', from: 'pymeId', to: 'id' },
      sede: { model: 'sede', from: 'sedeId', to: 'id' },
      registradoPor: { model: 'user', from: 'registradoPorId', to: 'id' },
    },
  },
  stock_diario: {
    fields: { id: null, productoId: null, pymeId: null, sedeId: null, fecha: null, stock: 0, updatedAt: '$now' },
    dates: ['updatedAt'],
    relations: {
      producto: { model: 'producto', from: 'productoId', to: 'id' },
    },
  },
  ajuste_inventario: {
    fields: {
      id: null, pymeId: null, sedeId: null, productoId: null, cantidad: null, motivo: null, nota: null,
      costoUnitario: 0, fecha: '$now', registradoPorId: null,
    },
    dates: ['fecha'],
    relations: {
      producto: { model: 'producto', from: 'productoId', to: 'id' },
    },
  },
};

// Únicos que se validan (P2002), como el schema real.
const UNIQUES = {
  user: [['email']],
  inventario: [['productoId']],
  producto: [['pymeId', 'codigo']],
  stock_diario: [['productoId', 'fecha']],
};

// ---------------------------------------------------------------- estado

let db = null;
let seq = null;
let saveTimer = null;
let hydrateHook = null;

const emptyDb = () => Object.fromEntries(Object.keys(MODELS).map((m) => [m, []]));

const reviveRow = (model, row) => {
  for (const f of MODELS[model].dates) {
    if (row[f] != null && !(row[f] instanceof Date)) row[f] = new Date(row[f]);
  }
  return row;
};

const hasStorage = () => {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
};

const load = () => {
  db = emptyDb();
  seq = Object.fromEntries(Object.keys(MODELS).map((m) => [m, 0]));
  if (!hasStorage()) return false;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    for (const m of Object.keys(MODELS)) {
      db[m] = (parsed.db?.[m] || []).map((r) => reviveRow(m, r));
      seq[m] = parsed.seq?.[m] || db[m].reduce((mx, r) => Math.max(mx, r.id || 0), 0);
    }
    return true;
  } catch {
    db = emptyDb();
    return false;
  }
};

const saveNow = () => {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ db, seq, savedAt: Date.now() }));
  } catch (err) {
    console.warn('[demo] No se pudo guardar en localStorage:', err.message);
  }
};

const scheduleSave = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
};

const ensure = () => {
  if (db) return;
  const ok = load();
  if (!ok && hydrateHook) {
    hydrateHook(api);
    saveNow();
  }
};

// ---------------------------------------------------------------- utilidades

const isPlainObject = (v) => v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v);

const clone = (v) => {
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  if (isPlainObject(v)) {
    const o = {};
    for (const k of Object.keys(v)) o[k] = clone(v[k]);
    return o;
  }
  return v;
};

const cmpVal = (v) => (v instanceof Date ? v.getTime() : v);

const eq = (a, b) => {
  if (a instanceof Date || b instanceof Date) {
    if (a == null || b == null) return a == b; // eslint-disable-line eqeqeq
    return new Date(a).getTime() === new Date(b).getTime();
  }
  return a === b;
};

const related = (model, row, relName) => {
  const rel = MODELS[model].relations[relName];
  const fromVal = row[rel.from];
  if (rel.many) return db[rel.model].filter((r) => fromVal != null && r[rel.to] === fromVal);
  if (fromVal == null) return null;
  return db[rel.model].find((r) => r[rel.to] === fromVal) || null;
};

// ---------------------------------------------------------------- where

const matchScalar = (value, cond) => {
  if (!isPlainObject(cond)) return eq(value, cond);
  for (const [op, arg] of Object.entries(cond)) {
    switch (op) {
      case 'equals':
        if (!eq(value, arg)) return false;
        break;
      case 'not':
        if (isPlainObject(arg) ? matchScalar(value, arg) : eq(value, arg)) return false;
        break;
      case 'in':
        if (!arg.some((a) => eq(value, a))) return false;
        break;
      case 'notIn':
        if (arg.some((a) => eq(value, a))) return false;
        break;
      case 'lt':
        if (value == null || !(cmpVal(value) < cmpVal(arg))) return false;
        break;
      case 'lte':
        if (value == null || !(cmpVal(value) <= cmpVal(arg))) return false;
        break;
      case 'gt':
        if (value == null || !(cmpVal(value) > cmpVal(arg))) return false;
        break;
      case 'gte':
        if (value == null || !(cmpVal(value) >= cmpVal(arg))) return false;
        break;
      case 'contains':
        // MySQL compara sin distinguir mayúsculas (collation por defecto).
        if (value == null || !String(value).toLowerCase().includes(String(arg).toLowerCase())) return false;
        break;
      case 'startsWith':
        if (value == null || !String(value).toLowerCase().startsWith(String(arg).toLowerCase())) return false;
        break;
      case 'endsWith':
        if (value == null || !String(value).toLowerCase().endsWith(String(arg).toLowerCase())) return false;
        break;
      case 'mode':
        break;
      default:
        throw new Error(`[demo-prisma] operador no soportado: ${op}`);
    }
  }
  return true;
};

const matches = (model, row, where) => {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (key === 'AND') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (!list.every((w) => matches(model, row, w))) return false;
      continue;
    }
    if (key === 'OR') {
      if (!cond.some((w) => matches(model, row, w))) return false;
      continue;
    }
    if (key === 'NOT') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (list.some((w) => matches(model, row, w))) return false;
      continue;
    }
    const rel = MODELS[model].relations[key];
    if (rel) {
      if (rel.many) {
        const items = related(model, row, key);
        if (cond.some && !items.some((r) => matches(rel.model, r, cond.some))) return false;
        if (cond.every && !items.every((r) => matches(rel.model, r, cond.every))) return false;
        if (cond.none && items.some((r) => matches(rel.model, r, cond.none))) return false;
      } else {
        const target = related(model, row, key);
        if (cond === null) {
          if (target !== null) return false;
          continue;
        }
        const inner = cond.is !== undefined ? cond.is : cond;
        if (cond.isNot !== undefined) {
          if (target && matches(rel.model, target, cond.isNot)) return false;
          continue;
        }
        if (!target || !matches(rel.model, target, inner)) return false;
      }
      continue;
    }
    // Clave compuesta (p. ej. userId_pymeId_sedeId: {...})
    if (key.includes('_') && isPlainObject(cond) && !(key in MODELS[model].fields)) {
      if (!matches(model, row, cond)) return false;
      continue;
    }
    if (!matchScalar(row[key], cond)) return false;
  }
  return true;
};

// ---------------------------------------------------------------- orderBy

const sortRows = (model, rows, orderBy) => {
  if (!orderBy) return rows;
  const list = Array.isArray(orderBy) ? orderBy : [orderBy];
  const keyFns = list.flatMap((o) =>
    Object.entries(o).map(([k, dir]) => {
      const rel = MODELS[model].relations[k];
      if (rel && isPlainObject(dir)) {
        const [[sub, d]] = Object.entries(dir);
        return { get: (r) => related(model, r, k)?.[sub], dir: d };
      }
      return { get: (r) => r[k], dir };
    })
  );
  return [...rows].sort((a, b) => {
    for (const { get, dir } of keyFns) {
      const va = cmpVal(get(a));
      const vb = cmpVal(get(b));
      if (va === vb) continue;
      if (va == null) return 1;
      if (vb == null) return -1;
      const r = va < vb ? -1 : 1;
      return dir === 'desc' ? -r : r;
    }
    return 0;
  });
};

// ---------------------------------------------------------------- select / include

const shapeRelation = (relModel, rows, opts, many) => {
  if (many) {
    let list = rows;
    if (isPlainObject(opts)) {
      if (opts.where) list = list.filter((r) => matches(relModel, r, opts.where));
      if (opts.orderBy) list = sortRows(relModel, list, opts.orderBy);
      if (opts.skip) list = list.slice(opts.skip);
      if (opts.take !== undefined) list = list.slice(0, opts.take);
    }
    return list.map((r) => project(relModel, r, isPlainObject(opts) ? opts : {}));
  }
  if (!rows) return null;
  return project(relModel, rows, isPlainObject(opts) ? opts : {});
};

const countRelations = (model, row, spec) => {
  const out = {};
  const sel = spec === true ? null : spec.select;
  const names = sel ? Object.keys(sel).filter((k) => sel[k]) : Object.keys(MODELS[model].relations).filter((k) => MODELS[model].relations[k].many);
  for (const name of names) {
    const rel = MODELS[model].relations[name];
    let items = related(model, row, name);
    const s = sel?.[name];
    if (isPlainObject(s) && s.where) items = items.filter((r) => matches(rel.model, r, s.where));
    out[name] = items.length;
  }
  return out;
};

function project(model, row, { select, include } = {}) {
  const def = MODELS[model];
  if (select) {
    const out = {};
    for (const [k, v] of Object.entries(select)) {
      if (!v) continue;
      if (k === '_count') {
        out._count = countRelations(model, row, v);
        continue;
      }
      const rel = def.relations[k];
      if (rel) out[k] = shapeRelation(rel.model, related(model, row, k), v, rel.many);
      else out[k] = clone(row[k]);
    }
    return out;
  }
  const out = clone(row);
  if (include) {
    for (const [k, v] of Object.entries(include)) {
      if (!v) continue;
      if (k === '_count') {
        out._count = countRelations(model, row, v);
        continue;
      }
      const rel = def.relations[k];
      if (!rel) throw new Error(`[demo-prisma] relación desconocida ${model}.${k}`);
      out[k] = shapeRelation(rel.model, related(model, row, k), v, rel.many);
    }
  }
  return out;
}

// ---------------------------------------------------------------- escrituras

const prismaError = (code, message) => {
  const err = new Error(message);
  err.code = code;
  return err;
};

const checkUnique = (model, row, ignoreId) => {
  for (const fields of UNIQUES[model] || []) {
    if (fields.some((f) => row[f] == null)) continue;
    const clash = db[model].find((r) => r.id !== ignoreId && fields.every((f) => eq(r[f], row[f])));
    if (clash) throw prismaError('P2002', `Unique constraint failed on ${model}(${fields.join(',')})`);
  }
};

const applyScalar = (current, value) => {
  if (isPlainObject(value)) {
    if ('increment' in value) return (current || 0) + value.increment;
    if ('decrement' in value) return (current || 0) - value.decrement;
    if ('multiply' in value) return (current || 0) * value.multiply;
    if ('divide' in value) return (current || 0) / value.divide;
    if ('set' in value) return value.set;
  }
  return value;
};

const normalizeValue = (model, field, value) => {
  if (MODELS[model].dates.includes(field) && value != null && !(value instanceof Date)) return new Date(value);
  return value;
};

function createRow(model, data) {
  const def = MODELS[model];
  const now = new Date();
  const row = {};
  for (const [f, d] of Object.entries(def.fields)) {
    row[f] = d === '$now' ? new Date(now.getTime()) : clone(d);
  }
  const nested = [];
  for (const [k, v] of Object.entries(data || {})) {
    if (v === undefined) continue;
    const rel = def.relations[k];
    if (rel) {
      nested.push([k, rel, v]);
      continue;
    }
    row[k] = normalizeValue(model, k, applyScalar(undefined, v));
  }
  if (row.id == null) row.id = ++seq[model];
  else seq[model] = Math.max(seq[model], row.id);
  checkUnique(model, row);
  db[model].push(row);
  for (const [, rel, v] of nested) applyNested(model, row, rel, v);
  return row;
}

function applyNested(model, row, rel, ops) {
  if (rel.many) {
    if (ops.deleteMany !== undefined) {
      const where = ops.deleteMany || {};
      db[rel.model] = db[rel.model].filter((r) => !(r[rel.to] === row[rel.from] && matches(rel.model, r, where)));
    }
    if (ops.create) {
      const list = Array.isArray(ops.create) ? ops.create : [ops.create];
      for (const item of list) createRow(rel.model, { ...item, [rel.to]: row[rel.from] });
    }
    if (ops.createMany) {
      for (const item of ops.createMany.data || []) createRow(rel.model, { ...item, [rel.to]: row[rel.from] });
    }
  } else if (ops.create) {
    if (rel.from === 'id') createRow(rel.model, { ...ops.create, [rel.to]: row.id });
    else {
      const child = createRow(rel.model, ops.create);
      row[rel.from] = child[rel.to];
    }
  } else if (ops.connect) {
    const target = db[rel.model].find((r) => matches(rel.model, r, ops.connect));
    if (target) row[rel.from] = target[rel.to];
  }
}

function updateRow(model, row, data) {
  const def = MODELS[model];
  const next = { ...row };
  const nested = [];
  for (const [k, v] of Object.entries(data || {})) {
    if (v === undefined) continue;
    const rel = def.relations[k];
    if (rel) {
      nested.push([rel, v]);
      continue;
    }
    next[k] = normalizeValue(model, k, applyScalar(row[k], v));
  }
  if ('updatedAt' in def.fields && !(data && 'updatedAt' in data)) next.updatedAt = new Date();
  checkUnique(model, next, row.id);
  Object.assign(row, next);
  for (const [rel, v] of nested) applyNested(model, row, rel, v);
  return row;
}

// ---------------------------------------------------------------- delegado por modelo

const findRows = (model, args = {}) => {
  let rows = db[model].filter((r) => matches(model, r, args.where));
  rows = sortRows(model, rows, args.orderBy);
  if (args.distinct) {
    const seen = new Set();
    rows = rows.filter((r) => {
      const k = args.distinct.map((f) => String(cmpVal(r[f]))).join('|');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  if (args.skip) rows = rows.slice(args.skip);
  if (args.take !== undefined) rows = rows.slice(0, args.take);
  return rows;
};

const aggregateRows = (rows, args) => {
  const out = {};
  for (const fn of ['_sum', '_avg', '_min', '_max']) {
    if (!args[fn]) continue;
    out[fn] = {};
    for (const f of Object.keys(args[fn])) {
      const vals = rows.map((r) => r[f]).filter((v) => v != null);
      if (!vals.length) {
        out[fn][f] = null;
        continue;
      }
      if (fn === '_sum') out[fn][f] = vals.reduce((a, b) => a + b, 0);
      if (fn === '_avg') out[fn][f] = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (fn === '_min') out[fn][f] = vals.reduce((a, b) => (cmpVal(b) < cmpVal(a) ? b : a));
      if (fn === '_max') out[fn][f] = vals.reduce((a, b) => (cmpVal(b) > cmpVal(a) ? b : a));
    }
  }
  if (args._count) {
    if (args._count === true) out._count = rows.length;
    else {
      out._count = {};
      for (const f of Object.keys(args._count)) {
        out._count[f] = f === '_all' ? rows.length : rows.filter((r) => r[f] != null).length;
      }
    }
  }
  return out;
};

const delegate = (model) => ({
  async findMany(args = {}) {
    ensure();
    return findRows(model, args).map((r) => project(model, r, args));
  },
  async findFirst(args = {}) {
    ensure();
    const [row] = findRows(model, { ...args, take: 1 });
    return row ? project(model, row, args) : null;
  },
  async findUnique(args = {}) {
    ensure();
    const row = db[model].find((r) => matches(model, r, args.where));
    return row ? project(model, row, args) : null;
  },
  async findUniqueOrThrow(args = {}) {
    const r = await this.findUnique(args);
    if (!r) throw prismaError('P2025', 'Registro no encontrado');
    return r;
  },
  async count(args = {}) {
    ensure();
    return db[model].filter((r) => matches(model, r, args.where)).length;
  },
  async create(args) {
    ensure();
    const row = createRow(model, args.data);
    scheduleSave();
    return project(model, row, args);
  },
  async createMany(args) {
    ensure();
    const list = Array.isArray(args.data) ? args.data : [args.data];
    for (const d of list) createRow(model, d);
    scheduleSave();
    return { count: list.length };
  },
  async update(args) {
    ensure();
    const row = db[model].find((r) => matches(model, r, args.where));
    if (!row) throw prismaError('P2025', 'Registro no encontrado');
    updateRow(model, row, args.data);
    scheduleSave();
    return project(model, row, args);
  },
  async updateMany(args = {}) {
    ensure();
    const rows = db[model].filter((r) => matches(model, r, args.where));
    for (const r of rows) updateRow(model, r, args.data);
    scheduleSave();
    return { count: rows.length };
  },
  async upsert(args) {
    ensure();
    const row = db[model].find((r) => matches(model, r, args.where));
    const result = row ? updateRow(model, row, args.update) : createRow(model, args.create);
    scheduleSave();
    return project(model, result, args);
  },
  async delete(args) {
    ensure();
    const idx = db[model].findIndex((r) => matches(model, r, args.where));
    if (idx < 0) throw prismaError('P2025', 'Registro no encontrado');
    const [row] = db[model].splice(idx, 1);
    scheduleSave();
    return project(model, row, args);
  },
  async deleteMany(args = {}) {
    ensure();
    const before = db[model].length;
    db[model] = db[model].filter((r) => !matches(model, r, args.where));
    scheduleSave();
    return { count: before - db[model].length };
  },
  async aggregate(args = {}) {
    ensure();
    return aggregateRows(findRows(model, { where: args.where }), args);
  },
  async groupBy(args) {
    ensure();
    const rows = findRows(model, { where: args.where });
    const groups = new Map();
    for (const r of rows) {
      const key = args.by.map((f) => String(cmpVal(r[f]))).join('|');
      if (!groups.has(key)) groups.set(key, { sample: r, rows: [] });
      groups.get(key).rows.push(r);
    }
    return Array.from(groups.values()).map(({ sample, rows: g }) => ({
      ...Object.fromEntries(args.by.map((f) => [f, clone(sample[f])])),
      ...aggregateRows(g, args),
    }));
  },
});

const api = Object.fromEntries(Object.keys(MODELS).map((m) => [m, delegate(m)]));

// Si la función falla, todo vuelve a como estaba, igual que en MySQL. Basta una
// copia de cada fila: las escrituras cambian campos, nunca los valores por dentro.
api.$transaction = async (arg) => {
  if (typeof arg !== 'function') return Promise.all(arg);
  ensure();
  const antes = Object.fromEntries(Object.entries(db).map(([m, filas]) => [m, filas.map((r) => ({ ...r }))]));
  try {
    return await arg(api);
  } catch (err) {
    db = antes;
    scheduleSave();
    throw err;
  }
};
api.$connect = async () => {};
api.$disconnect = async () => {};
api.$queryRaw = async () => [];
api.$executeRaw = async () => 0;
api.$queryRawUnsafe = async () => [];
api.$executeRawUnsafe = async () => 0;

// Ganchos del modo demo (no existen en Prisma real).
api.$demo = {
  STORAGE_KEY,
  // Función (prisma) => void que puebla la base cuando está vacía.
  onEmpty(fn) {
    hydrateHook = fn;
  },
  // Inserta filas crudas (con fechas ya resueltas) sin pasar por la API.
  insertRaw(model, rows) {
    for (const r of rows) {
      const row = createRow(model, r);
      reviveRow(model, row);
    }
  },
  reset() {
    if (hasStorage()) localStorage.removeItem(STORAGE_KEY);
    db = null;
    ensure();
  },
  save: saveNow,
  stats() {
    ensure();
    return Object.fromEntries(Object.keys(MODELS).map((m) => [m, db[m].length]));
  },
  // Para pruebas fuera del navegador.
  _initEmpty() {
    db = emptyDb();
    seq = Object.fromEntries(Object.keys(MODELS).map((m) => [m, 0]));
  },
};

module.exports = api;
