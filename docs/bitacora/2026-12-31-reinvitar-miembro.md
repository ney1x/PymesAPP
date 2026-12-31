# No se podía volver a invitar a quien salió del negocio

Rama: `fix/reinvitar-miembro`

## Problema

- Al invitar otra vez a la misma sede a alguien que fue quitado del equipo o abandonó el negocio, la API respondía 409 "ya es miembro". Tampoco aparecía en Equipo, así que no había forma de recuperarlo.
- En el Dashboard, el botón "Gestionar" de "Productos destacados" llevaba a `/productos`, que no existe: la app devolvía al mismo Dashboard.

## Causa

Quitar a un miembro o abandonar solo pone `activo: false`; la fila sigue ahí. Al invitar, el servicio la encontraba y solo reabría las `RECHAZADA`, sin mirar `activo`.

Había un segundo caso: si alguien rechazaba la invitación y luego se le quitaba de Equipo, la nueva invitación respondía bien pero seguía con `activo: false`, y la persona nunca la veía.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/services/pymes.service.js` | `inviteMiembro` reabre también las membresías inactivas: `activo: true`, `PENDIENTE` y los roles nuevos. |
| `backend/src/services/pymes.reinvitar.test.js` | Nueve pruebas nuevas. |
| `frontend/src/pages/Dashboard.jsx` | "Gestionar" lleva a `/inventario` y solo aparece a quien puede verlo. |

## Por qué así

- **Se reabre la misma fila**, como ya se hacía con las rechazadas: el índice único por persona, negocio y sede no admite otra.
- **`activo` y `estado` cambian en la misma escritura.** Todas las consultas de acceso exigen `activo` y `ACEPTADA`; activar la fila sin pasarla a `PENDIENTE` devolvería el acceso sin que la persona acepte.
- **Se miran todas las filas, no la primera.** Para "toda la PYME" la sede es NULL y MySQL admite varias filas iguales. Con una inactiva y otra vigente, reabrir la primera invitaría a quien ya es miembro.
- **El botón usa el mismo criterio que la ruta** (`RequiereCapacidad`): el rol en la PYME elegida o, en "Todas mis PYMES", en al menos una.

## Pruebas

En un MySQL 8 desechable. Las pruebas crean y borran su propia base.

- Antes del cambio: 7 de las 9 fallan; las 2 que conservan el 409 pasan. Después: pasan las 9.
- Comprueban que la persona no tiene acceso ni al salir ni con la invitación pendiente: lista y detalle de negocios, alcance por sede, capacidades y control de rutas. Al aceptar entra solo con el rol nuevo.
- Si se reabre sin cambiar `estado` a `PENDIENTE`, fallan 6: detectan el acceso indebido.
- Suite del backend: 269 de 269. Build del frontend: correcto.

## Pendiente

- `leaveMembresia` abandona una sola membresía. Quien está en varias sedes del mismo negocio sigue siendo miembro de las demás.
- Una invitación retirada todavía se puede aceptar si la persona la tenía abierta. No da acceso, pero al dueño le llega un aviso de aceptación.
- `inviteMiembro` no comprueba que la sede pertenezca al negocio (visto en el código, sin probar).
- "Gestionar" hoy no se oculta a nadie: los roles que ven el Dashboard también ven Inventario. La condición protege si la matriz de permisos cambia.
