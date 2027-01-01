# RAG del asistente

Objetivo: que el asistente responda dudas de uso y consejos a partir de lecciones, sin tocar las cifras que salen de las herramientas.
Ramas: una por tarea, desde `main`. Estrategia de entrega: `ask-on-risk`. Pruebas: `node --test` en `backend/`.

## Specs

- **S1. Alcance.** Las lecciones responden solo dudas de uso y consejos: tal cual por defecto, o redactadas por el modelo si se configura. Stock, ventas y dinero siguen saliendo de las plantillas.
- **S2. Datos.** Lecciones, fragmentos y vectores en MySQL. Un fragmento puede pertenecer a varias lecciones ("puede ser que lecciones compartan texto"). Cada vector guarda su modelo, dimensión y hash, y queda vinculado a su lección.
- **S3. Un solo modelo.** El modelo que convierte las lecciones "debe ser el mismo" que convierte las preguntas. Por defecto `qwen3-embedding:0.6b`; cambiarlo reindexa todo.
- **S4. Indexado automático.** Publicar o editar una lección la indexa sola. Solo se calculan los fragmentos nuevos. Los fallos se reintentan.
- **S5. Fragmentación.** Por secciones, con solapamiento al dividir una sección larga.
- **S6. Búsqueda.** Similitud coseno en Node, 4 fragmentos y umbral mínimo, aislada en un módulo reemplazable. Permite combinar dos secciones en una respuesta.
- **S7. Evaluación.** Unas 15 lecciones en borrador (fuera de git) y unas 40 preguntas. Meta: la lección correcta entre las 4 primeras en al menos el 85 %. Se compara con `bge-m3`.
- **S8. Enrutamiento.** Las dudas ("cómo", "qué es", "qué significa", "qué hago") van al RAG antes del clasificador. "¿Cómo van mis ventas?" sigue yendo a los datos.
- **S9. Preguntas mixtas.** Dos bloques: el dato de la plantilla y la explicación de la lección.
- **S10. Seguimiento.** El RAG recibe solo el último intercambio.
- **S11. Sin lección relevante.** El bot admite que no lo sabe y sugiere lo que sí puede consultar. Si el RAG falla, el chat funciona como antes.
- **S12. Administración.** Las lecciones son globales y no las ven los usuarios. Pantalla solo para el ADMIN global: borrador, publicar y probar una pregunta con fragmentos y puntajes.
- **S13. Preguntas sin respuesta.** Se guardan 90 días sin usuario ni negocio, ocultando correos y teléfonos. Nada se publica automáticamente.
- **S14. Entorno.** Este equipo desarrolla con embeddings simulados; las pruebas con modelos reales se hacen en un equipo con RTX 5060.

## Tasks

- [x] **T1** (S2, S3, S4, S5, S14) Tablas, fragmentación, `embed()` e indexado. Ruta: directa. Rama `feat/rag-indexado`.
- [x] **T2** (S6, S7) Búsqueda y evaluación. Ruta: directa. Rama `feat/rag-busqueda`. Medido con el modelo real: 39 de 40.
- [x] **T3** (S1, S8, S9, S10, S11) Integración con el chat, desactivada por defecto. Ruta: directa. Rama `feat/rag-chat`.
- [x] **T4** (S12, S13) Pantalla de ADMIN y preguntas sin respuesta. Ruta: directa. Rama `feat/rag-admin`.

## Log

- **L1** (2026-12-31), petición original: «Quiero empezar a diseñar el sistema de Rag con embeddings quiero que me propongas el plan para implementarlo. necesitaremos un metodo para generar el embedding, la bd para guardar los embeddings y vincularlos al documento origen, necesitamos metricas de distancia. mira si necesitamos instalar pgvector para guardar los embeddings, que modelo podemos utilizar […]. Este debe ser el mismo que utilizamos para alimentarlo de leccion a vector, y el mismo que el que se usa para comparar un prompt con algo que ya este en la bd. Ademas de añadir un sistema de indexado para automatizar las lecciones […]. este sistema de lecciones es lo que vamos a entrenar como queremos que responda el asistente, no es algo que tengan que ver todo los usuarios. Ademas de implementar el chunking puede ser que lecciones compartan texto. cuando un propmt necesite de algo de dos secciones serviria para esto»
- **L2** (2026-12-31): S1 a S14 acordadas en tres rondas de preguntas. Se descartó pgvector porque es de PostgreSQL y migrar no cambia el resultado de la búsqueda exacta.
- **L3** (2026-12-31): T1 terminada. 26 pruebas nuevas y suite completa 286 de 286 con MySQL real; falta probar el modelo real en el equipo con GPU. Riesgo: punto 4 (concurrencia del indexador).
- **L4** (2026-12-31): la verificación independiente de T1 encontró dos fallos bloqueantes (republicación por edición simultánea y falta de solapamiento) y varios menores. Corregidos con 6 pruebas; suite 292 de 292. T2 debe filtrar los fragmentos por `modelo`.
- **L5** (2026-12-31): búsqueda y evaluación terminadas. 16 lecciones y 46 preguntas (6 sin respuesta) en `lecciones/`, fuera de git, a la espera de la revisión del usuario y de la medición con GPU.
- **L6** (2026-12-31): PR 21 y 22 fusionados por el usuario. T3 terminada con modelos simulados. S8 se amplió con «dónde», «se puede», «qué diferencia» y «a cuánto debería vender», porque esas preguntas de la evaluación acababan en stock o ventas.
- **L7** (2026-12-31): PR 23 fusionado por el usuario. T4 terminada y comprobada en el navegador con embeddings simulados. T2 sigue abierta: falta medir con el modelo real antes de encender `RAG_HABILITADO`.
- **L8** (2026-12-31): T2 medida en el equipo con RTX 5060, con lecciones y preguntas redactadas de nuevo: `qwen3-embedding:0.6b` 39 de 40 y `bge-m3` 36 de 40. Se mantienen el modelo y `RAG_UMBRAL` 0,5. Antes de encender `RAG_HABILITADO` falta probar las respuestas con `qwen3:8b`. Detalle en `docs/bitacora/2026-12-31-rag-medicion.md`.
- **L9** (2026-12-31): el usuario no quiere que el asistente dependa de una API de pago ni de una GPU. S1 cambia: por defecto el chat muestra la lección tal cual, con temas relacionados (`RAG_REDACCION=literal`); la redacción con modelo queda opcional. Falta medir los embeddings solo con procesador. Detalle en `docs/bitacora/2026-12-31-rag-sin-modelo.md`.
- **L10** (2026-12-31): embeddings solo con procesador (2 núcleos, 2 GB): 39 de 40, 0,5 s por pregunta y 1,75 GB de memoria. Se añade `docker-compose.sin-gpu.yml`; falta levantarlo completo.
