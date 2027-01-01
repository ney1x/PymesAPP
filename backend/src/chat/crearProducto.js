const { factorBase, formatDesdeBase } = require('../lib/unidades.util');

/**
 * Alta de un producto conversando, paso a paso y sin modelo de lenguaje: cada dato
 * se lee con reglas fijas y nada se guarda hasta que el usuario confirma el resumen.
 */
const DURACION_MS = 30 * 60 * 1000;
const NOMBRE_MAXIMO = 100;
const CODIGO_MAXIMO = 64;
const PRECIO_MAXIMO = 1_000_000_000;
const STOCK_MAXIMO = 2_000_000_000; // en unidad base; la columna es un entero de 32 bits
const STOCK_MINIMO_INICIAL = 5; // el mismo del formulario de Inventario

const BOTONES_MAXIMO = 8;

const CANCELAR = 'Cancelar';
const GENERAR = 'Generar código';
const OTRO = 'Crear otro producto';
const TODA_LA_PYME = 'Toda la PYME (sin sede)';
const SIN_PERMISO = 'No tienes permiso para crear productos aquí. Puede hacerlo el dueño o quien tenga el rol Inventario. '
  + 'Si aún no tienes un negocio, créalo primero en Mis PYMES.';

// Quita tildes sin cambiar el largo: así un hallazgo sirve para cortar el original.
const sinTildes = (texto) => [...texto.normalize('NFC')].map((c) => c.normalize('NFD')[0]).join('');
const normalizar = (texto) => sinTildes(texto).toLowerCase().replace(/[¿?¡!.,]+$|^[¿¡]+/g, '').replace(/\s+/g, ' ').trim();

const PEDIDO = new RegExp(
  '^[¿¡]*(?:(?:hola|buenas|oye|por favor)[,.!]?\\s+)*'
  + '(?:(?:quiero|quisiera|necesito|deseo|me gustaria|vamos a|voy a|ayudame a|me ayudas a|puedes|podrias)\\s+)?'
  + '(?:crear(?:me)?|crea(?:me)?|agregar|agrega(?:me)?|anadir|anade(?:me)?|registrar|registra(?:me)?|ingresar|ingresa)\\s+'
  + '(?:(?:un|el|otro|nuevo)\\s+)*producto(?:\\s+nuevo)?(?![\\p{L}\\p{N}])(.*)$',
  'isu',
);
const NOMBRADO = /^(?:llamado|que se llam[ae]|con (?:el )?nombre(?: de)?|de nombre)\s+/i;
const NO_ES_NOMBRE = /^(?:al?|en|por|que|con|para|de|del|desde|y)(?![\p{L}\p{N}])/iu;
const TRAE_PRECIO = /precio|costo|cuesta|(?:^|\s)(?:a|por|vale)\s*\$?\s*\d/i;

/** null si el mensaje no pide crear un producto; si no, { nombre } cuando lo trae. */
function pideCrearProducto(mensaje) {
  const original = mensaje.normalize('NFC').trim();
  const m = sinTildes(original).match(PEDIDO);
  if (!m) return null;
  const resto = original.slice(original.length - m[1].length)
    .replace(/^[\s:,-]+|[\s?!.]+$/g, '').replace(/\s*por favor$/i, '');
  const nombre = resto.replace(NOMBRADO, '');
  const explicito = nombre !== resto;
  if (!nombre || TRAE_PRECIO.test(sinTildes(nombre)) || (!explicito && NO_ES_NOMBRE.test(nombre))) return {};
  return { nombre };
}

/** "4.500", "$4500 pesos", "4 mil" o "1,5". null si no es exactamente un número. */
function leerNumero(texto) {
  const limpio = texto.toLowerCase().replace(/\$|\b(?:pesos|cop)\b/g, '').trim();
  const mil = limpio.match(/^(.+?)\s*mil$/);
  const t = mil ? mil[1] : limpio;
  let n = null;
  if (/^\d+$/.test(t)) n = Number(t);
  // Tres cifras tras el separador son miles; una o dos, decimales.
  else if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(t)) n = Number(t.replace(/\./g, '').replace(',', '.'));
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(t)) n = Number(t.replace(/,/g, ''));
  else if (/^\d+[.,]\d{1,2}$/.test(t)) n = Number(t.replace(',', '.'));
  if (n === null) return null;
  return mil ? Math.round(n * 1000) : n;
}

