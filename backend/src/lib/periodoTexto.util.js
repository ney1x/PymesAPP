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

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const CON_TILDE = { miercoles: 'miércoles', sabado: 'sábado' };
// El mes y el año exigen preposición: "mayo" o "2026" sueltos pueden ser de un producto.
const MES_TEXTO = `(?:en|de|del|durante)\\s+(?:el\\s+)?(?:mes\\s+de\\s+)?(${MESES.join('|')})(?:\\s+(?:de\\s+|del\\s+)?(20\\d{2}))?`;
const DIA_TEXTO = `(?:el\\s+)?(?:pasado\\s+)?(${DIAS_SEMANA.join('|')})(?:\\s+pasado)?`;
const ANIO_TEXTO = '(?:en|de|del|durante)\\s+(?:el\\s+)?(?:ano\\s+)?(20\\d{2})';

const EXPRESIONES_PERIODO = [
  `${PREPOSICION}(?:el\\s+|este\\s+)?(?:pasado\\s+)?fin\\s+de\\s+semana(?:\\s+pasado)?`,
  MES_TEXTO,
  ANIO_TEXTO,
  `${PREPOSICION}${DIA_TEXTO}`,
  `${PREPOSICION}(?:antier|anteayer|antes\\s+de\\s+ayer)`,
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

  const unDia = (etiqueta, d) => periodo(etiqueta, inicio(anio, mes, d), antesDe(inicio(anio, mes, d + 1)));
  if (/\b(?:antier|anteayer|antes\s+de\s+ayer)\b/.test(texto)) return unDia('Antier', dia - 2);
  if (/\bhoy\b/.test(texto)) return periodo('Hoy', inicio(anio, mes, dia));
  if (/\bayer\b/.test(texto)) return periodo('Ayer', inicio(anio, mes, dia - 1), antesDe(inicio(anio, mes, dia)));

  // El último que empezó: si hoy es sábado o domingo, el de ahora.
  if (/\bfin\s+de\s+semana\b/.test(texto) && !/\b(?:proximo|siguiente)\b/.test(texto)) {
    const sabado = dia - ((local.getUTCDay() + 1) % 7);
    const fin = inicio(anio, mes, sabado + 2);
    return periodo('El fin de semana', inicio(anio, mes, sabado), fin > ahora ? ahora : antesDe(fin));
  }
  // "el lunes" es el último lunes que ya pasó; "en diciembre", el más reciente.
  const nombrado = texto.match(new RegExp(`\\b${DIA_TEXTO}\\b`))?.[1];
  if (nombrado) {
    const atras = ((local.getUTCDay() - DIAS_SEMANA.indexOf(nombrado) + 7) % 7) || 7;
    return unDia(`El ${CON_TILDE[nombrado] ?? nombrado}`, dia - atras);
  }
  const hastaFinDe = (fin) => (fin > ahora ? ahora : antesDe(fin));
  const delMes = texto.match(new RegExp(`\\b${MES_TEXTO}\\b`));
  if (delMes) {
    const m = MESES.indexOf(delMes[1]);
    const y = Number(delMes[2]) || (m > mes ? anio - 1 : anio);
    const desde = inicio(y, m, 1);
    if (desde > ahora) return null;
    return periodo(`En ${delMes[1]}${y === anio ? '' : ` de ${y}`}`, desde, hastaFinDe(inicio(y, m + 1, 1)));
  }
  const delAnio = Number(texto.match(new RegExp(`\\b${ANIO_TEXTO}\\b`))?.[1]);
  if (delAnio && delAnio <= anio) return periodo(`En ${delAnio}`, inicio(delAnio, 0, 1), hastaFinDe(inicio(delAnio + 1, 0, 1)));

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
