# Modo demo (prototipo portable)

Un solo archivo HTML con PymesAPP completo, para mostrar el producto sin
Docker, sin servidor y sin internet: doble clic y abre en el navegador.

```bash
npm run build:demo   # desde frontend/ → dist-demo/PymesAPP-demo.html
```

## Qué corre por dentro

- **Frontend real** (`src/`), con `HashRouter` en vez de `BrowserRouter`
  para funcionar desde `file://`.
- **Backend real** (`../backend/src`: rutas Express y servicios), ejecutado
  dentro del navegador. `client.mjs` reemplaza a axios y le pasa cada request
  a `server.js`.
- **Base de datos en memoria** (`shims/prisma.js`): imita la API de Prisma
  que usan los servicios y se guarda en `localStorage` del navegador.
- **Datos de ejemplo** (`seed.js`): tienda de barrio en Barranquilla, 29
  productos (unidad, caja y granel), ~100 días de ventas, gastos, equipo con
  roles y mensajes. Semilla fija: "Reiniciar datos" siempre deja lo mismo.

## Qué es distinto a la app real

| En la app real | En el demo |
|---|---|
| MySQL | `localStorage` del navegador (cada navegador tiene su copia) |
| Servicio de ML (LightGBM) | `shims/mlClient.js`: modelo estacional simple sobre el historial |
| Ollama (LLM) para preguntas ambiguas | Sin LLM: responde el motor determinista del asistente |
| Correos de verificación / recuperación | El código se muestra en pantalla |
| Validaciones de `express-validator` | Se omiten; las reglas de negocio de los servicios sí corren |

Usuarios: `dueno@`, `vendedor@`, `inventario@`, `analista@pymesapp.demo`,
clave `demo123` (o los botones de la barra "Modo demo").

`node demo/test-node.cjs` prueba el backend demo en Node, sin navegador.
