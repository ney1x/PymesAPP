/**
 * Distingue las dudas ("¿cómo registro una venta?"), que se responden con las
 * lecciones, de las consultas de datos ("¿cómo van mis ventas?"), que responden las
 * herramientas. Ante la duda gana el dato: lo que no se reconoce aquí sigue igual.
 */
const normalizar = (texto) => texto
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/[¿?¡!]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// "cómo" + estos verbos pregunta por el estado del negocio, no por cómo se hace algo.
const ESTADO = '(?:(?:me|nos|le|les) )?(?:va|van|voy|vamos|viene|vienen|esta|estas|estan|estamos|estaba|estuvo|estuvieron|anda|andan'
  + '|sigue|siguen|quedo|quede|quedaron|cerre|cerro|cerramos|salio|salieron|salimos|fue|fueron|ha|han|es mi|son mis|puedes ayudar\\w*)';
const INICIO = [
  `como (?!${ESTADO}\\b)`,
  'que (?:es|son) (?!lo que |mi |mis )',
  'que (?:significan?|quiere decir) ',
  'que (?:hago|hacemos|se hace|debo hacer|puedo hacer)\\b',
  'para que (?:sirven?|es|son) ',
  // Sin condición ("qué pasa con mis ventas") pregunta por los datos.
  'que pasa (?:.* )?(?:si|cuando) ',
  'explica(?:me)? ',
  'que diferencia ',
  'donde (?!.*\\b(?:mas|menos)\\b)',
  '(?:se puede|(?:lo|la|los|las) puedo) ',
  'a cuanto (?:deberia|debo|puedo) vender\\b',
].join('|');
const SALUDO = '(?:(?:hola|buenas(?: tardes| noches)?|buenos dias|oye|una pregunta|y|pero|entonces)[,.: ]+)*';
const RODEO = '(?:(?:no (?:se|entiendo)|(?:quiero|quisiera|necesito) saber|me puedes (?:decir|explicar)'
  + '|puedes (?:decirme|explicarme)|dime|sabes) )?';
const DUDA = new RegExp(`^${SALUDO}${RODEO}(?:${INICIO})`);
const PIDE_DATO = new RegExp(`^${SALUDO}(?:cuant[oa]s?|cual(?:es)?|que productos?|dame|muestrame)\\b`);
const CORTES = /\?\s+(?=\S)|\s+y\s+|[.;,]\s+/gi;
const CONECTOR = /^(?:y|pero|entonces|o)\b/;
const OTRO_PRODUCTO = /^y (?:de|del|el|la|los|las)\b/;

// También cuenta tras una coma o un punto ("me equivoqué, ¿qué hago?"), salvo que el
// mensaje empiece pidiendo un dato.
const esDuda = (texto) => DUDA.test(normalizar(texto))
  || (!PIDE_DATO.test(normalizar(texto)) && texto.split(/[.;,]\s+/).some((parte) => DUDA.test(normalizar(parte))));

function separarMixta(mensaje, esDato) {
  const pideDato = (texto) => PIDE_DATO.test(normalizar(texto)) && esDato(texto);
  for (const corte of mensaje.matchAll(CORTES)) {
    const antes = mensaje.slice(0, corte.index) + (corte[0].startsWith('?') ? '?' : '');
    const despues = mensaje.slice(corte.index + corte[0].length);
    if (pideDato(antes) && esDuda(despues)) return { tipo: 'mixta', dato: antes, duda: despues };
    if (esDuda(antes) && pideDato(despues)) return { tipo: 'mixta', dato: despues, duda: antes };
  }
  return null;
}

/**
 * `esDato(texto)` dice si el clasificador del chat reconoce una consulta de datos.
 * `trasDuda` indica que el mensaje anterior fue una duda.
 */
function detectarDuda(mensaje, { esDato, trasDuda = false }) {
  const mixta = separarMixta(mensaje, esDato);
  if (mixta) return mixta;
  const texto = normalizar(mensaje);
  if (trasDuda && CONECTOR.test(texto) && !OTRO_PRODUCTO.test(texto) && (esDuda(mensaje) || !esDato(mensaje))) {
    return { tipo: 'seguimiento', duda: mensaje };
  }
  return esDuda(mensaje) ? { tipo: 'duda', duda: mensaje } : null;
}

module.exports = { detectarDuda };