const FORMAS = [
  { texto: 'Por unidad', unidad: null, alias: ['unidad', 'unidades', 'pieza', 'uds'], singular: 'unidad', plural: 'unidades' },
  { texto: 'Por libra', unidad: 'lb', alias: ['libra', 'libras', 'lb'], singular: 'libra', plural: 'libras' },
  { texto: 'Por kilo', unidad: 'kg', alias: ['kilo', 'kilos', 'kg', 'kilogramo', 'kilogramos'], singular: 'kilo', plural: 'kilos' },
  { texto: 'Por gramo', unidad: 'g', alias: ['gramo', 'gramos', 'g'], singular: 'gramo', plural: 'gramos' },
  { texto: 'Por onza', unidad: 'oz', alias: ['onza', 'onzas', 'oz'], singular: 'onza', plural: 'onzas' },
  { texto: 'Por litro', unidad: 'L', alias: ['litro', 'litros', 'l'], singular: 'litro', plural: 'litros' },
  { texto: 'Por mililitro', unidad: 'ml', alias: ['mililitro', 'mililitros', 'ml'], singular: 'mililitro', plural: 'mililitros' },
];

const pesos = (n) => {
  const [entero, decimal] = String(Math.round(n * 100) / 100).split('.');
  return `$${entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${decimal ? `,${decimal.padEnd(2, '0')}` : ''}`;
};

// EAN-13 con prefijo 2, reservado para uso interno del comercio. Mismo formato que
// `generarCodigoInterno` en frontend/src/lib/barcode.js.
function codigoInterno(pymeId, ahora) {
  const cuerpo = `2${String(pymeId % 1000).padStart(3, '0')}`
    + String(Math.floor(ahora / 1000) % 1_000_000).padStart(6, '0')
    + String(Math.floor(Math.random() * 100)).padStart(2, '0');
  const suma = [...cuerpo].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return cuerpo + ((10 - (suma % 10)) % 10);
}

const fallo = (error) => ({ error });
const elegirPorNombre = (lista, texto) => lista.find((x) => normalizar(x.nombre) === normalizar(texto));

const botones = (lista) => lista.slice(0, BOTONES_MAXIMO).map((x) => x.nombre);
const siNoCaben = (lista) => (lista.length > BOTONES_MAXIMO ? ' Si no está en los botones, escribe su nombre.' : '');

function leerPrecio(texto) {
  const n = leerNumero(texto);
  if (n === null || n > PRECIO_MAXIMO) return null;
  return n;
}

// Acepta "50" o "50 libras", pero no "10 kilos" en un producto que va por libra.
function leerStock(texto, { forma }) {
  const t = normalizar(texto);
  const cantidad = ['cero', 'ninguno', 'ninguna', 'nada'].includes(t) ? '0' : t;
  const unidad = forma.alias.find((a) => cantidad.endsWith(a) && /[\d\s]$/.test(cantidad.slice(0, -a.length)));
  const n = leerNumero(unidad ? cantidad.slice(0, -unidad.length) : cantidad);
  if (n === null) return fallo('No entendí la cantidad. Escribe solo el número, por ejemplo 50.');
  if (!forma.unidad && !Number.isInteger(n)) return fallo('Se vende por unidad, así que la cantidad debe ser un número entero.');
  const base = Math.round(n * (factorBase(forma.unidad) ?? 1));
  return base > STOCK_MAXIMO ? fallo('Esa cantidad es demasiado grande.') : { valor: base };
}

