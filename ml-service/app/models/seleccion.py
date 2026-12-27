"""Motor de selección automática por producto.

Para cada producto se hace un *backtest* sobre su propio historial reciente:
se simula que estamos en días anteriores, cada método pronostica la demanda
de los `h` días siguientes y se compara contra lo que realmente se vendió.
Gana el método con menor error (WAPE) y su error medido se convierte en el
nivel de confianza.

Métodos candidatos:
- promedio_movil_7 / 28 / 56   promedio de los últimos días x horizonte
- suavizado_exponencial        nivel con suavizado exponencial (alpha 0.1)
- intermitente_tsb             Teunter-Syntetos-Babai: probabilidad de venta x
                               tamaño medio; pensado para productos que no se
                               venden todos los días y que deja de pronosticar
                               si el producto se dejó de vender.
- combinado                    promedio de promedio_movil_28, suavizado y TSB
- store_sales_v2               LightGBM entrenado con Store Sales (Ecuador)
- random_forest                RF entrenado al vuelo con la historia del producto

Todo trabaja sobre una serie diaria completa (días sin venta = 0) que termina
en el último día observado. Ningún pronóstico usa datos posteriores a su día
de origen.
"""

from datetime import date, timedelta

import numpy as np
import pandas as pd

MIN_DIAS_HISTORIA = 28        # mínimo de días antes de un origen de backtest
ORIGENES_BACKTEST = 28        # cuántos orígenes se prueban
PASO_BACKTEST = 2             # días entre orígenes
MIN_ORIGENES = 6              # con menos, no se puede elegir con criterio
DIAS_QUINCENA = {1, 15, 16, 30, 31}

COLUMNAS_RF = [
    "dia_semana", "lag_1", "lag_2", "lag_3", "lag_7",
    "media_7", "media_14", "media_28", "std_28",
    "dias_sin_venta", "dias_quincena",
]


# ---------------------------------------------------------------- métodos simples
def promedio_movil(d, h, w):
    x = d[-w:]
    return float(x.mean()) * h if len(x) else 0.0


def suavizado_exponencial(d, h, alpha=0.1):
    if len(d) == 0:
        return 0.0
    nivel = float(d[: min(7, len(d))].mean())
    for v in d:
        nivel += alpha * (v - nivel)
    return nivel * h


def intermitente_tsb(d, h, alpha=0.1, beta=0.1):
    """TSB: actualiza la probabilidad de venta todos los días y el tamaño
    solo los días con venta. Si el producto deja de venderse, la
    probabilidad (y el pronóstico) baja sola."""
    nz = np.flatnonzero(d > 0)
    if len(nz) == 0:
        return 0.0
    prob = len(nz) / len(d)
    tam = float(d[nz].mean())
    for v in d:
        if v > 0:
            prob += beta * (1 - prob)
            tam += alpha * (v - tam)
        else:
            prob += beta * (0 - prob)
    return prob * tam * h


SIMPLES = {
    "promedio_movil_7": lambda d, h: promedio_movil(d, h, 7),
    "promedio_movil_28": lambda d, h: promedio_movil(d, h, 28),
    "promedio_movil_56": lambda d, h: promedio_movil(d, h, 56),
    "suavizado_exponencial": suavizado_exponencial,
    "intermitente_tsb": intermitente_tsb,
}
COMBINADO = ("promedio_movil_28", "suavizado_exponencial", "intermitente_tsb")
BASE = "promedio_movil_28"
MARGEN_SIMPLE = 0.05                                   # 5 % menos error que la base
MARGEN = {"random_forest": 0.12, "store_sales_v2": 0.12}  # modelos complejos: 12 %
# Orden de preferencia ante empate: primero lo más simple y estable.
ORDEN = ["promedio_movil_28", "combinado", "suavizado_exponencial", "promedio_movil_56",
         "intermitente_tsb", "promedio_movil_7", "store_sales_v2", "random_forest"]


# ---------------------------------------------------------------- Random Forest
def _fila_rf(d, i, h, fecha_i):
    """Features para pronosticar desde el día i (primer día a predecir) usando
    solo días < i. `fecha_i` es la fecha del día i."""
    pasado = d[:i]

    def lag(k):
        return float(pasado[-k]) if len(pasado) >= k else 0.0

    def media(w):
        x = pasado[-w:]
        return float(x.mean()) if len(x) else 0.0

    nz = np.flatnonzero(pasado > 0)
    sin_venta = (len(pasado) - 1 - nz[-1]) if len(nz) else 60
    quincena = sum((fecha_i + timedelta(days=k)).day in DIAS_QUINCENA for k in range(h))
    x28 = pasado[-28:]
    return [fecha_i.weekday(), lag(1), lag(2), lag(3), lag(7),
            media(7), media(14), media(28), float(x28.std()) if len(x28) else 0.0,
            float(sin_venta), float(quincena)]


def _rf():
    from sklearn.ensemble import RandomForestRegressor
    return RandomForestRegressor(n_estimators=80, max_depth=8, min_samples_leaf=3,
                                 random_state=42, n_jobs=1)


def rf_entrenar(d, fecha0, h, hasta):
    """Entrena con orígenes i en [28, hasta - h] (objetivo totalmente observado antes de `hasta`)."""
    idx = list(range(MIN_DIAS_HISTORIA, hasta - h + 1))
    if len(idx) < 30:
        return None
    X = [_fila_rf(d, i, h, fecha0 + timedelta(days=i)) for i in idx]
    y = [float(d[i:i + h].sum()) for i in idx]
    return _rf().fit(np.array(X), np.array(y))


