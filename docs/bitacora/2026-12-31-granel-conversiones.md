# Cálculos de granel que mezclaban gramos con libras

Rama: `fix/granel-conversiones`

## Problema

Se vio leyendo el código y se reprodujo con los datos del seed:

| Dónde | Qué salía | Qué debía salir |
|---|---|---|
| Contabilidad, capital inmovilizado | $260.050.800 | $1.372.800 |
| Alertas, cantidad por pedir | "2000 uds" | "4 lb" |
| Formulario de producto, stock de seguridad de 5 lb | guardaba 5 (gramos) | 2500 |

## Causa

El stock de un producto a granel se guarda en gramos o mililitros, y el precio y el costo van por libra, kilo o litro. Cada sitio debe convertir y estos no lo hacían. La búsqueda encontró más casos iguales:

- **Contabilidad**: "unidades sin vender" y "uds" por producto sumaban gramos.
- **Dashboard**: "Unidades vendidas" por producto y la comparativa entre sedes.
- **Rendimiento**: el error global del pronóstico lo decidía el producto medido en gramos, y la merma sumaba gramos con piezas.
- **Sugerencias de compra**: se ordenaban por gramos, así que el granel iba primero.
- **Exportar productos**: el stock salía en gramos y sin decir que era granel. Al reimportar, 60 lb pasaban a ser 30.000 piezas.

El chat ya convertía al responder.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/lib/unidades.util.js` | `factorDeProducto`: unidades base por unidad de venta; 1 si se vende por pieza. |
| `contabilidad.service.js`, `ventasAgregadas*.js` | Capital con el costo convertido; piezas y granel se cuentan aparte. |
| `ventas.service.js` | La comparativa entre sedes cuenta solo piezas, como el dashboard. |
| `rendimiento.service.js`, `rendimiento.util.js` | Indicadores en la unidad de venta; cada fila del reporte dice su unidad. |
| `reorden.service.js` | Orden en la unidad de venta. Las cantidades siguen en unidad base. |
| `productos.service.js` | Al importar granel, stock y ventas llegan en la unidad de venta. |
| `frontend/src/constants/unidades.js` | Conversiones que usan las pantallas. |
| `Inventario.jsx`, `Alertas.jsx`, `Contabilidad.jsx`, `Dashboard.jsx`, `Rendimiento.jsx`, `ImportarProductosModal.jsx` | Usan esas conversiones. |
| `granel.calculos.test.js`, `granel.pantallas.test.js` | 15 pruebas nuevas. |

## Por qué así

- **Los tres campos de stock del formulario se convierten en una sola función**, para que no se vuelva a olvidar uno.
- **Los datos crudos del reporte de Rendimiento siguen en gramos**, ahora con su columna `unidad`: sirven para rehacer los cálculos.
- **Un granel sin `unidadVenta` válida es un error al importar.** Antes se creaba como producto por unidad, sin avisar.
- **La importación cambia de unidad sin romper archivos.** El formulario nunca enviaba las columnas `granel` y `unidadVenta`, así que no había archivos que dependieran de lo anterior.

## Pruebas

- Antes del cambio fallan 9 de las 10 pruebas de cálculo; la otra fija que importar por unidad no cambia. Las de pantallas usan funciones nuevas, así que el fallo previo se comprobó en el navegador: Alertas y el envío del formulario.
- Suite del backend: 275 de 275, con Node 22 y un MySQL 8.0 desechable con el seed. Build del frontend y prueba de la demo: sin errores.
- En el navegador, después del cambio: Alertas en libras, "5" de seguridad se guarda como 2500, y abrir y guardar sin tocar nada no cambia el valor. Contabilidad, Dashboard y Rendimiento muestran litros en una venta de 2,5 L.
- Exportar a CSV y volver a importar conserva el stock de los dos productos a granel.
- El motor de predicción no estaba conectado en esa prueba: las cantidades sugeridas salieron solo del stock de seguridad.

## Pendiente

- **Stock de seguridad ya guardado en productos a granel.** No se tocó. No se puede saber si un 5 eran 5 libras o si alguien ya lo escribió en gramos. El formulario ahora lo muestra convertido (5 g se ven como 0,01 lb), y se corrige ahí. Para listarlos:

  ```sql
  SELECT id, nombre, unidadVenta, stockSeguridad FROM producto WHERE granel = 1 AND stockSeguridad > 0;
  ```

- Los Excel exportados antes de este cambio traen el granel en gramos y sin marcar: no conviene reimportarlos.
- El listado de inventario y las preguntas sugeridas del chat ordenan por el número guardado, sin convertir. Solo afecta al orden.