// En el orden en que se preguntan. `leer` devuelve { valor } o { error }.
const PASOS = {
  negocio: {
    pregunta: (b) => `¿En qué negocio lo creo?${siNoCaben(b.negocios)}`,
    opciones: (b) => botones(b.negocios),
    leer: (texto, b) => {
      const valor = elegirPorNombre(b.negocios, texto);
      return valor ? { valor } : fallo('No entendí cuál negocio. Elige uno de la lista.');
    },
  },
  sede: {
    pregunta: (b) => `¿En qué sede?${siNoCaben(b.sedes)}`,
    opciones: (b) => botones(b.sedes),
    leer: (texto, b) => {
      const valor = elegirPorNombre(b.sedes, texto);
      return valor ? { valor } : fallo('No entendí cuál sede. Elige una de la lista.');
    },
  },
  nombre: {
    titulo: 'Nombre',
    pregunta: () => '¿Cómo se llama el producto?',
    leer: (texto) => {
      const valor = texto.replace(/\s+/g, ' ').trim();
      if (!/[\p{L}\p{N}]/u.test(valor)) return fallo('Escribe un nombre, por ejemplo Arroz 1 kg.');
      return valor.length > NOMBRE_MAXIMO ? fallo(`El nombre puede tener máximo ${NOMBRE_MAXIMO} caracteres.`) : { valor };
    },
  },
  forma: {
    titulo: 'Forma de venta',
    pregunta: () => '¿Cómo lo vendes?',
    opciones: () => FORMAS.map((f) => f.texto),
    leer: (texto) => {
      const t = normalizar(texto).replace(/^por /, '');
      const valor = FORMAS.find((f) => f.alias.includes(t));
      return valor ? { valor } : fallo('No entendí cómo se vende. Elige una opción.');
    },
  },
  precio: {
    titulo: 'Precio de venta',
    pregunta: ({ forma }) => `¿A qué precio lo vendes? Escribe el precio por ${forma.singular}, en pesos.`,
    leer: (texto) => {
      const valor = leerPrecio(texto);
      if (valor === null) return fallo('No entendí el precio. Escribe solo el número, por ejemplo 4500.');
      return valor > 0 ? { valor } : fallo('El precio debe ser mayor que cero.');
    },
  },
  costo: {
    titulo: 'Costo',
    pregunta: ({ forma }) => `¿Cuánto te cuesta a ti cada ${forma.singular}?`,
    leer: (texto) => {
      const valor = leerPrecio(texto);
      return valor === null ? fallo('No entendí el costo. Escribe solo el número, por ejemplo 3200.') : { valor };
    },
  },
  stock: {
    titulo: 'Stock inicial',
    pregunta: ({ forma }) => `¿Cuánto tienes ahora, en ${forma.plural}? Si no tienes, escribe 0.`,
    leer: leerStock,
  },
  codigo: {
    titulo: 'Código de barras',
    pregunta: () => 'Escribe o escanea el código de barras. Si no tiene, genero uno.',
    opciones: () => [GENERAR],
  },
  stockMinimo: {
    titulo: 'Stock mínimo',
    pregunta: ({ forma }) => `¿Con cuántas ${forma.plural} te aviso que se está acabando?`.replace(
      'cuántas', /^(?:unidades|libras|onzas)$/.test(forma.plural) ? 'cuántas' : 'cuántos',
    ),
    leer: leerStock,
  },
};
const ORDEN = ['negocio', 'sede', 'nombre', 'forma', 'precio', 'costo', 'stock', 'codigo'];
const EDITABLES = ['nombre', 'forma', 'precio', 'costo', 'stock', 'stockMinimo', 'codigo'];

const conOpciones = (respuesta, opciones) => ({ respuesta, opciones: opciones.map((texto) => ({ texto })) });

