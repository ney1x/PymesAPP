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

## Pendiente

Sin modelo de lenguaje, el asistente todavía:

- **Responde otra cosa:** «lo más vendido esta semana» da el total histórico, «la bebida más vendida» da huevos, y «quién vendió más» da un producto.
- **Entiende mal el producto:** «¿cuánto se vendió esta semana?», «¿cuántas cajas de cerveza tengo?», «hay coca cola?».
- **No entiende:** precios y costos, «¿cuánto gané?» sin periodo o «hoy», «¿el arroz está bajo?», ventas de un mes o un día concretos.
- Cualquier rol puede consultar predicciones por el chat, aunque la pantalla de Predicción esté bloqueada para Vendedor e Inventario. Se dejó así el 2026-12-27.
