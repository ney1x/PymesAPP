# Lecciones del asistente: responder sin modelo de lenguaje

## Problema

Para explicar una duda, el chat necesitaba un modelo que redactara. Eso obliga a tener una GPU o a pagar una API.

## Causa

No es un fallo: es una decisión de costo. La lección ya está escrita y se puede mostrar tal cual.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/lib/rag/respuesta.js` | `crearLector`: entrega la lección más parecida y las relacionadas. `RAG_REDACCION` elige entre este modo y el modelo. |
| `backend/src/services/chat.service.js` | Botones con los temas relacionados y «No es lo que busco», que registra la duda. |
| `backend/src/chat/dudas.js` | «¿Qué pasa si…?» y «¿Qué pasa con… si…?» se reconocen como dudas. |
| `backend/src/routes/lecciones.routes.js` | La pantalla de prueba usa el modo configurado. |
| `backend/src/config/env.js`, `docker-compose.yml`, `README.md` | `RAG_REDACCION` y `RAG_SEGURO`. |
| `docker-compose.sin-gpu.yml`, `backend/src/lib/llm/index.js` | Despliegue sin tarjeta gráfica: `LLM_PROVIDER=ninguno` y Ollama solo con el modelo de embeddings. |

## Por qué así

- **Se ofrecen los temas siguientes** porque, con el modelo real, la lección correcta salió primera en 33 de 40 preguntas y entre las 4 primeras en 39.
- **Por debajo de 0,65 de similitud se avisa de que es solo lo más parecido.** En la medición, ninguna de las 6 preguntas sin lección llegó a ese valor. El costo es que también lo llevan 27 de las 40 que sí la tienen; por eso el texto es neutro: «Esto es lo más parecido que encontré».
- **Un mensaje que no parece una duda** solo recibe una lección si supera ese valor.
- **`literal` es el modo por defecto.** Las lecciones siguen desactivadas hasta poner `RAG_HABILITADO=true`.

## Pruebas

- 7 pruebas nuevas. Suite del backend: 415 de 415 en un MySQL temporal.
- Conversación con las 16 lecciones indexadas en un MySQL temporal: temas, rechazo y pregunta mixta. Con embeddings simulados, así que no mide aciertos.
- Modelo de embeddings solo con procesador, limitado a 2 núcleos y 2 GB, en el equipo de desarrollo (un servidor alquilado puede ser más lento):

| Medida | Resultado |
|---|---|
| Lección correcta entre las 4 primeras | 39 de 40, igual que con GPU |
| Buscar una pregunta, con el modelo cargado | 0,5 s (máximo 0,6 s) |
| Primera pregunta, cargando el modelo | 3 s |
| Indexar las 16 lecciones y las 46 preguntas | 69 s |
| Memoria de Ollama | 1,75 GB |

- `docker-compose.sin-gpu.yml`: validado con `docker compose config`. **No se ha levantado completo.**

## Pendiente

- Levantar la app completa con `docker-compose.sin-gpu.yml`, cargar las lecciones desde la pantalla de administración y activar `RAG_HABILITADO`.
