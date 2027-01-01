# Crear productos desde el chat, sin modelo de lenguaje

## Problema

El asistente solo consultaba datos. Para crear un producto había que salir del chat y llenar el formulario.

## Causa

No es un fallo: es una función nueva. Se hizo sin modelo de lenguaje para que no tenga costo por uso ni dependa de una GPU o de una API.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/chat/crearProducto.js` | Conversación paso a paso: negocio, sede, nombre, forma de venta, precio, costo, stock y código. Resumen con Crear, Editar y Cancelar. |
| `backend/src/services/chat.service.js` | Atiende esa conversación antes del flujo normal. `procesarMensaje` puede devolver también los botones. |
| `backend/src/chat/chat.routes.js` | Acepta `pymeId` y devuelve `opciones` y `productoCreado`. Los demás mensajes responden igual que antes. |
| `frontend/src/components/ChatWidget.jsx`, `useChat.js`, `api/index.js`, `styles.css` | Botones de respuesta, sugerencia «Quiero crear un producto» según el rol, y foco y desplazamiento entre preguntas. |
| `frontend/src/components/Layout.jsx` | Dice al chat si el rol puede crear productos. |
| `frontend/src/pages/Inventario.jsx`, `Ventas.jsx` | Recargan la lista cuando el chat crea un producto. |

## Por qué así

- **Nada se guarda hasta confirmar el resumen.** Confirmar dos veces no crea dos productos.
- **Usa `productosService.create`**, con los mismos permisos por negocio y sede que el formulario.
- **Los precios se leen con reglas fijas** («4.500», «$4500», «4 mil»). Lo dudoso se vuelve a preguntar.
- **El stock a granel se guarda en gramos o mililitros**, como en el resto de la app.
- **Una pregunta a mitad del proceso se responde** y después se retoma el producto.
- **El borrador vive en memoria 30 minutos.** Si el servidor se reinicia, hay que empezar de nuevo.

De paso se definió la clase `sr-only`, que no existía: la etiqueta del campo del chat se veía y le quitaba espacio en el teléfono.

## Pruebas

- 21 pruebas nuevas, las del flujo vistas fallar antes del código.
- Suite del backend: 408 de 408 en un MySQL temporal. Antes hubo que ejecutar `npx prisma generate`: el cliente de este equipo no tenía las tablas de lecciones.
- Modo demo, que ejecuta el backend real en el navegador: producto creado en ancho de móvil, y el Inventario abierto lo mostró sin recargar. Vendedor y Analista reciben el aviso de permiso.
- Compila el modo demo.

## Pendiente

- Caja, categoría y días de entrega se completan después en Inventario.
- Entender una frase con todos los datos («arroz a 4500 que me cuesta 3200»): hoy se piden uno por uno.
