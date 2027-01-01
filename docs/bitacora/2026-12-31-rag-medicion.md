# Lecciones del asistente: medición con modelos reales

## Problema

La búsqueda de lecciones solo se había probado con embeddings simulados. Faltaba comprobar la meta del 85 % y fijar `RAG_UMBRAL`.

## Causa

El equipo de desarrollo no tenía GPU ni Ollama. Esta medición se hizo en el equipo con RTX 5060.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `odd/tasks/rag-asistente.md` | T2 terminada y resultados en el registro. |

No cambia el código. Las 16 lecciones y 46 preguntas se volvieron a redactar a partir de las pantallas y siguen en `lecciones/`, fuera de git.

## Por qué así

- **Se mantiene `qwen3-embedding:0.6b`.** Encuentra más lecciones que `bge-m3`.
- **`RAG_UMBRAL` sigue en 0,5.** El valor sugerido fue 0,499.

## Pruebas

`npm run rag:evaluar`, con 40 preguntas con lección y 6 sin ella:

| Modelo | Lección correcta entre las 4 primeras | Umbral sugerido | Responde con ese umbral | Rechaza las que no tienen lección |
|---|---|---|---|---|
| `qwen3-embedding:0.6b` | 39 de 40 (98 %) | 0,499 | 38 de 40 | 4 de 6 |
| `bge-m3` | 36 de 40 (90 %) | 0,596 | 24 de 40 | 6 de 6 |

- Con el modelo ya cargado, convertir una pregunta tarda entre 14 y 54 ms.
- Con `qwen3-embedding` pasan el umbral dos preguntas sin lección: las ventas fiadas (0,614) y los préstamos (0,554). Ahí depende de que el modelo de chat reconozca que la lección no responde.
- Las lecciones y las preguntas las redactó el mismo autor, así que el resultado puede ser optimista.
- **Incompleta:** la prueba de respuestas con `qwen3:8b` en este equipo (16 GB de RAM, 8 GB de VRAM) se cortó en la pregunta 14 de 46. Antes, el modelo no cargó en 120 s en un intento y dio error 500 a los 70 s en otro; después el controlador de NVIDIA registró errores (evento 153).
  - Las 6 preguntas sin lección se rechazaron bien: 4 por el umbral y 2, ventas fiadas y préstamos, por el modelo.
  - De 7 respuestas redactadas, 2 son incorrectas: cómo cobrar (mezcla la venta a granel) y cigarrillos sueltos y por paquete (dice crear dos productos, lo contrario de la lección).
  - La octava agotó los 120 s y entregó la lección literal, como está previsto.

## Pendiente

- Probar las respuestas completas con un modelo de chat servido por API, no en este equipo, antes de encender `RAG_HABILITADO`.
- Medir la primera pregunta tras cargar el modelo. La primera carga de `bge-m3` tardó 35 s y el chat corta la búsqueda a los 30 s.
- «¿Qué pasa con mis ventas si borro un producto?» no se reconoce como duda y no llega a las lecciones.
- Ampliar la evaluación con preguntas reales de tenderos.
