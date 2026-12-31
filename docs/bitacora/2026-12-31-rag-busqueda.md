# Lecciones del asistente: búsqueda y evaluación

Rama: `feat/rag-busqueda`, segunda de cuatro. Parte de `feat/rag-indexado`.

## Problema

Las lecciones ya se indexan, pero no hay forma de encontrar la que responde una pregunta ni de saber si la búsqueda acierta.

## Causa

No es un fallo: es el siguiente paso del plan en [`odd/tasks/rag-asistente.md`](../../odd/tasks/rag-asistente.md). **El chat sigue sin cambios.**

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/lib/rag/similitud.js` | Similitud coseno, cantidad máxima y umbral. |
| `backend/src/lib/rag/busqueda.js` | Busca entre los fragmentos publicados del modelo actual y dice de qué lecciones salen. |
| `backend/src/lib/rag/evaluacion.js`, `backend/scripts/evaluar-rag.js` | `npm run rag:evaluar`: aciertos, fallos y umbral sugerido. |
| `backend/src/config/env.js` | `RAG_UMBRAL`, 0,5 provisional hasta medir con el modelo real. |
| `.gitignore` | La carpeta `lecciones/`: su contenido no es público. |

## Por qué así

- **Compara contra todos los fragmentos en memoria.** Es exacto y son decenas. Todo queda en `busqueda.js`, por si algún día hace falta una base vectorial.
- **Cuatro fragmentos por pregunta**, para poder combinar dos secciones o dos lecciones.
- **La evaluación no usa base de datos**: en el equipo con GPU bastan Node, Ollama y la carpeta de lecciones.
- **Incluye preguntas que ninguna lección responde.** Sin ellas no se puede elegir un umbral que evite respuestas inventadas.
- **Una pregunta sobre dos temas solo cuenta como acierto si aparecen las dos lecciones.**

## Pruebas

- 9 pruebas nuevas, vistas fallar antes del código. Suite del backend: 301 de 301, en un MySQL desechable.
- Comando ejecutado con 16 lecciones y 46 preguntas. Con embeddings simulados acierta 29 de 40, lo que solo comprueba que el comando funciona: el simulado compara palabras, no significados.
- Sin Ollama, el comando informa el error y termina con código 1.

## Pendiente

- Medir con `qwen3-embedding:0.6b` y `bge-m3`. La meta es el 85 %.
- Fijar `RAG_UMBRAL` con ese resultado.