def rf_predecir(modelo, d, fecha0, h, origenes):
    X = [_fila_rf(d, i, h, fecha0 + timedelta(days=i)) for i in origenes]
    return np.maximum(0.0, modelo.predict(np.array(X)))


# ---------------------------------------------------------------- Store Sales V2 (en lote)
def v2_predecir_lote(modelo, d, fecha0, h, origenes, categoria=None, store_id=None, state_id=None):
    """Pronóstico recursivo de Store Sales V2 para varios orígenes a la vez
    (un predict por día del horizonte, no uno por origen)."""
    from app.models import features_v2 as f2

    series = [list(map(float, d[:i])) for i in origenes]
    fechas = [fecha0 + timedelta(days=i - 1) for i in origenes]  # último día observado
    total = np.zeros(len(origenes))
    for _ in range(h):
        filas = []
        for k in range(len(origenes)):
            fechas[k] += timedelta(days=1)
            serie = [{"demanda": v} for v in series[k]]
            filas.append(f2._v2_fila(serie, fechas[k], categoria, store_id, state_id))
        X = pd.DataFrame(filas)[f2.MODEL_COLUMNS_V2]
        for col in f2.CATEGORICAL_COLUMNS_V2:
            X[col] = X[col].astype("category")
        pred = np.maximum(0.0, np.expm1(modelo.predict(X)))
        total += pred
        for k in range(len(origenes)):
            series[k].append(float(pred[k]))
    return total


# ---------------------------------------------------------------- selección
def _wape(pred, real):
    s = float(np.sum(real))
    err = float(np.sum(np.abs(pred - real)))
    if s <= 0:
        return err / max(1, len(real))  # sin ventas: penaliza en unidades
    return err / s


def pronosticar(d, fecha_ultima, h=7, modelo_v2=None, categoria=None, store_id=None,
                state_id=None, usar_rf=True):
    """Elige el mejor método para esta serie y pronostica los próximos `h` días.

    d             serie diaria completa (np.array), termina en `fecha_ultima`
    fecha_ultima  date del último día observado
    Devuelve dict con demanda, metodo, wape (del backtest), error_tipico y ranking.
    """
    d = np.asarray(d, dtype=float)
    n = len(d)
    fecha0 = fecha_ultima - timedelta(days=n - 1)  # fecha de d[0]

    origenes = [n - h - PASO_BACKTEST * j for j in range(ORIGENES_BACKTEST)]
    origenes = sorted(o for o in origenes if o >= MIN_DIAS_HISTORIA)
    if len(origenes) < MIN_ORIGENES:
        raise ValueError(f"Historial corto para elegir método ({n} días)")
    reales = np.array([d[o:o + h].sum() for o in origenes])

    back, final = {}, {}
    for nombre, f in SIMPLES.items():
        back[nombre] = np.array([f(d[:o], h) for o in origenes])
        final[nombre] = f(d, h)
    back["combinado"] = np.mean([back[c] for c in COMBINADO], axis=0)
    final["combinado"] = float(np.mean([final[c] for c in COMBINADO]))

    if modelo_v2 is not None:
        try:
            todo = v2_predecir_lote(modelo_v2, d, fecha0, h, origenes + [n], categoria, store_id, state_id)
            back["store_sales_v2"], final["store_sales_v2"] = todo[:-1], float(todo[-1])
        except Exception as err:  # el motor externo nunca debe tumbar la predicción
            print(f"[ml] Store Sales V2 falló en el backtest: {err}")

    if usar_rf:
        try:
            m_back = rf_entrenar(d, fecha0, h, hasta=origenes[0])
            m_fin = rf_entrenar(d, fecha0, h, hasta=n)
            if m_back is not None and m_fin is not None:
                back["random_forest"] = rf_predecir(m_back, d, fecha0, h, origenes)
                final["random_forest"] = float(rf_predecir(m_fin, d, fecha0, h, [n])[0])
        except Exception as err:
            print(f"[ml] Random Forest falló en el backtest: {err}")

    ranking = sorted(back, key=lambda c: (round(_wape(back[c], reales), 4), ORDEN.index(c)))
    # Elegir el mínimo de muchos errores medidos con pocos datos premia la
    # suerte. Por eso un método solo reemplaza al promedio móvil de 28 días si
    # lo supera con margen, y los modelos complejos necesitan más margen.
    base = _wape(back[BASE], reales)
    mejor = BASE
    for c in ranking:
        if c == BASE:
            break
        if _wape(back[c], reales) <= base * (1 - MARGEN.get(c, MARGEN_SIMPLE)):
            mejor = c
            break
    err = back[mejor] - reales
    return {
        "demanda": max(0.0, final[mejor]),
        "metodo": mejor,
        "wape": _wape(back[mejor], reales),
        "error_tipico": float(np.sqrt(np.mean(err ** 2))),
        "ranking": [(c, round(_wape(back[c], reales), 4)) for c in ranking],
        "origenes": len(origenes),
        "pronosticos": {c: max(0.0, v) for c, v in final.items()},
    }


def confianza_desde_error(wape, origenes):
    """Confianza = 1 - error medido, acotada; con pocos orígenes se recorta."""
    base = 1.0 - min(1.0, wape)
    base *= min(1.0, origenes / ORIGENES_BACKTEST) ** 0.5
    return round(float(np.clip(base, 0.1, 0.95)), 2)