function resumen(b) {
  const cantidad = (base) => (b.forma.unidad ? formatDesdeBase(base, b.forma.unidad) : `${base} unidades`);
  const lineas = [
    `Negocio: ${b.negocio.nombre}`,
    b.sede && `Sede: ${b.sede.nombre}`,
    `Nombre: ${b.nombre}`,
    `Se vende: ${b.forma.texto.toLowerCase()}`,
    `Precio de venta: ${pesos(b.precio)}`,
    `Costo: ${pesos(b.costo)}`,
    `Stock inicial: ${cantidad(b.stock)}`,
    `Stock mínimo: ${cantidad(b.stockMinimo)}`,
    `Código: ${b.codigo}`,
  ].filter(Boolean).map((l) => `• ${l}`);
  const aviso = b.costo > b.precio ? '\n\nOjo: el costo es mayor que el precio, perderías dinero en cada venta.' : '';
  return `Revisa los datos antes de crear el producto:\n${lineas.join('\n')}${aviso}`;
}

// Lo que se le pregunta ahora al usuario, según el paso en que va.
function turno(b, antes = '') {
  const unir = (texto) => (antes ? `${antes}\n\n${texto}` : texto);
  if (b.paso === 'resumen') return conOpciones(unir(resumen(b)), ['Crear', 'Editar', CANCELAR]);
  if (b.paso === 'editar') return conOpciones(unir('¿Qué dato quieres cambiar?'), [...EDITABLES.map((p) => PASOS[p].titulo), CANCELAR]);
  const paso = PASOS[b.paso];
  return conOpciones(unir(paso.pregunta(b)), [...(paso.opciones?.(b) ?? []), CANCELAR]);
}

/**
 * @param deps.negocios(user) negocios donde puede crear productos: [{ id, nombre }]
 * @param deps.sedes(user, pymeId) { sedes: [{ id, nombre }], todaLaPyme }
 * @param deps.codigoEnUso(pymeId, codigo) nombre del producto que ya lo usa, o null
 * @param deps.crear(user, datos) guarda el producto; vuelve a validar los permisos
 */
