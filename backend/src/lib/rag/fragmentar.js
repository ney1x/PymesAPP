// Divide una lección en fragmentos: uno por sección, y las secciones largas en
// varios que repiten el encabezado y se solapan.
//
// Si cambian las reglas de aquí, subir VERSION para que se reindexe todo.
const VERSION = 1;
const MAXIMO = 1200;
const SOLAPE = 200;
const CABEZA_MAXIMA = 300;
const ENCABEZADO = /^#{1,6}\s+\S/;

function secciones(texto) {
  const lista = [{ encabezado: [], cuerpo: [] }];
  let enCodigo = false;
  for (const linea of texto.split('\n')) {
    let actual = lista[lista.length - 1];
    if (/^\s*```/.test(linea)) enCodigo = !enCodigo;
    if (!enCodigo && ENCABEZADO.test(linea)) {
      // Un encabezado sin texto da contexto a la sección que sigue.
      if (actual.cuerpo.join('').trim()) {
        actual = { encabezado: [], cuerpo: [] };
        lista.push(actual);
      }
      actual.encabezado.push(linea.trim());
      actual.cuerpo = [];
    } else {
      actual.cuerpo.push(linea);
    }
  }
  return lista
    .map((s) => ({ encabezado: s.encabezado.join('\n'), cuerpo: s.cuerpo.join('\n').trim() }))
    // Un encabezado final sin texto, o uno desmedido, se trata como texto: no se pierde.
    .map((s) => (s.cuerpo && s.encabezado.length <= CABEZA_MAXIMA
      ? s
      : { encabezado: '', cuerpo: `${s.encabezado}\n${s.cuerpo}`.trim() }))
    .filter((s) => s.cuerpo);
}

// Corta tras cada frase o salto de línea; "1. " no cuenta como fin de frase. Lo que
// no cabe se corta por caracteres completos, que ocupan hasta 2 unidades de largo.
function unidades(cuerpo, espacio) {
  return cuerpo
    .split(/(?<=[^\d\s][.!?]\s|\n)/)
    .flatMap((u) => (u.length <= espacio ? [u] : u.match(new RegExp(`.{1,${Math.floor(espacio / 2)}}`, 'gsu'))));
}

// Final de un texto, desde el inicio de una palabra.
const cola = (texto, n) => (n > 0 ? texto.slice(-n).match(/\s(\S.*)$/s)?.[1] ?? '' : '');

const largo = (partes) => partes.reduce((n, p) => n + p.length, 0);

function dividir(cuerpo, espacio, solape) {
  if (cuerpo.length <= espacio) return [cuerpo];
  const trozos = [];
  let actual = [];
  for (const unidad of unidades(cuerpo, espacio)) {
    if (actual.length && largo(actual) + unidad.length > espacio) {
      const texto = actual.join('');
      trozos.push(texto.trim());
      const cabe = Math.min(solape, espacio - unidad.length);
      while (actual.length && largo(actual) > cabe) actual.shift();
      if (!actual.length) actual = [cola(texto, cabe)].filter(Boolean);
    }
    actual.push(unidad);
  }
  trozos.push(actual.join('').trim());
  return trozos.filter(Boolean);
}

function fragmentar(titulo, contenido, { maximo = MAXIMO, solape = SOLAPE } = {}) {
  const texto = contenido.replace(/\r\n?/g, '\n').trim();
  const fragmentos = secciones(texto).flatMap(({ encabezado, cuerpo }) => {
    // El título solo entra donde no hay encabezado: así una sección repetida da
    // el mismo fragmento en todas las lecciones.
    const cabeza = encabezado || `# ${titulo}`;
    return dividir(cuerpo, maximo - cabeza.length - 1, solape).map((t) => `${cabeza}\n${t}`);
  });
  return [...new Set(fragmentos)];
}

module.exports = { fragmentar, VERSION };
