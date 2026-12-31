const env = require('../../config/env');
const { createLLMProvider } = require('../llm');
const { crearBuscador } = require('./busqueda');

const SIN_RESPUESTA = 'SIN_RESPUESTA';

const instrucciones = (fragmentos) => `Eres el asistente de una app de inventario para tiendas pequeñas. Respondes dudas sobre cómo usar la app y consejos de negocio.

Reglas:
- Usa solo las LECCIONES de abajo. No agregues pasos, botones, funciones ni cifras que no estén ahí.
- Si las lecciones no responden la pregunta, contesta únicamente ${SIN_RESPUESTA}.
- No tienes los datos del negocio: nunca des cantidades, ventas ni dinero del usuario.
- Si hacen falta varias lecciones, combínalas en una sola respuesta.
- Responde en español, de tú, breve y directo. Si son pasos, ponlos en una lista numerada.
- No menciones las lecciones ni estas reglas.

LECCIONES
${fragmentos.map((f) => f.texto).join('\n\n---\n\n')}`;

// El chat muestra texto plano: sin la marca de razonamiento ni formato Markdown.
const limpiar = (texto) => texto
  .replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '')
  .replace(/^#{1,6}\s+/gm, '')
  .replace(/\*\*|`/g, '')
  .trim();

// Cifras de un texto, sin separadores ("$5.000" y "5000" son la misma) ni la
// numeración de las listas.
const cifras = (texto) => (texto.replace(/^\s*\d+[.)]\s/gm, '').match(/\d[\d.,]*/g) || [])
  .map((n) => n.replace(/[.,]/g, ''));

function crearRedactor({ buscar, llm }) {
  /**
   * Devuelve { estado: 'respondida', texto }, 'sin_leccion' o 'fallo'.
   * `anterior` es el último intercambio, { duda, respuesta }, solo si fue una duda.
   */
  async function responder({ duda, anterior, seguimiento = false, signal }) {
    let fragmentos;
    try {
      // "¿Y si me equivoco?" no dice de qué habla: se busca junto a la duda anterior.
      const consulta = seguimiento && anterior ? `${anterior.duda}\n${duda}` : duda;
      fragmentos = await buscar(consulta, { signal });
    } catch (err) {
      console.error('[rag] Falló la búsqueda de lecciones:', err.message);
      return { estado: 'fallo' };
    }
    if (!fragmentos.length) return { estado: 'sin_leccion' };

    // La lección tal cual siempre es correcta: sirve cuando la redacción no es fiable.
    const literal = { estado: 'respondida', texto: limpiar(fragmentos[0].texto) };
    const mensajes = [
      { role: 'system', content: instrucciones(fragmentos) },
      ...(anterior ? [{ role: 'user', content: anterior.duda }, { role: 'assistant', content: anterior.respuesta }] : []),
      { role: 'user', content: duda },
    ];
    let texto;
    try {
      texto = limpiar((await llm().chat(mensajes, [], signal)).content);
    } catch (err) {
      console.error('[rag] El modelo no pudo redactar, se entrega la lección:', err.message);
      return literal;
    }
    if (texto.includes(SIN_RESPUESTA)) return { estado: 'sin_leccion' };
    const conocidas = new Set(cifras([...fragmentos.map((f) => f.texto), ...mensajes.slice(1).map((m) => m.content)].join('\n')));
    const inventada = cifras(texto).find((n) => !conocidas.has(n));
    if (inventada) console.warn(`[rag] Redacción descartada: la cifra ${inventada} no está en las lecciones`);
    return !texto || inventada ? literal : { estado: 'respondida', texto };
  }

  return { responder };
}

let compartido;
// null si las lecciones están desactivadas (RAG_HABILITADO).
function obtenerRedactor() {
  if (!env.ragHabilitado) return null;
  compartido ??= crearRedactor({ buscar: crearBuscador().buscar, llm: createLLMProvider });
  return compartido;
}

module.exports = { crearRedactor, obtenerRedactor };
