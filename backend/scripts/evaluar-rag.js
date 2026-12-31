/**
 * Mide si la búsqueda encuentra la lección correcta. No usa la base de datos.
 *
 *   npm run rag:evaluar -- ../lecciones
 *   npm run rag:evaluar -- ../lecciones qwen3-embedding:0.6b bge-m3
 */
const env = require('../src/config/env');
const { crearEmbeddings } = require('../src/lib/rag/embeddings');
const { leerCarpeta, evaluar } = require('../src/lib/rag/evaluacion');

const META = 0.85;

async function main() {
  const [carpeta, ...modelos] = process.argv.slice(2);
  if (!carpeta) throw new Error('Uso: npm run rag:evaluar -- <carpeta de lecciones> [modelo...]');
  const datos = leerCarpeta(carpeta);
  for (const modelo of modelos.length ? modelos : [env.embeddingModel]) {
    const embeddings = crearEmbeddings({ proveedor: env.embeddingProvider, url: env.ollamaUrl, modelo });
    const inicio = Date.now();
    const r = await evaluar({ ...datos, embeddings });
    const tasa = r.total ? r.aciertos / r.total : 0;
    console.log(`\n${embeddings.modelo}: ${r.aciertos} de ${r.total} (${Math.round(tasa * 100)} %). `
      + `${tasa >= META ? 'Cumple' : 'NO cumple'} la meta del ${META * 100} %.`);
    console.log(`  ${datos.lecciones.length} lecciones, ${r.fragmentos} fragmentos, ${Date.now() - inicio} ms`);
    if (r.umbral) {
      console.log(`  RAG_UMBRAL sugerido: ${r.umbral.valor.toFixed(3)}. Responde ${r.umbral.respondidas} de ${r.total} `
        + `con lección y rechaza ${r.umbral.rechazadas} de ${r.sinLeccion} sin ella.`);
    }
    for (const f of r.fallos) {
      console.log(`  ✗ ${f.pregunta}\n      esperaba ${f.esperadas.join(', ')}; obtuvo ${f.obtenidas.join(', ')}`);
    }
  }
}

main().catch((err) => {
  console.error(err.cause ? `${err.message}: ${err.cause.message || err.cause.code}` : err.message);
  process.exitCode = 1;
});
