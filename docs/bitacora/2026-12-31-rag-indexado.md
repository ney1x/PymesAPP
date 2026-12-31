# Lecciones del asistente: tablas e indexado

Rama: `feat/rag-indexado`. Primera de cuatro; el diseño completo está en [`odd/tasks/rag-asistente.md`](../../odd/tasks/rag-asistente.md).

## Problema

El asistente consulta datos del negocio, pero no sabe explicar cómo se usa la app ni dar consejos. Hace falta guardar ese conocimiento en lecciones y poder encontrarlas por significado.

## Causa

No es un fallo: el chat se diseñó para responder solo con el resultado de sus herramientas. Esta rama prepara la base y **no cambia ninguna respuesta del chat**.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/prisma/schema.prisma` | Tablas `leccion`, `fragmento` y `leccion_fragmento`. |
| `backend/src/lib/rag/fragmentar.js` | Divide cada lección por secciones; las largas se parten con solapamiento. |
| `backend/src/lib/rag/embeddings.js` | `embed()`, el único punto que convierte texto en vector. |
| `backend/src/lib/rag/indexador.js` | Indexa lo publicado, reintenta los fallos y borra fragmentos sin uso. |
| `backend/src/services/lecciones.service.js` | Crear, actualizar y eliminar lecciones. Aún sin rutas. |
| `backend/src/config/env.js`, `backend/src/index.js`, `docker-compose.yml` | Configuración, arranque del indexador y descarga del modelo. |

## Por qué así

- **MySQL y no pgvector.** pgvector es una extensión de PostgreSQL. Migrar toda la app no mejoraría las respuestas: la búsqueda exacta da el mismo orden en ambos.
- **Un fragmento se guarda una vez** aunque aparezca en varias lecciones, identificado por el hash de su texto. Por eso el título de la lección solo se incluye donde no hay encabezado.
- **Un solo modelo para lecciones y preguntas.** Cada vector guarda el suyo; al cambiar de modelo se reindexa todo.
- **Si falla el indexado de una edición, sigue activo el contenido anterior.** Pasar a borrador, en cambio, retira la lección al momento.
- **Una edición durante el cálculo gana siempre**: el indexador compara la versión antes de escribir.
- **Los reintentos esperan 30 s, 1 min, 2 min…** hasta una hora.
- **`EMBEDDING_PROVIDER=simulado`** permite desarrollar sin Ollama. Compara palabras, no significados: no sirve para medir calidad.

## Pruebas

- 26 pruebas nuevas, escritas antes del código. Las de indexado usan un MySQL real.
- Suite del backend: 286 de 286, en un MySQL desechable.
- Arranque real con embeddings simulados: una lección insertada en la base quedó indexada sola, con sus dos fragmentos.
- **No probado:** el modelo `qwen3-embedding:0.6b` real. Este equipo no tiene Ollama.

## Pendiente

- Búsqueda y evaluación, integración con el chat y pantalla de administración.
- Probar con el modelo real en el equipo con GPU.
