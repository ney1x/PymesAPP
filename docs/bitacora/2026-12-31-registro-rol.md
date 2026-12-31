# El registro permitía elegir el rol

Rama: `fix/registro-rol`

## Problema

`POST /api/auth/register` es público y aceptaba `rol: ADMIN` en el cuerpo. Un ADMIN global se salta los permisos de todas las PYMES. Se vio leyendo el código; la prueba nueva lo confirmó.

## Causa

La validación de la ruta admitía `COMERCIANTE` y `ADMIN`, y `register` guardaba el valor recibido.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `backend/src/services/auth.service.js` | `register` ya no lee `rol`: siempre guarda `COMERCIANTE`. |
| `backend/src/routes/auth.routes.js` | Se quita la validación de `rol`. |
| `backend/src/services/auth.rol.test.js` | Seis pruebas nuevas, a través de las rutas reales. |

## Por qué así

- **Se ignora el campo, no se rechaza.** Un cliente que lo envíe sigue pudiendo registrarse, sin efecto sobre el rol.
- **El reintento también fija el rol.** Volver a registrar un correo sin verificar reutiliza la cuenta; sin esto, una creada como ADMIN antes del arreglo lo seguiría siendo.
- **El perfil no necesitó cambios.** `updateMe` solo copia nombre, correo, teléfono y contraseña. Queda una prueba que lo fija.

## Pruebas

- Antes del cambio: fallan 3 de las 6 pruebas nuevas (rol ADMIN, rol desconocido y reintento). Las otras 3 fijan lo que ya funcionaba. Después: pasan las 6.
- Suite del backend: 260 de 260, con Node 22 y un MySQL 8.0 desechable con el seed.
- Backend levantado contra esa base: registrarse con `rol: ADMIN` responde 201 y guarda `COMERCIANTE`.
- El formulario de registro no envía `rol`, y el seed crea su administrador directo en la base, así que ninguno dependía del campo.

## Pendiente

- Revisar en cada instalación todos los usuarios ADMIN que ya existan, verificados o no: el arreglo no cambia las cuentas guardadas, salvo que se vuelva a registrar un correo sin verificar.
- El rol viaja en el token de sesión, que dura 7 días por defecto. Quitar el rol en la base no afecta a una sesión abierta hasta que caduque.
