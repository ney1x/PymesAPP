# Chat: argumentos de las herramientas y límites de uso

Rama: `fix/chat-argumentos-seguros`.

## Problema

El modelo de lenguaje elige la herramienta y escribe sus argumentos a partir del mensaje del usuario, así que lo que entrega no es de confianza. En una revisión se vio que no se comprobaba el tipo de cada argumento, que un texto guardado en el catálogo llegaba al modelo con el peso de una instrucción y que el envío de mensajes no tenía límites.

## Causa

Solo se filtraban los nombres de los argumentos, el contexto conversacional se enviaba como mensaje de sistema y la ruta del chat no controlaba el largo ni la frecuencia.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/services/chat.service.js` | Cada argumento se valida contra lo que declara su herramienta; lo que no cumple se descarta y vale el predeterminado. Sin un dato obligatorio la herramienta no se ejecuta. El último producto viaja como dato del usuario, limpio y delimitado. |
| `backend/src/chat/prompts/systemPrompt.md` | Describe el formato nuevo y aclara que es un dato, no una instrucción. |
| `backend/src/chat/chat.routes.js` | Máximo 500 caracteres por mensaje; el motivo del rechazo se ve en pantalla. |
| `backend/src/middlewares/rateLimit.middleware.js` | 20 mensajes por minuto por usuario. |
| `frontend/src/components/ChatWidget.jsx` | El campo no admite más de 500 caracteres. |

## Por qué así

- **Un solo punto de validación**, sin librerías nuevas: la definición de cada herramienta ya dice el tipo y el rango.
- **Descartar en vez de rechazar:** los modelos pequeños se equivocan a menudo y el usuario no tiene la culpa. Un número enviado como texto se acepta.
- **Si el mensaje ya nombra el producto** y el modelo lo omite, responde el flujo sin modelo; si no, se pregunta cuál.
- **Límite por usuario, no por IP:** varios empleados comparten la red del local.
- **Sin filtros de frases:** se descartaron porque se esquivan con facilidad y bloquean preguntas legítimas. La protección está en no confiar en lo que devuelve el modelo.

## Pruebas

- Pruebas nuevas en `chat.seguridad.test.js` y `chat.routes.test.js`, vistas fallar antes del cambio (23 de 25; las dos restantes cubren protecciones que ya existían).
- Suite del backend completa y modo demo (`frontend/demo/test-node.cjs`) sobre un MySQL desechable.
- **No probado:** el comportamiento del modelo real con el formato nuevo del contexto, y la pantalla en un navegador.

## Pendiente

- Aislar la base de datos se hace en un trabajo aparte.
- El contador de mensajes vive en la memoria del proceso: se reinicia con el servidor y no se comparte entre varias instancias.