function crearAltaProducto({ negocios, sedes, codigoEnUso, crear, ahora = Date.now }) {
  const borradores = new Map();

  function vigente(userId) {
    const b = borradores.get(userId);
    if (b && b.vence <= ahora()) borradores.delete(userId);
    return borradores.get(userId);
  }

  // Sigue con el primer dato que falte. Las sedes dependen del negocio elegido.
  async function avanzar(user, b, antes) {
    if (b.negocio && !b.sedes) {
      const destino = await sedes(user, b.negocio.id);
      if (!destino.sedes.length && !destino.todaLaPyme) {
        borradores.delete(user.id);
        return { respuesta: SIN_PERMISO };
      }
      b.sedes = destino.sedes.map(({ id, nombre }) => ({ id, nombre }));
      // Igual que el formulario: solo se pregunta si hay más de una sede posible.
      if (b.sedes.length <= 1) b.sede = null;
      else if (destino.todaLaPyme) b.sedes.push({ id: null, nombre: TODA_LA_PYME });
    }
    b.paso = ORDEN.find((p) => b[p] === undefined) ?? 'resumen';
    return turno(b, antes);
  }

  async function empezar(user, { nombre }, pymeId) {
    borradores.delete(user.id);
    const posibles = await negocios(user);
    const permitidos = pymeId ? posibles.filter((n) => n.id === pymeId) : posibles;
    if (!permitidos.length) return { respuesta: SIN_PERMISO };
    const b = { negocios: permitidos, vence: ahora() + DURACION_MS };
    if (permitidos.length === 1) [b.negocio] = permitidos;
    if (nombre) {
      const leido = PASOS.nombre.leer(nombre);
      if (leido.valor) b.nombre = leido.valor;
    }
    borradores.set(user.id, b);
    return avanzar(user, b, b.nombre ? `Vamos a crear «${b.nombre}».` : 'Vamos a crear un producto.');
  }

  async function leerCodigo(b, texto) {
    const generado = normalizar(texto) === normalizar(GENERAR);
    const valor = generado ? codigoInterno(b.negocio.id, ahora()) : texto.trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u.test(valor) || valor.length > CODIGO_MAXIMO) {
      return fallo('Ese código no es válido. Usa letras, números o guiones, sin espacios.');
    }
    const dueno = await codigoEnUso(b.negocio.id, valor);
    return dueno ? fallo(`Ese código ya lo usa «${dueno}». Escribe otro.`) : { valor };
  }

  async function confirmar(user, b) {
    const datos = {
      pymeId: b.negocio.id,
      ...(b.sede ? { sedeId: b.sede.id } : {}),
      nombre: b.nombre,
      codigo: b.codigo,
      precioVenta: b.precio,
      costo: b.costo,
      granel: Boolean(b.forma.unidad),
      unidadVenta: b.forma.unidad,
      inventario: { stockActual: b.stock, stockMinimo: b.stockMinimo },
    };
    let producto;
    try {
      producto = await crear(user, datos);
    } catch (err) {
      // Otra persona pudo usar el código mientras se revisaba el resumen.
      if (err.code === 'P2002') {
        delete b.codigo;
        b.paso = 'codigo';
        return turno(b, 'Ese código ya lo usa otro producto.');
      }
      if (err.statusCode) return turno(b, `No se pudo crear: ${err.message}`);
      throw err;
    }
    borradores.delete(user.id);
    return { ...conOpciones(`Listo, «${b.nombre}» quedó creado. Ya lo puedes ver en Inventario.`, [OTRO]), producto };
  }

  async function responderPaso(user, b, mensaje) {
    const t = normalizar(mensaje);
    if (b.paso === 'resumen') {
      if (/^(?:crear(?:lo)?|si|si,? crear(?:lo)?|confirmar|confirmo)$/.test(t)) return confirmar(user, b);
      if (t === 'editar') b.paso = 'editar';
      else return turno(b, 'No entendí. Pulsa Crear, Editar o Cancelar.');
      return turno(b);
    }
    if (b.paso === 'editar') {
      const elegido = EDITABLES.find((p) => normalizar(PASOS[p].titulo) === t);
      if (!elegido) return turno(b, 'No entendí cuál dato.');
      b.paso = elegido;
      return turno(b);
    }

    const { valor, error } = b.paso === 'codigo' ? await leerCodigo(b, mensaje) : PASOS[b.paso].leer(mensaje, b);
    if (error) return turno(b, error);
    if (b.paso === 'forma' && b.forma !== valor) {
      // Precio, costo y cantidades estaban en la unidad anterior.
      for (const p of ['precio', 'costo', 'stock']) delete b[p];
      b.stockMinimo = Math.round(STOCK_MINIMO_INICIAL * (factorBase(valor.unidad) ?? 1));
    }
    b[b.paso] = valor;
    return avanzar(user, b);
  }

  /**
   * null si el mensaje no es de este proceso. Si no, { respuesta, opciones, producto }.
   * Con `interrupcion`, el mensaje era otra pregunta: hay que responderla y añadir
   * `respuesta` para retomar.
   */
  async function atender(user, mensaje, { pymeId } = {}) {
    const pedido = pideCrearProducto(mensaje);
    if (pedido) return empezar(user, pedido, pymeId);

    const b = vigente(user.id);
    const t = normalizar(mensaje);
    if (!b) {
      // Un botón viejo: el borrador venció, ya se creó o el servidor se reinició.
      return t === 'crear' ? conOpciones('No hay ningún producto en preparación.', ['Crear producto']) : null;
    }
    b.vence = ahora() + DURACION_MS;
    if (/^(?:cancelar(?:lo)?|cancela(?:lo)?|olvidalo|salir|ya no)$/.test(t)) {
      borradores.delete(user.id);
      return conOpciones('Cancelado, no se creó ningún producto.', [OTRO]);
    }
    if (/[¿?]/.test(mensaje)) return { ...turno(b, 'Seguimos con el producto.'), interrupcion: true };
    return responderPaso(user, b, mensaje);
  }

  return { atender, descartar: (userId) => borradores.delete(userId) };
}

module.exports = { crearAltaProducto, leerNumero, pideCrearProducto };
