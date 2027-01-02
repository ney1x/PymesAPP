# El asistente no entendía preguntas básicas ni explicaba qué puede hacer cada rol

Rama: `fix/chat-preguntas-y-rol`

## Problema

Se probaron 206 preguntas contra el backend del modo demo, sin modelo de lenguaje (como en la instalación sin GPU), y 19 de ellas con cada uno de los cuatro roles. Entre lo que fallaba:

- «¿Qué productos están bajos?», que el propio chat sugiere, no se entendía. Tampoco «stock bajo», «qué se me está acabando» o «productos sin stock».
- «Hola, ¿cuánta leche hay?» solo devolvía el saludo.
- «¿Qué puedo hacer?» o «¿cuál es mi rol?» no se entendían, y «ayuda» respondía lo mismo a todos: a un vendedor le ofrecía crear productos.
- El chat sugería a cada rol preguntas que después le negaba.

## Causa

- La regla reconocía «bajo», pero no «bajos», y enviaba la pregunta a `sugerir_reorden`, que calcula compras para 30 días y también propone productos con stock de sobra. `alertas_stock`, la herramienta correcta, solo la podía elegir el modelo.
- El saludo se clasificaba antes que el resto de la frase.
- La ayuda era un texto fijo.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/chat/ayudaRol.js` | Reconoce las preguntas de ayuda y arma la respuesta con la matriz `CAPACIDADES`: qué puede pedir, qué puede hacer y qué no incluye su rol. |
| `backend/src/services/permisos.js` | `rolesPorPyme`: los roles de la persona en cada negocio. |
| `backend/src/services/chat.service.js` | Intención de stock bajo conectada a `alertas_stock`; el saludo no oculta la pregunta; el aviso de falta de permiso invita a escribir «¿qué puedo hacer?». |
| `frontend/src/components/ChatWidget.jsx`, `Layout.jsx` | Sugerencias según el rol, con «¿Qué puedo hacer?» de primera. |
| Pruebas del chat y de permisos | Casos nuevos y el texto nuevo del aviso. |

## Por qué así

- **La ayuda lee la misma matriz que los permisos.** Si cambia un rol, cambia la respuesta.
- **«Stock bajo» exige que la frase hable solo de eso.** Así «precios bajos» o «bajos en azúcar» no reciben una lista de stock.
- **«Agotado» es cero.** Si no hay ninguno, lo dice antes de mostrar los que están por debajo del mínimo.
- **Pedir qué comprar o reponer sigue igual.**

## Pruebas

- Pasan las 159 que no usan base de datos. Una comprueba que el chat entiende cada ejemplo que ofrece la ayuda.
- 505 frases de las pruebas existentes, clasificadas antes y después: cambian tres. Dos son las esperadas; la otra es un texto que escribe el asistente, no una pregunta.
- En el navegador, con el rol Vendedor: sugerencias, aviso de permiso y respuesta de ayuda.
- Las pruebas que usan MySQL no se ejecutaron en local porque Docker estaba apagado: las corre el CI.

## Segunda parte: predicciones por rol y preguntas del día a día

### Problema

- Vendedor e Inventario podían consultar predicciones por el chat, con la pantalla bloqueada. Era una decisión del 2026-12-27 que se cambió.
- «¿Cuánto gané el mes pasado?» respondía con el mes actual, y «lo más vendido esta semana» con todo el historial.
- No entendía precios, costos, «¿cuánto gané hoy?», «¿cuándo se me acaba el arroz?», meses o días con nombre, ni «coca cola».
- La prueba de stock bajo de la primera parte usaba `inventarioService` sin importarlo y fallaba contra la base.

### Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/chat/consultas.js` | Nuevo. Sinónimos, qué se pregunta y de qué producto. No usa la base ni el modelo. |
| `backend/src/services/chat.service.js` | `predecir_demanda` exige `verPredicciones`. Responde las consultas nuevas, busca en la frase un producto del catálogo, y mantiene periodo, categoría y producto entre preguntas. |
| `backend/src/services/ventas.service.js` | Los rankings aceptan un periodo exacto. |
| `backend/src/lib/periodoTexto.util.js` | Días de la semana, fin de semana, antier, meses y años. |
| `backend/src/chat/ayudaRol.js`, `frontend/src/components/ChatWidget.jsx` | Predicciones como bloqueo del rol y precios entre los ejemplos. |

### Por qué así

- **El producto se busca en el catálogo, no por su lugar en la frase.** Las reglas por posición acertaban las frases con que se escribieron y fallaban con otras.
- **El parecido de escritura solo cuenta si no hay coincidencia exacta**: «hasta cuándo me dura la leche» encontraba «Pasta Doria».
- **Lo que la app no hace, se dice** (fiado, anular ventas, medios de pago, quién vendió). Con las lecciones encendidas responden ellas primero, y ese texto queda de respaldo.
- **Las preguntas ambiguas sobre ganancias** las sigue intentando primero el modelo, si hay uno.
- **Las lecciones no entrenan al asistente.** Explican cómo usar la app; las cifras siempre salen de la base. Se añadieron cuatro (asistente, Dashboard, Rendimiento y lo que la app no hace) en `lecciones/`, fuera de git.

### Pruebas

- Suite completa del backend: 458 de 458, dos veces, en un MySQL 8.4 temporal.
- 60 preguntas que no se usaron para programar: de 8 respuestas correctas a 41. Después se corrigieron patrones que salieron en ellas, así que ese grupo ya no sirve para medir.
- Las 206 preguntas del principio: quedan 22 sin respuesta, casi todas ajenas al negocio. Esa cifra es optimista porque se programó con ellas a la vista.
- 31 preguntas nuevas con cada rol: sin ganancias, gastos ni predicciones para quien no los puede ver, ni costos para el Vendedor.

## Tercera parte: medir las lecciones

Las lecciones no están en git; aquí queda lo que se aprendió. Modelo `qwen3-embedding:0.6b`, en procesador.

- **El chat muestra solo la primera lección**, y `rag:evaluar` da por buena cualquiera de las cuatro primeras. Hay que mirar las dos cifras.
- **Añadir lecciones puede empeorar las que ya estaban.** Con las cuatro nuevas, la primera lección correcta bajó de 33 a 29 en las 40 preguntas anteriores: la del asistente se quedaba con «no me acuerdo de la clave».
- **Se arregló en los títulos**, con las palabras que usa la gente y sin palabras de otro tema. «Eliminar un producto que ya no vendes» respondía a «¿cómo borro una venta?».

| Medida | Antes de ajustar | Después |
|---|---:|---:|
| Entre las cuatro primeras (58 preguntas) | 54 | 57 |
| Primera correcta (las mismas 58) | 44 | 53 |
| Primera correcta (36 preguntas que no se usaron para ajustar) | 30 | 31 |

La última fila es la más fiable: la mejora en preguntas nuevas es pequeña. El chat completo, con lecciones y búsqueda reales, responde una duda en unos 0,2 s.

## Pendiente

- Faltas de ortografía fuertes («kiero saber cuanto bendi oi») sin modelo de lenguaje.
- Comparar días u horas, y «¿cuánto pido del primero?» sobre una lista.
- «¿Cómo hago para cobrarle a un cliente?» y otras cuatro preguntas de la evaluación no muestran primero la lección correcta. Una queda por encima de `RAG_SEGURO` y sale sin aviso.
- Cada mensaje consulta la lista de productos una o varias veces. No se midió con catálogos grandes.
