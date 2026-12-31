# Base de datos y servicios internos fuera de la red

Rama: `fix/base-datos-aislada`

## Problema

Una instalación con Docker Compose dejaba la base de datos al alcance de cualquier equipo de la red:

- MySQL (3307), el motor de predicción (8000) y Ollama (11434) se publicaban en todas las interfaces.
- Las claves de MySQL y `JWT_SECRET` eran fijas y estaban en el repositorio.
- El backend y el motor entraban en MySQL como `root`.

## Causa

`docker-compose.yml` estaba pensado para desarrollo en un solo equipo: puertos sin dirección de enlace y claves escritas en el archivo.

## Qué se tocó

| Archivo | Cambio |
|---|---|
| `docker-compose.yml` | Los tres servicios se publican en `127.0.0.1` (`MYSQL_BIND`, `ML_BIND`, `OLLAMA_BIND`). Claves obligatorias desde variables. Backend y motor entran como `pymes`. Healthcheck sin clave. `OLLAMA_URL` configurable. |
| `README.md` | Variables del `.env`, primer arranque, migración de una instalación existente, Ollama de otro equipo y desarrollo local. |

## Por qué así

- **Sin valores por defecto en las claves.** Con un default, la instalación seguiría usando una clave publicada sin avisar.
- **`pymes` ya lo crea la imagen de MySQL** con permisos solo sobre `ai_inventory`, y le bastan para `prisma db push` y el seed. No hizo falta un script de inicialización.
- **Healthcheck con `mysqladmin ping` sin clave:** solo comprueba que el servidor responde. Va por TCP porque durante la primera inicialización MySQL solo atiende el socket local.
- **La migración es manual.** Las variables `MYSQL_*` solo actúan al crear el volumen; automatizarla exigiría guardar las claves viejas en el proyecto.
- **`OLLAMA_URL`** estaba fija, así que no había forma de usar el Ollama de otro equipo sin editar el archivo.
- **4000 y 8080 siguen abiertos.** La aplicación web llega a la API por nginx y no necesita el 4000 desde fuera; cerrarlo queda para otro cambio.

## Pruebas

En un proyecto de Compose aparte, con claves de prueba y las imágenes ya compiladas.

- `docker compose config` sin variables: falla y nombra la que falta. Con ellas: MySQL, motor y Ollama quedan en `127.0.0.1`.
- Instalación nueva: esquema y seed aplicados como `pymes`, `/health` responde, inicio de sesión correcto y el motor lee `ventas`. `pymes` no puede leer `mysql.user`, usar la base `mysql` ni crear bases.
- Migración desde un volumen con las claves viejas, con los comandos del README en Windows PowerShell 5.1: se conservan ventas, productos, usuarios y un nombre marcado antes de migrar; las claves viejas de `root` y `pymes` dan `Access denied`; el backend conecta. También la restauración de la copia.
- Para no crear archivos de entorno durante la prueba, las claves fueron a un archivo temporal con otro nombre, pasado con `--env-file`.
- La migración se repitió una segunda vez, con los comandos extraídos del propio README.
- **No probado:** Ollama (exige GPU), el frontend, ni la conexión desde otro equipo de la red.

## Pendiente

- El seed crea un usuario `ADMIN` con una contraseña conocida, también con `NODE_ENV=production`.
- El backend (4000) y la web (8080) siguen publicados en toda la red y sin HTTPS.
- Dentro del contenedor del backend, las pruebas que crean bases temporales ya no pueden hacerlo como `pymes`: necesitan una `DATABASE_URL` con `root`.
