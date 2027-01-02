<div align="center">

# PymesAPP

**Inventario, ventas y predicción de demanda para tiendas de barrio y pequeños negocios.**

[![CI](https://github.com/ney1x/PymesAPP/actions/workflows/ci.yml/badge.svg)](https://github.com/ney1x/PymesAPP/actions/workflows/ci.yml)
![React](https://img.shields.io/badge/React-18-102A43?logo=react)
![Node.js](https://img.shields.io/badge/Node.js-Express-102A43?logo=nodedotjs)
![MySQL](https://img.shields.io/badge/MySQL-8-102A43?logo=mysql&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-LightGBM-102A43?logo=fastapi)
![Docker](https://img.shields.io/badge/Docker-Compose-102A43?logo=docker)

[Qué hace](#qué-hace) · [Probarlo](#probarlo-sin-instalar-servidores) · [Arquitectura](#arquitectura) · [Docker](#docker) · [Desarrollo local](#desarrollo-local) · [Autores](#autores)

<img src="docs/media/recorrido.gif" alt="Recorrido por PymesAPP: dashboard, una venta con productos por unidad, por caja y a granel, predicción de demanda y una pregunta al asistente" width="880">

<sub>Venta por unidad, por caja y a granel, predicción y asistente en 25 segundos. <a href="docs/media/recorrido.mp4">Ver el video en mejor calidad</a>.</sub>

</div>

PymesAPP le dice a un comerciante qué tiene, qué está vendiendo y qué debe pedir. Une la caja, el inventario y la contabilidad con un motor de Machine Learning que estima la demanda y un asistente que responde preguntas sobre el negocio.

> Las imágenes y el video son del [modo demo](#probarlo-sin-instalar-servidores), con una tienda ficticia. El demo usa un modelo de predicción simple y responde el chat con reglas fijas; la instalación con Docker usa LightGBM y Ollama.

---

## Qué hace

### Vender por unidad, por caja o a granel

Se escanea el código (pistola o cámara) y el sistema reconoce la presentación. Lo que se vende a granel se cobra por peso o por importe: «deme $2.000 de arroz». Calcula el vuelto y no deja confirmar si el pago no alcanza.

<img src="docs/media/ventas.png" alt="Pantalla de ventas con un producto por unidad, una caja de 24 y arroz a granel cobrado por importe" width="880">

### Saber qué pedir

El motor estima la demanda de cada producto y la compara con el stock. El tablero de alertas ordena la reposición por urgencia.

| Predicción de demanda | Alertas de reposición |
|---|---|
| <img src="docs/media/prediccion.png" alt="Predicción de demanda con recomendación y confianza por producto"> | <img src="docs/media/alertas.png" alt="Alertas de reposición ordenadas por urgencia con las unidades a pedir"> |

### Preguntarle al negocio

El asistente está disponible en toda la aplicación. Consulta stock, ventas, rentabilidad y predicciones con los datos reales de la base, y también crea productos.

<img src="docs/media/asistente.png" alt="Asistente respondiendo cuánto stock queda de un producto y cuánto se venderá la próxima semana" width="880">

### Ver cómo va el negocio

| Dashboard | Contabilidad |
|---|---|
| <img src="docs/media/dashboard.png" alt="Dashboard con ingresos, margen, alertas y ventas del último mes"> | <img src="docs/media/contabilidad.png" alt="Contabilidad con utilidad neta, costos y gastos del trimestre"> |
| **Inventario** | **Equipo y roles** |
| <img src="docs/media/inventario.png" alt="Inventario con stock, mínimo y estado de cada producto"> | <img src="docs/media/equipo.png" alt="Equipo con el rol y la sede de cada miembro"> |

### Usarlo desde el teléfono

<img src="docs/media/movil.png" alt="Dashboard, ventas y alertas en un teléfono" width="760">

<details>
<summary><b>Lista completa de funciones</b></summary>

<br>

- Autenticación mediante JWT, con verificación de correo al registrarse y recuperación de contraseña por código (ambos vía correo electrónico).
- Gestión de PYMES, cada una con múltiples sedes. Un miembro invitado puede abandonar una PYME por su cuenta cuando quiera, sin depender del dueño; editar o eliminar una PYME es exclusivo del dueño (`OWNER`) — los demás roles ven su propio rol en vez de esos controles.
- Equipo y roles: invita miembros por correo, asígnales un rol (Vendedor, Inventario, Analista, o combinados) y limita su acceso a una sede específica. Cada rol tiene permisos distintos sobre productos, inventario, ventas y reportes financieros, y además tiene bloqueadas pantallas completas que no le corresponden — no solo funciones puntuales (ver [Roles y permisos](#roles-y-permisos)).
- Mensajería interna entre miembros del equipo (a una persona puntual o a todos los de un rol) y centro de notificaciones (invitaciones, respuestas, mensajes).
- Gestión de productos, con importación y exportación masiva por Excel/CSV.
- Presentación por caja opcional: un producto puede venderse por unidad y por caja a la vez (con su propio código de barras y precio), manteniendo **un solo stock en unidad base** — vender una caja descuenta `unidades por caja` del inventario, sin productos duplicados ni stock fantasma (ver [Presentaciones: unidad y caja](#presentaciones-unidad-y-caja)).
- Venta a granel (peso o volumen): productos como arroz, aceite o pollo que se venden por libra/kilo/litro o "por importe" ($2000 de azúcar). Stock único en unidad base (gramos / mililitros); el POS cobra por medida (redondeado a $50) o por importe (exacto). Incluye generación e impresión de códigos de barras internos para productos sin código de fábrica (ver [Venta a granel](#venta-a-granel) y [`FEATURE-GRANEL.md`](FEATURE-GRANEL.md)).
- Gestión de inventario, con alertas de stock bajo y tablero de reposición ordenado por urgencia.
- Registro de ventas, con cálculo automático de vuelto a partir de con cuánto pagó el cliente — la venta no se puede confirmar si el monto pagado no alcanza para cubrir el total.
- Asistente conversacional con IA para consultar el negocio en lenguaje natural: stock, ventas, rentabilidad, rankings, reordenes, resumen y predicciones.
- Predicción automática de demanda mediante IA.
- Dashboard con indicadores.
- Despliegue completo mediante Docker.

</details>

---

## Probarlo sin instalar servidores

El modo demo es un solo archivo HTML con la aplicación completa y datos de ejemplo. No necesita Docker, base de datos ni internet una vez generado. Requiere Node.js 18 o superior.

```bash
git clone https://github.com/ney1x/PymesAPP.git
cd PymesAPP/frontend
npm install
npm run build:demo
```

Abre `frontend/dist-demo/PymesAPP-demo.html` con doble clic y entra con cualquiera de los roles: dueña, vendedora, inventario o analista. Detalles en [`frontend/demo/README.md`](frontend/demo/README.md).

Para la instalación real, ve a [Docker](#docker).

---

## Arquitectura

```mermaid
flowchart TD
    F["Frontend<br/>React + Vite"] -->|REST + JWT| B["Backend<br/>Express + Prisma"]
    B --> D[("MySQL 8<br/>ai_inventory")]
    B -->|tool calling| O["Ollama<br/>Qwen3:8B"]
    B -->|predicción| M["ML Service<br/>FastAPI + LightGBM"]
    M --> D
```

| Capa | Tecnología |
|------|------------|
| Frontend | React + Vite |
| Backend | Node.js + Express |
| ORM | Prisma |
| Base de datos | MySQL 8 |
| Asistente conversacional | Ollama (Qwen3:8B) + tool calling |
| Predicción de demanda | Python + FastAPI + LightGBM (cascada de modelos, con respaldo a Random Forest y heurística) |
| Contenedores | Docker + Docker Compose |

### Qué pasa al registrar una venta

```mermaid
sequenceDiagram
    participant F as Frontend
    participant B as Backend
    participant D as MySQL
    participant M as ML Service
    F->>B: Registrar venta
    B->>D: Descontar stock y guardar histórico
    B-->>F: Venta confirmada
    B->>M: Solicitar nueva predicción
    M-->>B: Demanda estimada
    B->>D: Guardar predicción
```

### Estructura del proyecto

```
PymesAPP
├── frontend/      Aplicación web (React) y modo demo
├── backend/       API REST, reglas de negocio y asistente
├── ml-service/    Predicción de demanda y reentrenamiento
├── desktop/       Demo empaquetado para Windows
├── android/       Demo empaquetado para Android
├── docs/          Bitácora de cambios, imágenes y video
└── docker-compose.yml
```

---

## Presentaciones: unidad y caja

Un mismo producto puede venderse **suelto y por caja** sin crear dos productos ni duplicar el stock.

#### Principio

- **Un solo stock, en unidad base** (la unidad más chica). La caja es solo otra forma de vender/comprar.
- El **ticket** conserva lo que pidió el cliente: `1 caja` o `30 unidades`, cada uno con su precio.
- El **inventario, el ranking de unidades vendidas y el espejo al motor de IA** siempre razonan en unidad base: vender 1 caja de 40 descuenta 40 y el modelo registra 40.
- "Cajas disponibles" es un dato **calculado** (`stock ÷ unidades por caja`), nunca un segundo contador que se pueda desincronizar.

#### Cómo se configura

En el formulario de producto (Productos o Inventario), sección **"Venta por caja (opcional)"**:

| Campo | Uso |
|---|---|
| `unidades por caja` | Cuántas unidades base trae una caja (≥ 2). Vacío = el producto solo se vende por unidad. |
| `código de barras de la caja` | Código propio de la caja; al escanearlo el POS agrega la línea como CAJA. No puede chocar con ningún otro código de la PYME. |
| `precio de la caja` | Precio de la presentación en caja (puede tener descuento). Por defecto: precio unitario × unidades. |
| `costo de la caja` | Costo de la caja. Por defecto: costo unitario × unidades. |

Los tres casos posibles:

1. **Solo por unidad** — no se completan los campos de caja (comportamiento por defecto de siempre).
2. **Por unidad y por caja** — se completan; el POS ofrece elegir presentación y el escáner distingue por código.
3. **Solo por caja** (six-pack indivisible) — se registra la caja/six-pack *como si fuera la unidad*, sin campos de caja.

#### En la base de datos

- `producto`: `unidadesPorCaja`, `codigoCaja`, `precioCaja`, `costoCaja` (todos opcionales).
- `venta`: `presentacion` (`UNIDAD` | `CAJA`) y `factorPresentacion` (1 para unidad, `unidadesPorCaja` para caja). Unidades base de una línea = `cantidad × factorPresentacion`. Las ventas previas a esta funcionalidad quedan como `UNIDAD` / factor 1 sin migración de datos.

---

## Venta a granel

Productos que **no se venden por unidad entera** — arroz, azúcar, aceite,
pollo, detergente a granel: el cliente pide "libra y media", "$2000 de
aceite", "media libra de fríjol".

#### Principio

Mismo criterio que la caja: **un producto, un stock, en la unidad más chica.**

- `producto.granel` + `producto.unidadVenta` (`kg` · `lb` · `oz` · `g` · `L` · `ml`).
- El **stock** y `venta.cantidad` de un producto granel se guardan en **unidad
  base**: **gramos** (peso) o **mililitros** (volumen), como entero.
- `precioVenta` se interpreta como **precio por `unidadVenta`** (por libra, por
  litro…).
- Conversiones fijas: `kg = 1000 g`, **`lb = 500 g`** (la de la tienda),
  **`oz = 31,25 g`**, `L = 1000 ml`.
- Granel y caja son **excluyentes**.

#### En la caja

La línea del carrito de un producto granel trae dos modos:

| Modo | El cajero teclea | Se cobra | Descuenta del stock |
|---|---|---|---|
| **Por medida** | `1,5` `lb` | peso × precio, **redondeado a $50** | ese peso (g/ml) |
| **Por importe** | `2000` | exactamente `$2000` | `$2000 ÷ precio` (g/ml) |

En la BD: `venta.presentacion = 'GRANEL'`, `cantidad` en g/ml,
`factorPresentacion = 1`, precio/costo unitarios por unidad base, `total` =
lo efectivamente cobrado.

#### Códigos de barras internos

Para productos sin código de fábrica (granel, pan, artesanales): botón
**"Generar"** en el formulario de producto (EAN-13 con prefijo 2, reservado
por GS1 para uso interno) y **"Ver / imprimir etiqueta"** (nombre + precio +
código, cualquier impresora).

Detalle completo en [`FEATURE-GRANEL.md`](FEATURE-GRANEL.md).

---

## Asistente conversacional (IA)

El backend expone un asistente de chat (`POST /api/chat`, `DELETE /api/chat/historial`) integrado en el frontend como un widget flotante disponible en cualquier pantalla autenticada.

#### Cómo funciona

- Corre sobre **Ollama**, autoalojado, usando el modelo **Qwen3:8B**.
- El backend se comunica con Ollama mediante su endpoint compatible con OpenAI (`/v1/chat/completions`) usando **tool calling**: el modelo decide qué herramienta ejecutar según el mensaje del usuario.
- Cada herramienta consulta datos **reales** en MySQL (vía Prisma) — nunca respuestas inventadas por el modelo.
- Mantiene **contexto conversacional**: recuerda el último producto/consulta y resuelve preguntas de seguimiento ("¿y el menos?", "¿y cuánto queda?") sin perder el hilo. Los rankings pueden voltearse (más ↔ menos) dentro del mismo eje (ventas o rentabilidad) de forma determinista, sin volver a invocar al modelo cuando la continuación es inequívoca.

#### Crear productos

Al escribir «crear producto», el asistente pide los datos uno por uno y muestra un resumen. El producto se crea solo al confirmar, con los mismos permisos que el formulario de Inventario. No usa el modelo de lenguaje.

#### Herramientas disponibles

| Herramienta | Qué responde |
|---|---|
| `consultar_stock` | Stock actual de un producto |
| `info_producto` | Ficha completa de un producto (precio, costo, margen, proveedor, stock) |
| `consultar_ventas_producto` | Historial de ventas de un producto |
| `producto_mas_vendido` / `producto_menos_vendido` | Ranking global de productos por unidades vendidas |
| `producto_mas_rentable` / `producto_menos_rentable` | Ranking global de productos por margen real (precio − costo) |
| `alertas_stock` | Productos con stock por debajo del mínimo |
| `sugerir_reorden` | Cantidades sugeridas de compra |
| `predecir_demanda` | Predicción de demanda de un producto (usa el motor LightGBM) |
| `resumen_dashboard` | Ingresos, margen, alertas de stock y rankings del negocio |

---

## Motor de predicción de demanda

El motor prueba varios modelos en cascada por cada predicción, del más específico al más genérico. Ningún paso bloquea el flujo: si uno falla o no aplica, cae automáticamente al siguiente.

1. **Store Sales V2 / PFS dos etapas** (LightGBM, entrenados con datasets de Kaggle re-escalados a LatAm — Store Sales Ecuador y Predict Future Sales). Es el primer intento: PFS dos etapas si el producto tiene suficiente historial propio (mejor para evitar quiebres de stock), si no Store Sales V2 (mejor exactitud con poco historial). Detalle completo del reentrenamiento, datasets y métricas en [`ml-service/retrain/RESULTADOS.md`](ml-service/retrain/RESULTADOS.md).
2. **Motor LightGBM vendorizado (`IA_INVENTARIO`)**, entrenado originalmente sobre el dataset **M5 Forecasting**. Se mantiene como respaldo cuando no hay historial suficiente para el paso 1 — requiere que el producto/tienda existan en el esquema del motor IA y al menos 28 días de historial diario.
3. **Random Forest** entrenado con datos propios (si el archivo del modelo existe).
4. **Heurística** (promedio móvil), cuando no hay datos suficientes para ningún modelo.

El motor usa histórico de ventas, medias móviles, lags, variaciones de precio, calendario y variables temporales, según el modelo. `backend/src/lib/iaSync.js` espeja cada venta real hacia el esquema que leen estos modelos, así que se alimentan de datos reales de la PYME (categoría, precio) además del historial de ventas.

Cada producto se guarda en el motor con una clave propia de su negocio, no con el código de barras, así que dos negocios que venden lo mismo no mezclan su demanda. Al arrancar, el backend pasa a estas claves el historial guardado con las anteriores (`backend/src/lib/motorHistorial.js`); lo que no es con seguridad de un solo negocio se rehace con sus ventas y lo original queda archivado, fuera de las predicciones.

Actualmente el motor se encuentra integrado al botón **Generar Predicción** de la aplicación y a la herramienta `predecir_demanda` del asistente conversacional.

---

## Base de datos

El proyecto utiliza una única base MySQL llamada:

```
ai_inventory
```

En ella conviven dos esquemas independientes:

#### Aplicación

- User (incluye código y expiración de verificación de correo / recuperación de contraseña)
- Pyme
- Sede
- PymeMembresia / PymeMembresiaRol (equipo, roles, invitaciones por sede)
- Producto (presentación por caja opcional: `unidadesPorCaja`, `codigoCaja`, `precioCaja`, `costoCaja`; venta a granel opcional: `granel`, `unidadVenta`)
- Inventario (stock único en unidad base — unidades, o gramos/mililitros si el producto es a granel)
- Venta (`presentacion` UNIDAD/CAJA/GRANEL + `factorPresentacion`)
- Prediccion
- Mensaje (mensajería interna, personal o por rol)

#### Motor IA

- productos
- bodegas
- ventas
- precios
- calendario
- inventario_actual
- compras

Esto permite mantener desacoplada la lógica del backend y la del motor de IA.

---

## Roles y permisos

Cada miembro de una PYME tiene un rol (o varios combinados) que determina qué puede hacer. El dueño (`OWNER`) tiene acceso total; los demás roles son acumulables — un miembro puede ser, por ejemplo, Vendedor + Analista a la vez.

| Rol | Productos | Inventario | Ventas | Costo del producto | Reportes financieros | Ver predicciones | Generar predicciones | Equipo / sedes |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Dueño (OWNER)** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Vendedor** | — | — | ✅ | — | — | — | — | — |
| **Inventario** | ✅ | ✅ | — | ✅ | — | — | — | — |
| **Analista** | — | — | — | ✅ | ✅ | ✅ | — | — |

El acceso a cada rol puede además limitarse a una sede específica dentro de la PYME.

Además de estos permisos por función, cada rol tiene **pantallas completas bloqueadas** (no solo botones o campos puntuales — la pantalla ni siquiera se muestra en el menú, y el backend rechaza el acceso directo por URL):

| Rol | Dashboard | Inventario | Ventas | Predicción |
|---|:---:|:---:|:---:|:---:|
| **Dueño (OWNER)** | ✅ | ✅ | ✅ | ✅ |
| **Vendedor** | — | — | ✅ | — |
| **Inventario** | — | ✅ | — | — |
| **Analista** | ✅ | ✅ | ✅ | ✅ |

La idea es que Ventas sea la única pantalla protagonista para un Vendedor, e Inventario la única para el rol Inventario — sin secciones de solo lectura que no les aportan nada.

---

## Requisitos

- Docker Desktop
- Git
- (Opcional) GPU NVIDIA + NVIDIA Container Toolkit, para acelerar Qwen3:8B en Ollama

o, para desarrollo:

- Node.js 18+
- Python 3.10+
- MySQL 8+
- Ollama instalado localmente con el modelo configurado, para el asistente conversacional
- (Opcional) Cuenta de Gmail con [App Password](https://myaccount.google.com/apppasswords), para que funcionen la verificación de correo y la recuperación de contraseña

---

## Docker

Todo el sistema puede ejecutarse mediante Docker Compose.

#### Servicios

| Servicio | Origen | Puerto host (default) |
|---|---|---|
| mysql | `mysql:8.0` | `127.0.0.1:3307` → 3306 |
| ollama | `ollama/ollama` | `127.0.0.1:11434` |
| backend | `./backend` | 4000 (toda la red) |
| ml-service | `./ml-service` | `127.0.0.1:8000` |
| frontend | `./frontend` | 8080 (toda la red) |

MySQL, Ollama y el motor de predicción solo se pueden abrir desde el propio equipo. Los contenedores se comunican entre sí por la red interna de Docker. La aplicación web llega a la API a través de nginx (`/api` en el 8080), así que no necesita el 4000 desde otros equipos.

El servicio `ollama` está configurado para usar **GPU NVIDIA** (`deploy.resources.reservations.devices`, `driver: nvidia`) cuando el host dispone de **NVIDIA Container Toolkit**. En Docker Desktop (Windows/Mac) con soporte GPU habilitado funciona sin pasos adicionales; en Linux es necesario tener el toolkit instalado.

### Variables del `.env` de la raíz

Docker Compose lee un archivo `.env` en la **raíz** del proyecto (distinto del `backend/.env` de desarrollo local). No se sube al repositorio.

| Variable | Obligatoria | Default | Uso |
|---|:---:|---|---|
| `MYSQL_ROOT_PASSWORD` | Sí | — | Clave de `root` en MySQL |
| `MYSQL_PASSWORD` | Sí | — | Clave del usuario `pymes`, con el que entran backend y ml-service |
| `JWT_SECRET` | Sí | — | Firma las sesiones. Si cambia, todos deben volver a iniciar sesión |
| `MYSQL_BIND` | No | `127.0.0.1` | Dirección del equipo donde se publica MySQL |
| `ML_BIND` | No | `127.0.0.1` | Dirección donde se publica el motor de predicción |
| `OLLAMA_BIND` | No | `127.0.0.1` | Dirección donde se publica Ollama |
| `MYSQL_HOST_PORT` | No | `3307` | Puerto de MySQL en el equipo |
| `ML_HOST_PORT` | No | `8000` | Puerto del motor de predicción |
| `OLLAMA_HOST_PORT` | No | `11434` | Puerto de Ollama |
| `BACKEND_HOST_PORT` | No | `4000` | Puerto de la API |
| `FRONTEND_HOST_PORT` | No | `8080` | Puerto de la aplicación web |
| `OLLAMA_URL` | No | `http://ollama:11434/v1` | Ollama que usa el backend |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | No | vacío | Envío de correos (ver [Backend](#backend)) |
| `RAG_HABILITADO`, `RAG_REDACCION`, `RAG_UMBRAL`, `RAG_SEGURO`, `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL` | No | ver [Backend](#backend) | Lecciones del asistente |

`MYSQL_ROOT_PASSWORD` y `MYSQL_PASSWORD` van dentro de una URL de conexión: usa solo letras y números. Sin las tres variables obligatorias, cualquier comando `docker compose` (también `ps`, `logs` o `down`) se detiene con un mensaje.

### Primer arranque

Para una instalación nueva. Si ya tienes datos de una versión anterior, sigue [Actualizar una instalación existente](#actualizar-una-instalación-existente).

Desde la raíz del proyecto, en PowerShell, genera las tres claves (64 caracteres hexadecimales cada una) y guárdalas en `.env` sin que aparezcan en pantalla ni en el historial. Ejecútalo **una sola vez**:

```powershell
Add-Content -Path .env -Encoding ascii -Value ''; foreach ($n in 'MYSQL_ROOT_PASSWORD','MYSQL_PASSWORD','JWT_SECRET') { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); Add-Content -Path .env -Encoding ascii -Value ($n + '=' + -join ($b | ForEach-Object { $_.ToString('x2') })) }
```

Después levanta todo:

```powershell
docker compose up -d --build
```

En un equipo o servidor **sin tarjeta NVIDIA** ese comando falla al arrancar Ollama. Usa este: el chat funciona sin modelo de lenguaje y Ollama solo descarga el modelo pequeño que busca lecciones (639 MB).

```powershell
docker compose -f docker-compose.yml -f docker-compose.sin-gpu.yml up -d --build
```

Al iniciar: el contenedor `ollama` descarga los modelos `qwen3:8b` y `qwen3-embedding:0.6b` (una sola vez; se conservan en el volumen `ollama_data` entre reinicios), y el contenedor `backend` aplica el esquema de Prisma y siembra datos de ejemplo automáticamente (`npx prisma db push && npm run seed`) antes de arrancar. No se requieren pasos manuales adicionales.

### Actualizar una instalación existente

<details>
<summary><b>Pasos para cambiar las claves de una versión anterior sin perder datos</b></summary>

<br>

Las variables `MYSQL_*` solo se aplican cuando MySQL crea su volumen. En una instalación anterior, las claves guardadas siguen siendo `root/root` y `pymes/pymes123`, y el backend no podrá conectar hasta cambiarlas. Estos pasos conservan los datos. Ejecútalos en orden, desde la raíz del proyecto, en Windows PowerShell; si uno falla, no sigas.

> Cambiar `JWT_SECRET` **cierra todas las sesiones abiertas**: cada usuario tendrá que iniciar sesión de nuevo.

Si ya habías ejecutado `docker compose up` con la versión nueva y el backend no conecta, los mismos pasos sirven.

1. Genera las claves nuevas (una sola vez):

```powershell
Add-Content -Path .env -Encoding ascii -Value ''; foreach ($n in 'MYSQL_ROOT_PASSWORD','MYSQL_PASSWORD','JWT_SECRET') { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); Add-Content -Path .env -Encoding ascii -Value ($n + '=' + -join ($b | ForEach-Object { $_.ToString('x2') })) }
```

2. Detén la aplicación para que nadie escriba durante el cambio:

```powershell
docker compose stop frontend backend ml-service
```

3. Levanta solo MySQL (usa el mismo volumen, con los mismos datos y las claves viejas):

```powershell
docker compose up -d --wait mysql
```

4. Haz la copia de seguridad dentro del contenedor (si cambiaste la clave de `root`, pon la tuya en `MYSQL_PWD`):

```powershell
docker exec -e MYSQL_PWD=root inventario_mysql mysqldump -uroot --single-transaction --routines --triggers --hex-blob --result-file=/tmp/respaldo.sql ai_inventory
```

5. Cópiala fuera del repositorio:

```powershell
docker cp inventario_mysql:/tmp/respaldo.sql "$HOME\respaldo-ai_inventory.sql"
```

6. Comprueba que está completa. Debe mostrar una línea con `Dump completed`:

```powershell
Select-String -Path "$HOME\respaldo-ai_inventory.sql" -Pattern 'Dump completed'
```

7. Lee las claves nuevas desde `.env` sin mostrarlas:

```powershell
$v = @{}; Get-Content .env | ForEach-Object { if ($_ -match '^(MYSQL_ROOT_PASSWORD|MYSQL_PASSWORD)=([A-Za-z0-9]+)\s*$') { $v[$Matches[1]] = $Matches[2] } }
```

8. Cámbialas en MySQL y deja a `pymes` con permisos solo sobre `ai_inventory`. El historial guarda el comando, no las claves. Si no imprime nada, salió bien:

```powershell
if ($v.Count -eq 2) { "CREATE USER IF NOT EXISTS 'pymes'@'%' IDENTIFIED BY '$($v.MYSQL_PASSWORD)'; ALTER USER 'pymes'@'%' IDENTIFIED BY '$($v.MYSQL_PASSWORD)'; REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'pymes'@'%'; GRANT ALL PRIVILEGES ON ``ai\_inventory``.* TO 'pymes'@'%'; ALTER USER IF EXISTS 'root'@'%' IDENTIFIED BY '$($v.MYSQL_ROOT_PASSWORD)'; ALTER USER IF EXISTS 'root'@'localhost' IDENTIFIED BY '$($v.MYSQL_ROOT_PASSWORD)';" | docker exec -i -e MYSQL_PWD=root inventario_mysql mysql -uroot } else { Write-Error 'Faltan las claves en .env' }
```

9. Levanta todo:

```powershell
docker compose up -d --build
```

   Sin tarjeta NVIDIA, usa este en su lugar:

```powershell
docker compose up -d --build --no-deps ml-service backend frontend
```

10. Comprueba que el backend responde (puede tardar un minuto):

```powershell
Invoke-RestMethod http://localhost:4000/health
```

11. Comprueba que la clave vieja ya no entra. Debe responder `Access denied`:

```powershell
docker exec -e MYSQL_PWD=root inventario_mysql mysql -uroot -h 127.0.0.1 -e 'SELECT 1'
```

12. Cuando hayas revisado tus datos en la aplicación, borra la copia del contenedor. La de tu equipo contiene todos los datos: guárdala en un lugar seguro o bórrala.

```powershell
docker exec inventario_mysql rm /tmp/respaldo.sql
```

Si algo sale mal y necesitas restaurar la copia, detén la aplicación (paso 2) y vuelve a copiarla dentro del contenedor:

```powershell
docker cp "$HOME\respaldo-ai_inventory.sql" inventario_mysql:/tmp/respaldo.sql
```

Luego impórtala, escribiendo la clave de `root` que esté vigente, y repite el paso 9:

```powershell
docker exec -it inventario_mysql mysql -uroot -p ai_inventory -e 'source /tmp/respaldo.sql'
```

</details>

### Usar el Ollama de otro equipo

Ollama **no pide contraseña**: quien llegue al puerto puede usar y borrar sus modelos. Ábrelo solo en una red de confianza y nunca hacia Internet.

En el equipo que presta Ollama, añade a su `.env` la línea `OLLAMA_BIND=0.0.0.0` (o su IP en esa red) y aplica el cambio:

```powershell
docker compose up -d ollama
```

En el equipo que lo usa, añade a su `.env` la línea `OLLAMA_URL=http://IP_DEL_OTRO_EQUIPO:11434/v1` y levanta los servicios sin el Ollama local:

```powershell
docker compose up -d --build --no-deps mysql ml-service backend frontend
```

---

## Desarrollo local

### Frontend

```bash
cd frontend
npm install
npm run dev
```

---

### Backend

```bash
cd backend
npm install
npm run dev
```

Variables de entorno relevantes para el asistente conversacional (`backend/.env`):

| Variable | Default | Uso |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ninguno` deja el chat sin modelo de lenguaje: responde lo que reconoce con reglas fijas |
| `OLLAMA_URL` | `http://ollama:11434/v1` | Endpoint de Ollama (compatible OpenAI). Fuera de Docker usar `http://localhost:11434/v1` |
| `OLLAMA_MODEL` | `qwen2.5:3b` | En Docker Compose se sobreescribe a `qwen3:8b` |
| `EMBEDDING_PROVIDER` | `ollama` | `simulado` permite desarrollar las lecciones del asistente sin Ollama |
| `EMBEDDING_MODEL` | `qwen3-embedding:0.6b` | Modelo que convierte lecciones y preguntas en vectores. Cambiarlo reindexa todo |
| `RAG_HABILITADO` | `false` | `true` hace que el chat responda dudas de uso con las lecciones publicadas |
| `RAG_UMBRAL` | `0.5` | Similitud mínima (0 a 1) para usar una lección. `npm run rag:evaluar -- <carpeta>` sugiere el valor |
| `RAG_REDACCION` | `literal` | `literal` muestra la lección tal cual, sin modelo de lenguaje. `modelo` hace que la redacte el modelo del chat |
| `RAG_SEGURO` | `0.65` | En modo `literal`, similitud desde la que la lección se muestra sin advertir que puede no ser la correcta |

Para usar el MySQL de Docker, el `DATABASE_URL` de `backend/.env` debe apuntar a `localhost:3307` con el usuario `pymes`, la clave `MYSQL_PASSWORD` del `.env` de la raíz y la base `ai_inventory`. El usuario `pymes` no puede crear bases de datos: `npm run prisma:migrate` y las pruebas que crean bases temporales necesitan entrar como `root`, con `MYSQL_ROOT_PASSWORD`.

Para desarrollo local fuera de Docker se necesita una instancia de Ollama corriendo con el modelo correspondiente ya descargado (`ollama pull qwen3:8b`).

Variables para el envío de correos (verificación de cuenta y recuperación de contraseña), vía Gmail SMTP:

| Variable | Uso |
|---|---|
| `GMAIL_USER` | Cuenta de Gmail que envía los correos |
| `GMAIL_APP_PASSWORD` | [App Password](https://myaccount.google.com/apppasswords) de esa cuenta (no la contraseña normal) |

El servicio `backend` en `docker-compose.yml` las toma de un `.env` en la **raíz** del proyecto (distinto del `backend/.env` de desarrollo local) — crea ese archivo con las mismas dos variables antes de levantar Docker.

---

### ML Service

```bash
cd ml-service

python -m venv .venv

pip install -r requirements.txt

uvicorn app.main:app --reload
```

Para usar el MySQL de Docker, define `DB_HOST=localhost`, `DB_PORT=3307`, `DB_USER=pymes`, `DB_NAME=ai_inventory` y `DB_PASSWORD` con el valor de `MYSQL_PASSWORD` del `.env` de la raíz.

> `requirements.txt` instala el motor de forecast en modo editable desde la copia vendorizada dentro del repo (`vendor/ia-inventario/`), así que funciona en cualquier máquina sin rutas locales. Docker usa `requirements.docker.txt`, que apunta a la misma copia.

---

## Estado actual del proyecto

<details>
<summary><b>Completado</b></summary>

<br>

- Autenticación con verificación de correo al registrarse y recuperación de contraseña por código.
- Gestión de PYMES multi-sede, con salida voluntaria de un miembro invitado sin depender del dueño.
- Equipo: invitaciones, roles combinables (Vendedor / Inventario / Analista) y permisos por sede.
- Restricción de pantallas completas por rol (Dashboard / Inventario / Ventas / Predicción), no solo de funciones puntuales — bloqueada también del lado del backend, no solo escondida en el menú.
- Mensajería interna (personal o por rol) y centro de notificaciones.
- Gestión de productos, con importación/exportación por Excel/CSV.
- Presentación por caja opcional por producto (unidad + caja), con stock único en unidad base y sin productos duplicados (ver [Presentaciones: unidad y caja](#presentaciones-unidad-y-caja)).
- Venta a granel por peso o volumen, con cobro por medida o por importe, y generación/impresión de códigos de barras internos (ver [Venta a granel](#venta-a-granel)).
- Inventario, con alertas de stock y tablero de reposición por urgencia.
- Registro de ventas, con cálculo de vuelto y bloqueo si el pago no alcanza.
- Dashboard.
- Perfil de usuario editable.
- Asistente conversacional con IA (Ollama + Qwen3:8B + tool calling) para stock, ventas, rentabilidad, rankings, reordenes, resumen y predicciones.
- Integración Backend ↔ IA: sincronización automática (best-effort) de cada venta registrada hacia el esquema del motor de IA, además de la integración de predicción.
- Reentrenamiento del motor de predicción con datasets reescalados a LatAm (Store Sales Ecuador + Predict Future Sales), integrado como primera prioridad delante del motor vendorizado M5 (ver [Motor de predicción de demanda](#motor-de-predicción-de-demanda)).
- Integración MySQL.
- Despliegue mediante Docker (incluye Ollama con soporte GPU).
- Predicción desde la interfaz web.

</details>

---

## Trabajo futuro

- Seguir mejorando la precisión del modelo con histórico real y propio de las PYMES que usen la app (sigue siendo la mejora de fondo más importante — ver conclusión en [`ml-service/retrain/RESULTADOS.md`](ml-service/retrain/RESULTADOS.md)).
- Feriados y promociones reales de Latam para el modelo Store Sales V2 (hoy quedan con placeholder neutro, no hay tabla poblada en el esquema real).
- Reportes avanzados y analítica de negocio.
- Pruebas automatizadas del frontend (hoy se prueban el backend y el servicio de predicción).

---

## Mi rol

**Ney Salazar ([@ney1x](https://github.com/ney1x))** — desarrollador principal. Diseñé y programé la aplicación de punta a punta:

- **Frontend** (React + Vite): POS de ventas con escáner, inventario, dashboard, equipo y el widget del asistente IA.
- **Backend** (Node.js + Express + Prisma): API REST, autenticación JWT con verificación por correo, roles y permisos por sede, mensajería y notificaciones.
- **Lógica de negocio**: venta por caja y a granel con stock único en unidad base, códigos de barras internos EAN-13.
- **Asistente conversacional** (Ollama + tool calling) e integración con el servicio de predicción (FastAPI + LightGBM).
- **Infraestructura**: Docker Compose con GPU para Ollama, tests y CI con GitHub Actions.

## Autores

Ney Salazar (desarrollo principal), Adriano Aragon, Santiago Perez, Pablo Arrieta

Sistema Inteligente para Gestión y Predicción de Inventarios en PYMES utilizando Machine Learning.
