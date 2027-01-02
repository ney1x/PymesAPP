/**
 * Consultas de datos que el clasificador de chat.service no distingue: precios,
 * costos, ganancias de un periodo, cuánto dura un producto, qué pedir, y lo que
 * el chat no puede hacer. Sin modelo de lenguaje y sin tocar la base: devuelve
 * qué se pide y de qué producto, y chat.service lo responde.
 *
 * Recibe el texto normalizado (minúsculas, sin tildes). Devuelve null si no
 * reconoce nada, para que siga el flujo de siempre.
 */
const { detectarPeriodo, quitarPeriodo } = require('../lib/periodoTexto.util');

// Formas de decir lo mismo, llevadas a la que ya entiende el resto del chat.
const SINONIMOS = [
  [/\b(?:en|de|a) (?:la|mi|el) (?:tienda|negocio|local|bodega|nevera|estante)\b|\b(?:todav[ií]a|a[uú]n|porfa(?:vor|vorcito)?|por favor|oiga|mira|entonces|pues)\b/gi, ' '],
  [/\btenemos\b|^tienes\b/gi, 'tengo'],
  [/\bse (?:fueron|llevaron|despacharon)\b/gi, 'se vendieron'],
  [/\b(mas|más|menos) (?:popular(?:es)?|pedid[oa]s?|apetecid[oa]s?)\b/gi, '$1 vendido'],
  [/\b(mas|más|menos) (?:plata|dinero) (?:me |nos )?(?:da|deja|dejan|dan)\b/gi, '$1 rentable'],
  [/\bvendimos\b/gi, 'vendi'],
  [/\b(?:hemos|habemos) vendido\b/gi, 'he vendido'],
  [/\bsurtir\b/gi, 'comprar'],
  [/\b(?:q|k|ke)\b/gi, 'que'],
  [/\b(?:que es )?lo que (mas|más|menos) (?:sale|se mueve|se lleva|se llevan|piden|compran)\b/gi, 'lo $1 vendido'],
  [/\bque (?:es lo que )?(mas|más|menos) (?:sale|se mueve|piden|compran)\b/gi, 'lo $1 vendido'],
  [/\bque (?:se mueve|sale) (mas|más|menos)\b/gi, 'lo $1 vendido'],
  [/\b(?:me |nos )?dejan? (mas|más|menos)$/gi, '$1 rentable'],
  [/\b(?:vale|merece) la pena\b/gi, 'conviene'],
  [/\bproductos? top\b|\bproductos? estrellas?\b|\bmejores productos\b/gi, 'productos mas vendidos'],
  [/\bpeores productos\b/gi, 'productos menos vendidos'],
];
/** Aplica los sinónimos. Sirve para texto normalizado o tal como se escribió. */
const aclarar = (texto) => SINONIMOS.reduce((t, [de, a]) => t.replace(de, a), texto).replace(/\s+/g, ' ')
  .replace(/^\s*,\s*/, '').replace(/\s+([?!.,])/g, '$1').trim();

const EMPAQUE = '(?:cajas?|libras?|kilos?|gramos|litros?|paquetes?|bolsas?|botellas?|latas?|unidad(?:es)?|canastas?)';
const ANTES = new RegExp(`^(?:(?:a|al|de|del|el|la|los|las|un|una|cada|mas|mi|mis|${EMPAQUE} de)\\s+)+`);
const DESPUES = /(?:\s+(?:tengo|tenemos|hay|quedan?|queda|me|nos|se|ahora|hoy|ya|cada un[oa]|por favor|porfa|en (?:la tienda|el inventario|inventario|stock)))+$/;

