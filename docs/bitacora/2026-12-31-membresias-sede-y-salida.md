# Invitaciones retiradas, sedes ajenas y salida incompleta

Rama: `fix/membresias-sede-y-salida`. Parte de `fix/reinvitar-miembro`.

## Problema

Tres fallos vistos al revisar la reinvitación de miembros y reproducidos en MySQL:

1. Una invitación retirada por el dueño todavía se podía aceptar. No daba acceso, pero al dueño le llegaba el aviso de que la aceptaron.
2. Se podía invitar o mover a un miembro a la sede de otro negocio. No daba acceso a ese negocio, pero Equipo mostraba el nombre de la sede ajena.
3. Al abandonar un negocio, quien estaba en varias sedes salía de una sola, aunque la app avisa que perderá el acceso.

## Causa

1. Al responder solo se miraba `estado`, no `activo`.
2. La sede se guardaba tal como llegaba en la petición.
3. `leaveMembresia` cerraba la primera membresía que encontraba.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/services/invitaciones.service.js` | Aceptar o rechazar una invitación retirada responde 400. |
| `backend/src/services/pymes.service.js` | Invitar y editar comprueban que la sede sea del negocio. Abandonar cierra todas las membresías aceptadas. |
| `backend/src/services/pymes.reinvitar.test.js` | Cuatro pruebas nuevas. |

## Por qué así

- **La sede inexistente y la ajena dan el mismo error**, para no revelar qué sedes existen en otros negocios.
- **Abandonar no toca las invitaciones sin responder**: no dan acceso y la persona puede rechazarlas.
- **Quitar a un miembro desde Equipo sigue siendo por sede**: ahí cada fila es una sede y el dueño elige cuál.

## Pruebas

En un MySQL 8 desechable.

- Antes del cambio: fallan 3 de las 4 pruebas nuevas; la cuarta comprueba que mover a una sede propia ya funcionaba. Después: pasan las 13 del archivo.
- Suite del backend: 273 de 273. El frontend no cambia en esta rama.

## Pendiente

- Las membresías que ya apunten a la sede de otro negocio no se corrigen solas.
