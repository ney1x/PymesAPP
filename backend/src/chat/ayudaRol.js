/**
 * "¿Qué puedo hacer?": responde según el rol de quien pregunta, con la misma
 * matriz (CAPACIDADES) que usan las pantallas. Sin modelo de lenguaje.
 */
const { CAPACIDADES } = require('../services/permisos');

const NOMBRE_ROL = { OWNER: 'Dueño', VENDEDOR: 'Vendedor', INVENTARIO: 'Inventario', ANALISTA: 'Analista' };

// [capacidad que lo permite (null: cualquier rol), qué es, ejemplo]
const PREGUNTAS = [
  [null, 'Stock', '¿cuánto arroz tengo?'],
  [null, 'Precios', '¿cuánto cuesta la leche?'],
  [null, 'Productos por acabarse', '¿qué productos están bajos?'],
  [null, 'Qué reponer', '¿qué debo comprar?'],
  ['verVentas', 'Ventas', '¿cuánto vendí hoy?'],
  ['verReportesFinancieros', 'Ganancias y gastos', '¿cuánto gané este mes?'],
  ['verDashboard', 'Resumen del negocio', 'dame un resumen'],
  ['verPredicciones', 'Predicciones', '¿cuánto voy a vender de arroz la próxima semana?'],
  ['gestionarProductos', 'Crear productos', 'crear producto'],
];

const ACCIONES = [
  ['crearVentas', 'Registrar ventas'],
  ['modificarInventario', 'Ajustar el stock'],
  ['gestionarGastos', 'Registrar gastos'],
  ['gestionarMiembros', 'Invitar personas y asignarles un rol'],
];

const BLOQUEOS = [
  ['verVentas', 'ventas'],
  ['verReportesFinancieros', 'ganancias y gastos'],
  ['verDashboard', 'resumen del negocio'],
  ['verPredicciones', 'predicciones'],
  ['gestionarProductos', 'crear productos'],
];

const COLA = '(?:\\s+(?:yo|aqui|contigo|con (?:mi|este) (?:rol|cuenta|usuario)|en (?:la|esta) (?:app|aplicacion|pagina)))*';
const AYUDA = new RegExp([
  `^(?:y )?que (?:cosas |mas )?puedo (?:hacer|ver|consultar|preguntar(?:te)?)${COLA}$`,
  '\\bque (?:cosas )?(?:me )?(?:puedes|sabes|dejas) (?:hacer|decir|responder|ver)\\b',
  `\\bsoy (?:el |la |un |una )?\\w+ (?:y )?que puedo (?:hacer|ver)${COLA}$`,
  '\\ba que tengo acceso\\b|^puedo (?:ver|consultar|entrar a) ',
  '\\b(?:como|en que) (?:me )?(?:puedes ayudar(?:me)?|ayudas)\\b|\\bque (?:me )?puedes ayudar\\b|^(?:dime|muestrame) (?:lo )?que (?:sabes|puedes)(?: hacer)?$',
  '^(?:ayudame(?: con .*)?|opciones|menu|help|para que (?:me )?sirves(?: tu)?|(?:quien|que) (?:eres|soy)|como te llamas|que funciones tienes)$',
  '\\b(?:ayuda|capacidades)\\b',
  '\\b(?:mi|que) rol\\b|\\b(?:mis|que) permisos\\b',
  '\\bno (?:puedo|me deja) (?:ver|entrar|abrir|consultar)\\b|\\bno me (?:sale|aparece|muestra) (?!nada)',
].join('|'));

/** Recibe el texto ya normalizado (sin tildes, en minúsculas). */
const esPreguntaDeAyuda = (normalizado) => AYUDA.test(normalizado.replace(/[¿?¡!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim());

const unir = (partes) => (partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0]);

/** `accesos`: un elemento por negocio, `{ nombre, roles }` (ver permisos.rolesPorPyme). */
function textoAyuda(accesos) {
  if (accesos.length === 0) {
    return 'Todavía no perteneces a ningún negocio. Crea el tuyo en «Mis PYMES» o acepta una invitación en «Notificaciones», y te ayudo con su stock y sus ventas.';
  }

  const rolesDe = ({ roles }) => unir(roles.map((rol) => NOMBRE_ROL[rol] || rol));
  const [primero] = accesos;
  const quien = accesos.length === 1
    ? `${primero.roles.length > 1 ? 'Tus roles son' : 'Tu rol es'} ${rolesDe(primero)}${primero.nombre ? ` en ${primero.nombre}` : ''}.`
    : `Tu rol en cada negocio:\n${accesos.map((a) => `• ${a.nombre}: ${rolesDe(a)}`).join('\n')}`;

  // Con varios negocios basta con poder en uno: así responden también las consultas.
  const puede = (capacidad) => !capacidad
    || accesos.some(({ roles }) => roles.some((rol) => CAPACIDADES[rol]?.[capacidad]));
  const preguntas = PREGUNTAS.filter(([c]) => puede(c)).map(([, tema, ejemplo]) => `• ${tema}: «${ejemplo}»`);
  const acciones = ACCIONES.filter(([c]) => puede(c)).map(([, accion]) => `• ${accion}`);
  const bloqueos = BLOQUEOS.filter(([c]) => !puede(c)).map(([, tema]) => tema);

  return [
    quien,
    `Puedes pedirme:\n${preguntas.join('\n')}`,
    acciones.length && `En la aplicación también puedes:\n${acciones.join('\n')}`,
    bloqueos.length && `Tu rol no incluye: ${bloqueos.join(', ')}. Si lo necesitas, pídeselo al dueño.`,
  ].filter(Boolean).join('\n\n');
}

module.exports = { esPreguntaDeAyuda, textoAyuda };