/** "las cajas de cerveza que" -> "cerveza". */
function limpiarNombre(texto) {
  return texto.replace(/[¿?¡!,;:]+|\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(ANTES, '').replace(DESPUES, '').trim();
}

// "de noviembre", "de ayer": un periodo, no un producto.
const esPeriodo = (texto) => Boolean(detectarPeriodo(`de ${texto}`)) && !quitarPeriodo(`de ${texto}`);

// No nombran un producto: "qué debo pedir", "cuánto cuesta eso".
const VACIO = /^(?:productos?|articulos?|cosas?|eso|esto|esa|ese|esta|este|algo|todo|nada|mas|menos|inventario|stock|mercancia|negocio|tienda|proveedor(?:es)?|ventas?|(?:al|para el) proveedor)?$/;
const producto = (texto) => {
  const nombre = quitarPeriodo(limpiarNombre(texto));
  return VACIO.test(nombre) || esPeriodo(nombre) || nombre.length > 80 ? null : nombre;
};

const ACABADO = '(?:muy )?(?:baj[oa]s?|bajit[oa]s?|agotad[oa]s?|acabad[oa]s?|por (?:acabarse|debajo)|en cero|sin stock|acabando|agotando)';

const PEDIR = '(?:pedir|comprar|encargar|reponer|traer)';
const DEBO = '(?:debo|deberia|tengo que|hay que|me toca|necesito|conviene|podria)';

const ACCIONES = [
  ['fiado', /\bfiad[oa]s?\b|\bfiar\b|\bme deben?\b|\b(?:me|nos) (?:quedo|quedan?) debiendo\b/],
  ['pago', /\b(?:nequi|daviplata|datafono|tarjeta|transferencia|bancolombia|qr)\b/],
  ['crear', /^(?:agreg|anad|cre|registr|met)\w* (?:un |una |mas |los |mis )?(?:nuev[oa]s? )?(?:productos?|articulos?)\b/],
  ['equipo', /^(?:sac|quit|despid|despedi|elimin|borr)\w* (?:a |al )?(?:un |una |mi )?(?:emplead|vendedor|persona|trabajador|miembro)/],
  ['corregir', /^(?:borr|elimin|quit)\w* .*\b(?:venta|factura)s?\b/],
  ['stock', /\b(?:dano|danaron|vencio|vencieron|robaron|rompio|rompieron|se perdio|se perdieron)\b/],
  ['corregir', /^(?:anul|cancel|revert|revers|deshac|deshag|devolv|devuelv|corrig|correg)\w*\b/],
  ['etiquetas', /^(?:imprim|gener)\w* .*\b(?:etiquetas?|codigos?)\b/],
  ['equipo', /^(?:(?:dale|darle|dar|doy) )?(?:acceso|permiso) a\b/],
  ['stock', /^(?:pon|ponle|poner|ponerle)\b.*\b(?:stock|inventario|unidades)\b/],
  ['clave', /\bcontrasena\b|\bmi clave\b/],
  ['importar', /\b(?:excel|csv)\b/],
  ['equipo', /^(?:invit|agrega(?:r)? (?:a )?(?:un |una )?(?:emplead|vendedor|persona))/],
  ['gasto', /^(?:registr|anot|agreg|apunt)\w* (?:un |el |los |mis )?(?:gasto|arriendo|nomina)/],
  ['venta', /^(?:vend[eo]|vender|cobr\w+|registr\w*|anot\w*|haz|hacer|hago)\b.*\b(?:ventas?|facturas?|\d+)\b/],
  ['venta', /^(?:vende|vender|cobra|cobrar|facturar)\b(?! mas\b)/],
  ['producto', /^(?:cambi|edit|actualiz|modific|sub|baj)\w* (?:el |los |la )?(?:precio|costo|nombre|codigo|producto)/],
  ['producto', /^(?:borr|elimin|quit)\w* (?:el |la |los |las |un |una )?\w/],
  ['stock', /^(?:agreg|sum|anad|met|carg|ajust|rest|descont)\w* .*\b(?:\d+|stock|inventario)\b/],
];
// "cómo registro…", "quiero registrar…", "puedes registrar…" piden la misma acción.
const RODEO = /^(?:(?:y|oye|por favor|me|le|les|como|donde|quiero|quisiera|necesito|puedes|podrias|puedo|hago para|hacer para|ayudame a) )+/;

const SIN_DATO = [
  ['dia_hora', /\b(?:los|en) (?:fines de semana|lunes|martes|miercoles|jueves|viernes|sabados|domingos)\b(?=.*\b(?:mas|menos)\b)|\b(?:mas|menos)\b.*\blos (?:fines de semana|lunes|martes|miercoles|jueves|viernes|sabados|domingos)\b/],
  ['ultima', /^(?:donde|como|en donde) (?:puedo )?(?:veo|ver|encuentro|estan|miro) .*\bventas\b/],
  ['venta_grande', /\bventas? mas (?:grande|alta|pequena|baja)\b|\b(?:mayor|menor) venta\b/],
  ['dia_hora', /\bventas? por (?:dia|hora|semana|mes)\b|\bentre semana\b/],
  ['vendedor', /\bquien(?:es)?\b.*\bvend/],
  ['ultima', /\bultimas? ventas?\b/],
  ['dia_hora', /\b(?:que|cual(?: es| fue)?|a que) (?:mi |el |la )?(?:mejor |peor )?(?:dia|hora)\b.*\b(?:vend|venta)|\b(?:mejor|peor) (?:dia|hora)\b/],
  ['proveedor', /\ba quien (?:le )?(?:compro|pido|encargo)\b|\bproveedor(?:es)? (?:de|del)\b|\b(?:quien|cual) (?:es|son) (?:mi|mis|el|los) proveedor/],
];

// Cada regla: [tipo, expresión con el producto en el último grupo].
const CON_PRODUCTO = [
  ['costo', /\b(?:en|a) (?:cuanto|como) (?:compro|compre|me dejan?) (.+)$/],
  ['ficha', /\b(?:que|cual) (?:precio|valor|costo) (?:tienen?|es el de) (.+)$/],
  ['ficha', /\bvalor (?:de|del) (.+)$/],
  ['ficha', /\bprecio (?:le )?(?:tengo|puse|doy) (?:a|al) (.+)$/],
  ['stock', /\bminimo\b.*\b(?:de|del) (.+)$/],
  ['prediccion', /\b(?:me |nos )?(?:alcanzan?|alcanzara|rinden?) (.+?)(?: (?:para|hasta) .*)?$/],
  ['prediccion', /\bcuanto (?:tiempo )?(?:me |nos )?duran? (.+)$/],
  ['prediccion', /\bcuant[oa]s? (?:voy|vamos) a (?:necesitar|gastar|ocupar) (?:de )?(.+)$/],
  ['prediccion', /\b(?:habra|va a haber) .*\b(?:ventas?|demanda) de (.+)$/],
  ['prediccion', /\bcuant[oa]s? (.+?) (?:hago|preparo|horneo|voy a necesitar)\b/],
  ['costo', /\b(?:costo|margen|ganancia|utilidad) (?:de|del|por|con) (.+)$/],
  ['costo', /\bcuanto me (?:cuestan?|salen?|valen?) (.+)$/],
  ['ganancia_producto', /\b(?:cuanto )?(?:le |me )?(?:gane|ganado|saque|dejo|dejaron|hice) (?:con|por|en|a|al) (.+)$/],
  ['costo', /\bcuanto (?:le )?(?:gano|saco|me gano) (?:con|por|en|a|al) (.+)$/],
  ['ficha', /\bprecios? (?:de venta )?(?:de|del|al) (.+)$/],
  ['ficha', /\bcuanto (?:cuestan?|valen?|salen?) (.+)$/],
  ['ficha', /\ba (?:cuanto|como) (?:estan?|vendo|vendemos|doy|tengo|salen?) (.+)$/],
  ['ficha', /\b(?:codigo(?: de barras)?|categoria|informacion|info|datos|detalles?) (?:de|del|es|son) (.+)$/],
  ['stock', new RegExp(`^(?:y )?(?:ya )?estan? ${ACABADO} (.+)$`)],
  ['stock', new RegExp(`^(?:y )?(?:el |la |los |las )(.+?) (?:ya )?(?:se )?estan? ${ACABADO}(?: del minimo| de stock)?$`)],
  ['stock', /^(?:y )?(?:ya )?se (?:me )?acab(?:o|aron) (.+)$/],
  ['prediccion', /\bcuando se (?:me |nos )?(?:acaban?|terminan?|agotan?) (.+)$/],
  ['prediccion', /\bcuantos dias (?:me |nos )?(?:alcanzan?|duran?|quedan?) (?:de )?(.+)$/],
  ['prediccion', /\b(?:prediccion|pronostico|proyeccion) (?:de|del|para) (?:demanda de |ventas? de )?(.+)$/],
  ['prediccion', /\bcuant[oa]s? (.+?) (?:voy|vamos|se va|se van) a vender\b/],
  ['compra', new RegExp(`\\bcuant[oa]s? (?:${DEBO} )?(?:${PEDIR}|pido|compro|encargo) (?:de|del) (.+)$`)],
  ['compra', new RegExp(`\\bcuant[oa]s? (.+?) (?:${DEBO} )?(?:${PEDIR}|pido|compro|encargo)$`)],
  ['compra', new RegExp(`\\b${DEBO} (?:pedir|encargar) (.+)$`)],
  ['compra', /^(?:y )?tengo que comprar (.+)$/],
];

const SIN_PRODUCTO = [
  ['concepto', /^(?:que (?:es|son|significa|quiere decir)|como funcionan?|para que sirven?) (?!lo |mas |menos )/],
  ['precios', /^que (?:producto )?(?:vale|cuesta) (?:mas|menos)$/],
  ['reorden', /^(?:y )?que (?:me )?hace falta(?: comprar| pedir)?$|^(?:y )?que pedidos? (?:hago|debo hacer|toca)$/],
  // "cuánto vendí" no va aquí: puede seguir hablando del producto anterior.
  ['ventas_total', /^(?:y )?que (?:he |llevo )?(?:vendi|vendido)$|^(?:y )?cuanto (?:he |llevo )?(?:facturado|facture)$|^(?:el |mi )?total (?:de )?(?:ventas|vendido)$/],
  ['ventas_total', /\bticket promedio\b|\bventa promedio\b|^(?:y )?cuant[oa]s (?:clientes|facturas|ventas|personas) (?:atendi|tuve|hice|vinieron|compraron|hubo|van|llevo|he atendido|he hecho)?$/],
  // "¿y cuánta pido?": el producto es el de la pregunta anterior.
  ['compra_anterior', new RegExp(`^(?:y )?cuant[oa]s? (?:${DEBO} )?(?:${PEDIR}|pido|compro|encargo)$`)],
  ['precios', /\b(?:mas|menos) (?:car[oa]s?|barat[oa]s?|costos[oa]s?|economic[oa]s?)\b|\bprecios? mas (?:alto|bajo)s?\b/],
  ['valor_inventario', /\b(?:cuanto vale|valor de|cuanto cuesta) (?:todo )?(?:el |mi |del )?(?:inventario|mercancia|stock)\b|\bcuant[oa] (?:plata|dinero|capital) (?:tengo|hay)\b/],
  ['catalogo', /^(?:dame |muestrame |ver )?(?:la |una |el )?(?:lista|listado|catalogo) (?:de|con) (?:todos )?(?:los |mis )?productos$/],
  ['catalogo', /^(?:cuantos|que|cuales) (?:son (?:mis |los )?)?(?:productos|articulos)(?: diferentes| distintos)?(?: (?:tengo|hay|vendo|manejo|tenemos|manejamos))?(?: (?:en total|en la tienda|en el inventario|registrados))?$/],
  ['catalogo', /^cuanto inventario (?:tengo|hay)$/],
  ['reorden', new RegExp(`^(?:y )?que (?:mas )?(?:tengo que|hay que|me toca|debo) (?:${PEDIR})(?: (?:al|del) (?:proveedor|mayorista)| hoy| ya)$|^(?:y )?que (?:mas )?(?:tengo que|hay que|me toca) (?:${PEDIR})$`)],
  ['reorden', /^(?:y )?que (?:le )?(?:pido|compro|encargo)(?: al proveedor| hoy| ya)?$/],
  ['reorden', /\blista de (?:compras?|pedidos?)\b/],
  ['sin_movimiento', /\bque (?:productos? |cosas? )?no (?:se )?(?:vend\w+|(?:han?|he|hemos) vendido)\b|\bproductos? (?:que no se vend\w+|sin ventas|quedados)\b/],
  ['prediccion', /\bque (?:productos? )?(?:se )?(?:va|van|voy|vamos) a vender\b/],
];

const GASTO = /\b(?:gaste|gasto|gastos|gastado|gastamos|gastando|cuanto pago de|arriendo|nomina)\b/;
const GANANCIA = /\b(?:gane|gano|ganamos|ganado|ganando|ganancias?|utilidad(?:es)?|margen|perdi|pierdo|perdiendo|perdidas)\b|\bplata (?:hice|hicimos|entro|me quedo|me queda)\b|\bcuanto (?:hice|he hecho|me quedo|nos quedo)\b|\bcomo (?:me|nos) (?:fue|ha ido)\b|\bcomo (?:va|van|estan?) (?:las |mis )?finanzas\b|^(?:y )?(?:voy|vamos|estoy|estamos) (?:muy )?(?:bien|mal)\b/;

function entenderConsulta(normalizado) {
  const n = aclarar(normalizado).replace(/[¿?¡!,;:]+|\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return null;

  // "¿vendí más hoy o ayer?"
  const partes = /\b(?:vend\w*|ventas?)\b/.test(n) ? n.split(/\s(?:o|que|u)\s/) : [];
  const comparados = partes.map((p) => detectarPeriodo(p));
  if (comparados.length === 2 && comparados.every(Boolean) && comparados[0].etiqueta !== comparados[1].etiqueta) {
    return { tipo: 'comparar_ventas', producto: null, periodos: comparados };
  }

  const pedido = n.replace(RODEO, '');
  for (const [accion, regla] of ACCIONES) if (regla.test(pedido)) return { tipo: 'accion', accion };

  for (const [motivo, regla] of SIN_DATO) if (regla.test(n)) return { tipo: 'sin_dato', motivo };

  const periodo = detectarPeriodo(n);
  const sinPeriodo = quitarPeriodo(n);
  for (const [tipo, regla] of SIN_PRODUCTO) if (regla.test(n) || regla.test(sinPeriodo)) return { tipo, producto: null, periodo };

  for (const [tipo, regla] of CON_PRODUCTO) {
    const nombre = producto(n.match(regla)?.[1] ?? '');
    if (nombre) return { tipo, producto: nombre, periodo };
  }

  // "más rentable", "deja más ganancia": es un ranking, lo resuelve el clasificador.
  if (/\b(?:mas|menos|mejor|peor)\b/.test(n) && !GASTO.test(n)) return null;
  if (GASTO.test(n)) return { tipo: 'gasto', producto: null, periodo };
  if (GANANCIA.test(n) && !/\bproductos?\b|\bventas?\b|\bquien(?:es)?\b/.test(n)) {
    return periodo ? { tipo: 'ganancia', producto: null, periodo } : { tipo: 'ganancia', producto: null, periodo, dudosa: true };
  }
  return null;
}

// Último recurso, cuando la frase nombra un producto pero ninguna regla la reconoce
// ("el café cuánto vale", "hasta cuándo me dura la leche"): decide por las palabras.
const TEMAS = [
  ['prediccion', /\b(?:dura|duran|durara|alcanza|alcanzan|rinde|acaba|acaban|necesito|necesitare|(?:voy|vamos|va|van) a (?:vender|necesitar))\b/],
  ['costo', /\b(?:costo|cuesta a mi|margen|gano|ganancia|utilidad)\b/],
  ['ficha', /\b(?:precio|vale|valen|cuesta|cuestan|cobro|cobrar|valor|codigo|categoria)\b/],
  ['compra', /\b(?:pedido|pedir|pido|comprar|compro|encargar|encargo|reponer|traer)\b/],
  ['ventas', /\b(?:vend\w+|ventas?)\b/],
  ['stock', /\b(?:hay|tengo|queda|quedan|stock|minimo|suficiente|existencias?|falta|faltan|baj[oa]s?|cuant[oa]s?)\b/],
];
const temaDe = (normalizado) => TEMAS.find(([, regla]) => regla.test(normalizado))?.[0] ?? 'ficha';

const raiz = (palabra) => palabra.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/(?<=[^aeiou])es$/, '').replace(/s$/, '');

/** La categoría del negocio que nombra el mensaje ("bebida" -> "Bebidas"), o null. */
function categoriaEn(normalizado, categorias) {
  const palabras = new Set(normalizado.split(/[^a-z0-9ñ]+/).filter((p) => p.length > 3).map(raiz));
  return categorias.find((c) => c.split(/\s+/).every((p) => palabras.has(raiz(p)))) ?? null;
}

// Lo que el chat no hace, con la pantalla donde sí se hace y el permiso que pide.
const TEXTO_ACCION = {
  pago: [null, 'La app registra con cuánto pagó el cliente, pero no distingue el medio de pago ni se conecta con Nequi, datáfonos o bancos. Cobra por fuera y registra la venta en «Ventas».'],
  crear: ['gestionarProductos', 'Escribe «crear producto» y te pido los datos uno por uno. También puedes hacerlo en «Inventario», con «Añadir producto».'],
  fiado: [null, 'La app todavía no maneja ventas fiadas ni lo que te deben los clientes. Si registras la venta, cuenta como pagada.'],
  corregir: [null, 'La app todavía no permite anular ni editar una venta confirmada. Si el cliente devolvió mercancía, súmala al stock en «Inventario», con «Merma o ajuste».'],
  etiquetas: [null, 'Las etiquetas con código de barras se imprimen en «Inventario», con el botón «Imprimir etiquetas».'],
  venta: ['crearVentas', 'Las ventas se registran en «Ventas»: escanea o agrega los productos, escribe con cuánto pagó el cliente y confirma.'],
  gasto: ['gestionarGastos', 'Los gastos se registran en «Contabilidad», con el botón «Registrar gasto».'],
  producto: ['gestionarProductos', 'Desde el chat puedo crear productos, pero no cambiarlos ni borrarlos. Hazlo en «Inventario», con los botones de la fila del producto.'],
  stock: ['modificarInventario', 'El stock se ajusta en «Inventario», en la fila del producto, eligiendo qué pasó: llegó mercancía, se dañó, se venció…'],
  equipo: ['gestionarMiembros', 'Las personas se invitan en «Equipo», con el botón «Invitar miembro». Deben tener cuenta en la app. Ahí mismo se cambian sus roles o se quitan del equipo.'],
  importar: ['gestionarProductos', 'Los productos se cargan desde Excel o CSV en «Inventario», con el botón «Importar / Exportar».'],
  clave: [null, 'La contraseña se cambia en tu perfil. Si la olvidaste, usa la opción de recuperarla en la pantalla de inicio de sesión.'],
};

const TEXTO_SIN_DATO = {
  vendedor: 'Las ventas no guardan qué persona las hizo, así que no puedo decirte quién vendió más.',
  ultima: 'Las ventas más recientes están en «Ventas», con sus productos y el vuelto.',
  dia_hora: 'Todavía no comparo días ni horas. Puedo decirte cuánto vendiste un día concreto, como «¿cuánto vendí el lunes?».',
  venta_grande: 'Todavía no comparo ventas una por una. En «Ventas» ves las más recientes con su total.',
  proveedor: 'La app todavía no guarda el proveedor de cada producto.',
};

module.exports = {
  entenderConsulta, temaDe, aclarar, limpiarNombre, categoriaEn, raiz, TEXTO_ACCION, TEXTO_SIN_DATO,
};
