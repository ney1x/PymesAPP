// Períodos de tiempo escritos en lenguaje natural ("hoy", "el mes pasado",
// "últimos 15 días") para el asistente. Recibe texto ya normalizado: en
// minúsculas y sin tildes (ver normalizarTexto en chat.service).

const DIA_MS = 24 * 60 * 60 * 1000;
// El calendario es el de Colombia (UTC-5, sin horario de verano) y no el del
// servidor: en un contenedor en UTC, "hoy" cambiaría de día a las 7 p. m.
const DESFASE_MS = 5 * 60 * 60 * 1000;

const UNIDADES = 'dias?|semanas?|mes(?:es)?|anos?';
const CALIFICADOR = 'ultim[oa]s?|proxim[oa]s?|siguientes?|pasad[oa]s?|anterior(?:es)?';
const PREPOSICION = '(?:(?:en|durante|de|del|para|por)\\s+)?';
const ARTICULO = '(?:(?:el|la|los|las|este|esta|estos|estas)\\s+)?';

const EXPRESIONES_PERIODO = [
  // "los ultimos 15 dias", "la proxima semana", "15 dias"
  `${PREPOSICION}${ARTICULO}(?:(?:${CALIFICADOR})\\s+(?:\\d+\\s+)?|\\d+\\s+)(?:${UNIDADES})`,
  // "el mes pasado", "la semana anterior"
  `${PREPOSICION}${ARTICULO}(?:${UNIDADES})\\s+(?:${CALIFICADOR})`,
  // "este mes", "la semana". "dia" suelto no cuenta: "protector de dia" es un producto.
  `${PREPOSICION}${ARTICULO}(?:semana|mes)`,
  `${PREPOSICION}este\\s+ano`,
  `${PREPOSICION}(?:hoy|ayer|(?:esta\\s+)?manana)`,
];
const PERIODO_RE = new RegExp(`\\b(?:${EXPRESIONES_PERIODO.join('|')})\\b`, 'g');

const quitarPeriodo = (texto) => texto.replace(PERIODO_RE, ' ').replace(/\s+/g, ' ').trim();

// -> { desde, hasta, dias, etiqueta } o null si el texto no nombra un período
// pasado o en curso.
function detectarPeriodo(texto, ahora = new Date()) {
  const local = new Date(ahora.getTime() - DESFASE_MS);
  const [anio, mes, dia] = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
  // Medianoche en Colombia; Date.UTC normaliza meses y días fuera de rango.
  const inicio = (y, m, d) => new Date(Date.UTC(y, m, d) + DESFASE_MS);
  const lunes = dia - ((local.getUTCDay() + 6) % 7);

  const periodo = (etiqueta, desde, hasta = ahora) => ({
    etiqueta, desde, hasta, dias: Math.max(1, Math.ceil((hasta - desde) / DIA_MS)),
  });
  const antesDe = (fecha) => new Date(fecha.getTime() - 1);
  const ultimosDias = (n) => periodo(`En los últimos ${n} días`, new Date(ahora.getTime() - n * DIA_MS));

  if (/\bhoy\b/.test(texto)) return periodo('Hoy', inicio(anio, mes, dia));
  if (/\bayer\b/.test(texto)) return periodo('Ayer', inicio(anio, mes, dia - 1), antesDe(inicio(anio, mes, dia)));

  const ultimos = texto.match(/\bultim[oa]s?\s+(?:(\d{1,3})\s+)?(dia|semana|mes|ano)(?:e?s)?\b/);
  if (ultimos) {
    const porUnidad = { dia: 1, semana: 7, mes: 30, ano: 365 }[ultimos[2]];
    const cantidad = Number(ultimos[1]) || (ultimos[2] === 'dia' ? 7 : 1);
    return ultimosDias(cantidad * porUnidad);
  }

  const esPasado = (unidad) => new RegExp(`\\b(?:${unidad}\\s+(?:pasad[oa]|anterior)|pasad[oa]\\s+${unidad})\\b`).test(texto);
  if (esPasado('semana')) {
    return periodo('La semana pasada', inicio(anio, mes, lunes - 7), antesDe(inicio(anio, mes, lunes)));
  }
  if (esPasado('mes')) return periodo('El mes pasado', inicio(anio, mes - 1, 1), antesDe(inicio(anio, mes, 1)));
  if (esPasado('ano')) return periodo('El año pasado', inicio(anio - 1, 0, 1), antesDe(inicio(anio, 0, 1)));

  if (/\b(?:proxim[oa]|siguiente)\b/.test(texto)) return null;
  if (/\bsemana\b/.test(texto)) return periodo('Esta semana', inicio(anio, mes, lunes));
  if (/\bmes\b/.test(texto)) return periodo('Este mes', inicio(anio, mes, 1));
  if (/\beste\s+ano\b/.test(texto)) return periodo('Este año', inicio(anio, 0, 1));
  return null;
}

module.exports = { detectarPeriodo, quitarPeriodo };
