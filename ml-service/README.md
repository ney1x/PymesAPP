# Servicio de Machine Learning

API de predicción de demanda servida con FastAPI. El backend de Node la
consume en `POST /predict`.

## Endpoints

| Método | Ruta       | Descripción                         |
| ------ | ---------- | ----------------------------------- |
| GET    | `/health`  | Estado del servicio                 |
| POST   | `/predict` | Pronóstico de demanda de un producto |

### Ejemplo `/predict`

```json
{ "itemId": "producto-42", "storeId": "pyme-1-sede-3", "horizonteDias": 7 }
```

El backend arma estas claves en `backend/src/lib/motor.util.js`. Llevan el
producto y el negocio, así dos negocios con el mismo código de barras no
comparten demanda. Un producto sin sede usa `pyme-1`.

Respuesta:

```json
{
  "demandaPredicha": 64,
  "nivelConfianza": 0.79,
  "metodo": "auto_promedio_movil_28",
  "errorBacktest": 0.208
}
```

Las ventas se leen de la tabla `ventas` del esquema `ai_inventory` (el
backend las copia ahí en cada venta, ver `backend/src/lib/iaSync.js`).

## Cómo predice

1. **Serie diaria completa.** Las ventas del producto se convierten en una
   serie día a día, con 0 en los días sin venta, **hasta hoy**.
2. **Selección por producto** (`app/models/seleccion.py`). Sobre las últimas
   semanas del propio producto se simula que estamos en días anteriores y se
   mide cuánto se equivoca cada método al pronosticar los días siguientes
   (error WAPE). Candidatos:
   - promedio móvil de 7, 28 y 56 días
   - suavizado exponencial
   - `intermitente_tsb`, para productos que no se venden todos los días
   - `combinado` (promedio de los tres anteriores)
   - Store Sales V2 (LightGBM entrenado con Store Sales, Ecuador)
   - Random Forest entrenado al vuelo con la historia del producto (apagado
     por defecto: no mejora la selección y la hace 5 veces más lenta)

   Gana el promedio móvil de 28 días salvo que otro lo supere con margen
   (5 % los métodos simples, 12 % Store Sales V2 y Random Forest): elegir el
   menor de muchos errores medidos con pocos datos premia la suerte.
3. **Confianza = 1 − error medido** en ese backtest (entre 0,1 y 0,95).
4. **Historial corto** (menos de ~45 días o menos de 5 días con venta):
   promedio diario de los últimos 28 días calendario (`metodo: "heuristica"`).

`metodo` llega al backend con el prefijo `auto_` y el nombre del método
elegido, por ejemplo `auto_intermitente_tsb`.

## Evaluación

```bash
.venv\Scripts\python evaluacion\comparar_motores.py --replicas 3 --series 60
.venv\Scripts\python evaluacion\evaluar_tienda.py --replicas 30
```

`comparar_motores.py` compara todos los motores con horizonte de 7 días en
el minimercado simulado y en productos reales de Predict Future Sales
(`data/predict-future-sales`). Guarda el resultado en
`evaluacion/resultados/comparar_motores.json` (con Random Forest) y
`comparar_motores_sin_rf.json` (configuración por defecto).

Error WAPE a 7 días (menor es mejor):

| | Minimercado simulado | Real, alta rotación | Real, rotación media |
|---|---|---|---|
| Antes: Store Sales V2 primero | 24,6 % (sesgo −17 %) | 44,1 % | 339,8 % (sesgo +277 %) |
| Antes: heurística de respaldo | 20,1 % | 96,2 % (sesgo +87 %) | 605,9 % (sesgo +531 %) |
| **Ahora: selección por producto** | **20,9 %** | **33,1 %** | **86,7 %** |
| Mejor método fijo de cada grupo | 20,2 % (prom. 56 d) | 32,0 % (TSB) | 88,4 % (prom. 7 d) |

En la simulación de inventario (`evaluar_tienda.py`, 30 réplicas, resultados
en `evaluacion/resultados_motor_nuevo/`), el motor nuevo baja el error de
pronóstico de 21,5 % (Random Forest anterior) a 19,6 % y sube la utilidad de
73 días en +$24.000 frente a ese RF (IC 95 %: $5.000 a $43.000). Frente a
leer el inventario con un promedio de 28 días la diferencia es +$7.000, no
significativa: con demanda estable el motor elige casi siempre ese promedio.

Ningún método fijo gana en los tres grupos; la selección es la mejor en
rotación media y queda a ≈ 1 punto del mejor en los otros dos. En productos de rotación media el error sigue
alto porque se venden ~2 unidades por semana: ahí el azar domina.

Reporte por producto sobre un CSV propio (`fecha,producto_id,cantidad`):

```bash
python -m app.models.trainer --data data/raw/ventas.csv
```

Pruebas sin base de datos:

```bash
.venv\Scripts\python tests\test_predictor.py
```

## Ejecutar

```bash
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

## Variables de entorno (`.env`)

| Variable                | Default | Qué hace |
| ----------------------- | ------- | -------- |
| `PORT`                  | `8000`  | |
| `MIN_VENTAS_PARA_ML`    | `5`     | días con venta mínimos para usar la selección |
| `HORIZONTE_DIAS`        | `7`     | horizonte por defecto |
| `USAR_V2_EN_SELECCION`  | `true`  | Store Sales V2 compite en la selección |
| `USAR_RF_EN_SELECCION`  | `false` | Random Forest compite en la selección |
| `PFS_DOS_ETAPAS_ACTIVO` | `false` | usa el modelo PFS dos etapas antes que todo |
| `MOTOR_M5_ACTIVO`       | `false` | usa el motor LightGBM vendorizado (esquema M5/Walmart) |
