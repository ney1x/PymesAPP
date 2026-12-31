# Predicciones vacías con los datos de demo

Rama: `fix/seed-historial-motor`

## Problema

En una instalación limpia, generar la predicción de "Arroz 1kg" devolvía demanda 0 y método `sin_datos`, aunque el seed crea unas 800 ventas.

## Causa

La app guarda las ventas en `venta` y el motor de predicción lee `ventas`. La API copia cada venta de una tabla a la otra (`iaSync.syncVenta`), pero el seed escribe directo en `venta`, sin pasar por la API.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/lib/motorHistorial.js` | Nueva función `completarHistorial`: llena las series vacías del motor con las ventas de la app. |
| `backend/prisma/seed.js` | La llama después de crear las ventas. |
| `backend/src/services/motorHistorial.test.js` | Tres pruebas nuevas. |

## Por qué así

- **Reutiliza `rehacer`**, que ya reconstruía el historial desde `venta`. Llamar a `syncVenta` por cada venta no arreglaba las instalaciones que ya tenían datos.
- **Solo llena series vacías.** El seed corre en cada arranque del backend: no debe pisar ni duplicar historial.
- **Primero pasa las claves viejas** (`reasignarHistorial`). Si se movieran después, sus ventas se contarían dos veces.
- **Si falla, el seed sigue.** La app funciona sin predicciones.
- **No llena `precios`**: los métodos activos del motor no los usan.

## Pruebas

- Antes del cambio: las 3 pruebas nuevas fallan y las 6 que ya existían pasan. Después: pasan las 9.
- Suite del backend: 252 de 254 en el contenedor. Las 2 restantes (`permisos.pantallas.test.js`) leen `frontend/`, que no estaba montado; con la carpeta montada, ese archivo pasa completo (4 de 4).
- Seed dos veces en una base limpia: la segunda no agrega nada.
- Base de demo que ya existía, tras reconstruir el backend: siguen las mismas 820 ventas y las unidades por producto coinciden entre `venta` y `ventas`.

| Producto | Demanda a 7 días | Método |
|---|---|---|
| Arroz 1kg | 43 | `auto_promedio_movil_56` |
| Aceite Vegetal 1L | 40 | `auto_promedio_movil_56` |
| Gaseosa 1.5L | 31 | `auto_intermitente_tsb` |
| Panela x5 | 48 | `heuristica` |

Las cantidades cambian en cada instalación porque el seed genera ventas al azar.

## Pendiente

- Los dos productos a granel siguen en `sin_datos`: el seed no les crea ventas.
- `npm test` no encuentra las pruebas con Node 20, la versión de la imagen Docker, porque usa patrones que ese Node no admite. El CI usa Node 22.
