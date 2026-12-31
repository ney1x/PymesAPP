const fs = require('node:fs');
const path = require('node:path');
const { fragmentar } = require('./fragmentar');
const { masParecidos } = require('./similitud');

/**
 * Lee una carpeta con lecciones (`clave.md`, cuya primera línea es `# Título`) y
 * `preguntas.json`: [{ pregunta, lecciones: [claves] }]. Sin claves significa que
 * ninguna lección la responde.
 */
function leerCarpeta(carpeta) {
  const lecciones = fs.readdirSync(carpeta).filter((f) => f.endsWith('.md')).sort().map((archivo) => {
    const texto = fs.readFileSync(path.join(carpeta, archivo), 'utf8').replace(/\r\n?/g, '\n');
    const partes = texto.match(/^# (.+)\n([\s\S]*)$/);
    if (!partes) throw new Error(`${archivo} debe empezar con "# Título"`);
    return { clave: path.basename(archivo, '.md'), titulo: partes[1].trim(), contenido: partes[2].trim() };
  });
  const preguntas = JSON.parse(fs.readFileSync(path.join(carpeta, 'preguntas.json'), 'utf8'));
  const claves = new Set(lecciones.map((l) => l.clave));
  for (const p of preguntas) {
    const ajena = p.lecciones.find((c) => !claves.has(c));
    if (ajena) throw new Error(`La pregunta "${p.pregunta}" espera la lección "${ajena}", que no existe`);
  }
  return { lecciones, preguntas };
}

// Umbral que mejor separa las preguntas con lección de las que no la tienen,
// dando el mismo peso a cada grupo.
function sugerirUmbral(conLeccion, sinLeccion) {
  if (!conLeccion.length || !sinLeccion.length) return null;
  const puntajes = [...new Set([...conLeccion, ...sinLeccion])].sort((a, b) => a - b);
  const candidatos = puntajes.slice(1).map((p, i) => (p + puntajes[i]) / 2);
  let mejor = { valor: 0, respondidas: conLeccion.length, rechazadas: 0, nota: 1 };
  for (const valor of candidatos) {
    const respondidas = conLeccion.filter((p) => p >= valor).length;
    const rechazadas = sinLeccion.filter((p) => p < valor).length;
    const nota = respondidas / conLeccion.length + rechazadas / sinLeccion.length;
    if (nota > mejor.nota) mejor = { valor, respondidas, rechazadas, nota };
  }
  const { nota, ...umbral } = mejor;
  return umbral;
}

/** Mide la búsqueda en memoria, sin base de datos ni modelo de chat. */
async function evaluar({ lecciones, preguntas, embeddings, cantidad = 4 }) {
  const porTexto = new Map();
  for (const l of lecciones) {
    for (const texto of fragmentar(l.titulo, l.contenido)) {
      porTexto.set(texto, [...(porTexto.get(texto) || []), l.clave]);
    }
  }
  const textos = [...porTexto.keys()];
  const vectores = await embeddings.embed(textos);
  const fragmentos = textos.map((texto, i) => ({ claves: porTexto.get(texto), vector: vectores[i] }));
  const consultas = await embeddings.embed(preguntas.map((p) => p.pregunta), 'consulta');

  // Sin umbral: primero se mide el orden y después se elige dónde cortar.
  const resultados = preguntas.map((p, i) => {
    const hallados = masParecidos(consultas[i], fragmentos, { cantidad, umbral: -1 });
    return {
      pregunta: p.pregunta,
      esperadas: p.lecciones,
      obtenidas: [...new Set(hallados.flatMap((f) => f.claves))],
      puntaje: hallados[0]?.puntaje ?? -1,
    };
  });
  const conLeccion = resultados.filter((r) => r.esperadas.length);
  const fallos = conLeccion.filter((r) => !r.esperadas.every((c) => r.obtenidas.includes(c)));
  return {
    fragmentos: fragmentos.length,
    total: conLeccion.length,
    aciertos: conLeccion.length - fallos.length,
    fallos,
    umbral: sugerirUmbral(
      conLeccion.map((r) => r.puntaje),
      resultados.filter((r) => !r.esperadas.length).map((r) => r.puntaje),
    ),
    sinLeccion: resultados.length - conLeccion.length,
  };
}

module.exports = { leerCarpeta, evaluar };
