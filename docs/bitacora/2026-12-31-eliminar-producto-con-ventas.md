# Eliminar un producto borraba sus ventas

Rama: `fix/eliminar-producto-con-ventas`

## Problema

Al eliminar un producto bajaban los ingresos y el margen de meses ya cerrados, y el total de sus facturas dejaba de coincidir con sus líneas. En la prueba, los ingresos pasan de $30 a $10. También podía hacerlo el rol INVENTARIO, que no ve reportes financieros.

## Causa

`remove` borraba las filas de `venta` del producto para poder borrar el producto. `factura.total` se guarda aparte y no cambiaba.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/services/productos.service.js` | Con ventas, eliminar deja el producto en `INACTIVO` y libera su código. Sin ventas, lo borra como antes. |
| `backend/src/lib/productoActivo.util.js` | Condición común para las listas de trabajo. |
| `inventario`, `reorden`, `predicciones`, `dashboard`, `contabilidad`, `pymes` (servicios) | Los inactivos no salen en listas, alertas, reorden, predicciones, capital inmovilizado ni conteos. |
| `backend/src/services/facturas.service.js` | Un producto inactivo no se puede vender. |
| `backend/src/services/rendimiento.service.js` | Cuenta las ventas y la merma de los inactivos, pero no su stock ni sus predicciones. |
| `frontend/src/pages/Inventario.jsx`, `Productos.jsx` | La confirmación aclara que las ventas se conservan. |
| `backend/src/services/productos.eliminar.test.js` | Siete pruebas nuevas con MySQL. |
| `frontend/demo/test-node.cjs` | Comprueba lo mismo en el modo demo. |

## Por qué así

- **Los reportes de ventas no filtran por `estado`**: lo vendido se vendió, aunque el producto ya no exista.
- **El código queda libre.** Es único por negocio, y antes se podía crear otro producto con el mismo código después de eliminar. Para conservar eso, el inactivo pasa a llamarse `CÓDIGO (eliminado ID)`.
- **`estado` ya no se acepta al crear ni al editar.** La pantalla de ventas lo envía al asignar un código: abierta desde antes, habría reactivado un producto eliminado. Ninguna pantalla lo usaba para otra cosa.
- **Para trabajar, un inactivo responde 404**, igual que cuando se borraba.
- **Si entra una venta justo antes de borrar**, la llave foránea cancela el borrado y el producto se desactiva.
- **El rol INVENTARIO sigue pudiendo eliminar**: ya no afecta las cifras.

## Pruebas

- Con el código anterior fallan 5 de las 7 pruebas nuevas. Las otras 2 protegen lo que ya funcionaba: reutilizar el código y borrar un producto sin ventas.
- Suite del backend en un MySQL desechable: 267 de 267.
- `node demo/test-node.cjs` y `npm run build` del frontend: sin errores.
- No se revisó la confirmación en el navegador.

## Pendiente

- Las ventas borradas antes de este cambio no se recuperan.
- No hay pantalla para ver ni recuperar productos eliminados.
- El asistente responde que no encuentra el producto si se le pregunta por las ventas de uno eliminado, como antes. Sí aparece en los rankings.
- Borrar un producto sin ventas todavía borra sus ajustes, incluida la merma.
