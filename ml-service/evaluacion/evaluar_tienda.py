"""Simulación de un minimercado de barrio con y sin PymesAPP.

Responde dos preguntas con el mismo conjunto de datos:

1. ¿Qué tan exacto es el pronóstico?  (error % con división temporal 80/20)
2. ¿Le sirve a la tienda?             (quiebres, ventas perdidas, merma,
                                       capital inmovilizado y utilidad)

Se comparan tres formas de manejar el inventario sobre la MISMA demanda
(números aleatorios comunes):

  P0  Sin app      el dueño cuenta a ojo (error ±15 %) una o dos veces por
                   semana y pide "para llenar" según lo que suele vender.
  P1  App lectura  la app descuenta cada venta (stock exacto todos los días)
                   y alerta con punto de reorden usando promedio móvil 28 d.
  P2  App + IA     igual que P1 pero la demanda la estima el Random Forest
                   que usaba la app antes (features de app/models/features.py).
  P3  App + motor  igual que P1 pero la demanda y su error los da el motor
      nuevo        de selección por producto (app/models/seleccion.py), con
                   la misma configuración que producción (Store Sales V2 en
                   la selección, sin Random Forest).

La regla de pedido de P1/P2 es la de backend/src/services/reorden.service.js:
    demandaDiaria = demandaPredicha / diasForecast
    puntoReorden  = demandaDiaria * leadTimeDias + stockSeguridad
    stockObjetivo = demandaDiaria * diasForecast + stockSeguridad
    comprar       = stockActual <= puntoReorden
    cantidad      = round(stockObjetivo - stockActual)

Uso (desde ml-service/):
    .venv\\Scripts\\python evaluacion\\evaluar_tienda.py --replicas 30
"""

import argparse
import json
import os
import sys
import time
from collections import deque
from datetime import date, timedelta

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from sklearn.ensemble import RandomForestRegressor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

# Código real de la app: mismas features en entrenamiento e inferencia.
from app.models.features import build_dataset, next_features  # noqa: E402
from app.models import seleccion  # noqa: E402

MODELO_V2 = os.path.join(ROOT, "app", "models", "modelo_lgb_v2.txt")


def _cargar_v2():
    import lightgbm as lgb
    return lgb.Booster(model_file=MODELO_V2)


def motor_nuevo(valores, t_ultimo, modelo_v2):
    """Pronóstico de 7 días y error típico del motor de selección, con la
    serie hasta el día t_ultimo (incluido)."""
    r = seleccion.pronosticar(np.asarray(valores, float), FECHAS[t_ultimo], HORIZONTE,
                              modelo_v2=modelo_v2, store_id="1", usar_rf=False)
    return r["demanda"], r["error_tipico"]

COLUMNAS = [
    "dia_semana", "dia_mes", "mes",
    "lag_1", "lag_2", "lag_3", "lag_7",
    "media_7", "media_14", "dias_sin_venta",
]

# --------------------------------------------------------------------------
# Supuestos de la tienda
# --------------------------------------------------------------------------
INICIO = date(2025, 11, 1)
DIAS = 365
PCT_TRAIN = 0.80
DIAS_TRAIN = int(DIAS * PCT_TRAIN)          # 292 días de entrenamiento
DIAS_TEST = DIAS - DIAS_TRAIN               # 73 días de prueba (20 %)
HORIZONTE = 7                               # el RF predice la demanda de 7 días
DIAS_VALIDACION = 56                        # final del train, para estimar error
Z_SERVICIO = 1.65                           # 95 % de nivel de servicio objetivo
ERROR_CONTEO_MANUAL = 0.15                  # conteo a ojo: ±15 % (desv. estándar)
MARGEN_DUENO = 1.20                         # "colchón" del dueño: pide 20 % de más
COSTO_PEDIDO = 3000                         # COP por pedido (tiempo, llamada, transporte)
TASA_MANTENER_MES = 0.02                    # 2 % mensual del capital en inventario
DISPERSION = 6                              # binomial negativa: var = mu + mu^2/k

DIA_SEMANA = np.array([0.90, 0.85, 0.90, 0.95, 1.15, 1.35, 1.20])  # lun..dom
DIA_SEMANA = DIA_SEMANA / DIA_SEMANA.mean()

PRODUCTOS = [
    # nombre, unidades/día, precio venta, costo, lead time (días), vida útil (días) o None
    ("Arroz 1 kg",            9.0,  4800,  3800, 3, None),
    ("Aceite 1 L",            3.0, 12900, 10200, 3, None),
    ("Azúcar 1 kg",           6.0,  4600,  3600, 3, None),
    ("Leche entera 1 L",     14.0,  4300,  3500, 1, 6),
    ("Huevos AA x30",         2.5, 17500, 14500, 2, 21),
    ("Pan tajado",            5.0,  6500,  4900, 1, 5),
    ("Gaseosa 1,5 L",        10.0,  5500,  4100, 2, None),
    ("Agua 600 ml",          12.0,  1800,  1100, 2, None),
    ("Café 250 g",            2.0,  9800,  7600, 4, None),
    ("Pasta 500 g",           4.0,  3600,  2700, 3, None),
    ("Atún en lata",          3.0,  6900,  5400, 4, None),
    ("Detergente 1 kg",       2.0,  9500,  7300, 5, None),
    ("Papel higiénico x4",    3.0,  7200,  5600, 5, None),
    ("Queso costeño 500 g",   3.0, 11000,  8500, 2, 10),
    ("Galletas paquete",      6.0,  2500,  1800, 4, None),
]
BEBIDAS = {"Gaseosa 1,5 L", "Agua 600 ml"}
POLITICAS = ["P0", "P0x", "P1", "P2", "P3"]
NOMBRE_POLITICA = {
    "P0": "Sin app (conteo a ojo)",
    "P0x": "Sin app (conteo exacto, sensibilidad)",
    "P1": "App: lectura de inventario",
    "P2": "App: lectura + pronóstico IA (Random Forest anterior)",
    "P3": "App: lectura + motor nuevo (selección por producto)",
}

FECHAS = [INICIO + timedelta(days=d) for d in range(DIAS)]
FECHAS_ISO = [f.isoformat() for f in FECHAS]


def dias_cobertura(vida, lt):
    """diasForecast de reorden.service: 14 d (una quincena) en no
    perecederos; en perecederos el pedido debe venderse antes de vencer."""
    return 14 if vida is None else max(2, min(7, vida - lt - 1))


def usa_stock_seguridad(vida):
    """stockSeguridad se configura por producto en la app. En perecederos
    se deja en 0: guardar de más se convierte en merma."""
    return vida is None


# --------------------------------------------------------------------------
# 1. Demanda
# --------------------------------------------------------------------------
def generar_demanda(rng):
    dow = np.array([f.weekday() for f in FECHAS])
    dom = np.array([f.day for f in FECHAS])
    mes = np.array([f.month for f in FECHAS])
    t = np.arange(DIAS)

    quincena = np.where(np.isin(dom, [15, 16, 30, 31, 1]), 1.20, 1.0)
    diciembre = np.where((mes == 12) & (dom >= 15), 1.30, 1.0)
    eventos = np.ones(DIAS)
    eventos[rng.choice(DIAS, size=6, replace=False)] = 1.6  # partidos, festivos

    demanda = np.zeros((len(PRODUCTOS), DIAS))
    tendencias = []
    for p, (nombre, base, *_rest) in enumerate(PRODUCTOS):
        g = rng.uniform(-0.15, 0.35)                     # tendencia anual
        tendencias.append(g)
        tendencia = 1 + g * t / 365
        estacion = 1.0
        if nombre in BEBIDAS:
            estacion = 1 + 0.12 * np.sin(2 * np.pi * (t + 120) / 365)
        mu = base * DIA_SEMANA[dow] * quincena * diciembre * eventos * tendencia * estacion
        demanda[p] = rng.negative_binomial(DISPERSION, DISPERSION / (DISPERSION + mu))
    return demanda, tendencias


# --------------------------------------------------------------------------
# 2. Pronóstico: entrenamiento y evaluación (sin fuga de información)
# --------------------------------------------------------------------------
def _serie(valores):
    return [{"fecha": FECHAS_ISO[i], "demanda": float(v)} for i, v in enumerate(valores)]


def _fila(serie, i):
    """Features para pronosticar desde el día i usando solo días < i
    (exactamente lo que hace la app en inferencia con next_features)."""
    row = next_features(serie[:i])
    return [row[c] for c in COLUMNAS]


def _rf():
    # Misma configuración que app/models/trainer.py
    return RandomForestRegressor(n_estimators=200, max_depth=10, random_state=42, n_jobs=1)


def _y7(d, i):
    return float(d[i:i + HORIZONTE].sum())


def metricas(y, yhat, prod=None):
    y = np.asarray(y, float)
    yhat = np.asarray(yhat, float)
    e = yhat - y
    m = {
        "MAE": float(np.mean(np.abs(e))),
        "RMSE": float(np.sqrt(np.mean(e ** 2))),
        "WAPE": float(np.sum(np.abs(e)) / np.sum(y) * 100),
        "MAPE": float(np.mean(np.abs(e[y > 0]) / y[y > 0]) * 100),
        "sesgo": float(np.sum(e) / np.sum(y) * 100),
        "R2_global": float(1 - np.sum(e ** 2) / np.sum((y - y.mean()) ** 2)),
    }
    if prod is not None:
        r2s = []
        for p in np.unique(prod):
            k = prod == p
            sst = np.sum((y[k] - y[k].mean()) ** 2)
            r2s.append(1 - np.sum(e[k] ** 2) / sst if sst > 0 else np.nan)
        m["R2_por_producto"] = float(np.nanmean(r2s))
    return m


def entrenar_y_evaluar(demanda, modelo_v2=None):
    """Entrena un RF por producto con el 80 % inicial y lo evalúa en el 20 %
    final. Devuelve modelos, desviaciones para stock de seguridad y filas de
    evaluación."""
    orig_train = list(range(14, DIAS_TRAIN - HORIZONTE + 1))
    corte_val = DIAS_TRAIN - DIAS_VALIDACION
    orig_fit_val = [i for i in orig_train if i + HORIZONTE <= corte_val]
    orig_val = [i for i in orig_train if i >= corte_val]
    orig_test = list(range(DIAS_TRAIN, DIAS - HORIZONTE + 1))

    modelos, sd_rf, sd_ma, prom_train = [], [], [], []
    evalua = []
    for p in range(len(PRODUCTOS)):
        d = demanda[p]
        serie = _serie(d)

        # a) error de validación (para el stock de seguridad)
        Xv = np.array([_fila(serie, i) for i in orig_fit_val])
        yv = np.array([_y7(d, i) for i in orig_fit_val])
        m_val = _rf().fit(Xv, yv)
        Xval = np.array([_fila(serie, i) for i in orig_val])
        yval = np.array([_y7(d, i) for i in orig_val])
        sd_rf.append(float(np.sqrt(np.mean((m_val.predict(Xval) - yval) ** 2))))
        ma_val = np.array([d[i - 28:i].mean() * HORIZONTE for i in orig_val])
        sd_ma.append(float(np.sqrt(np.mean((ma_val - yval) ** 2))))

        # b) modelo final con todo el 80 %
        Xtr = np.array([_fila(serie, i) for i in orig_train])
        ytr = np.array([_y7(d, i) for i in orig_train])
        modelo = _rf().fit(Xtr, ytr)
        modelos.append(modelo)
        prom = float(d[:DIAS_TRAIN].mean())
        prom_train.append(prom)

        # c) evaluación en el 20 % (test)
        Xte = np.array([_fila(serie, i) for i in orig_test])
        yte = np.array([_y7(d, i) for i in orig_test])
        rf = modelo.predict(Xte)

        # d) misma evaluación con las features originales de build_dataset
        #    (la media móvil incluye el primer día que se quiere predecir)
        Xf, yf = build_dataset(serie[:DIAS_TRAIN], horizonte=HORIZONTE)
        m_fuga = _rf().fit(pd.DataFrame(Xf)[COLUMNAS].values, yf)
        Xf_all, _ = build_dataset(serie, horizonte=HORIZONTE)
        Xf_all = pd.DataFrame(Xf_all)[COLUMNAS].values
        rf_fuga = m_fuga.predict(Xf_all[[i - 7 for i in orig_test]])

        # e) RF sin dia_mes ni mes: con menos de 12 meses de historia el
        #    modelo nunca vio septiembre/octubre y extrapola mal esas columnas.
        keep = [c for c, n in enumerate(COLUMNAS) if n not in ("dia_mes", "mes")]
        m_sin_mes = _rf().fit(Xtr[:, keep], ytr)
        rf_sin_mes = m_sin_mes.predict(Xte[:, keep])

        # f) motor nuevo: selección por producto con datos hasta el día i-1
        nuevo = [motor_nuevo(d[:i], i - 1, modelo_v2)[0] for i in orig_test]

        for j, i in enumerate(orig_test):
            evalua.append({
                "motor_nuevo": float(nuevo[j]),
                "producto": p,
                "origen": i,
                "real": yte[j],
                "rf": float(rf[j]),
                "rf_con_fuga": float(rf_fuga[j]),
                "rf_sin_mes": float(rf_sin_mes[j]),
                "ingenuo": float(d[i - 7:i].sum()),
                "prom_movil_28": float(d[i - 28:i].mean() * HORIZONTE),
                "dueno": prom * HORIZONTE,
            })
    return modelos, np.array(sd_rf), np.array(sd_ma), np.array(prom_train), pd.DataFrame(evalua)


# --------------------------------------------------------------------------
# 3. Simulación de inventario en el periodo de prueba
# --------------------------------------------------------------------------
def simular(politica, demanda, modelos, sd_rf, sd_ma, prom_train, rng_conteo, detalle=False,
            modelo_v2=None):
    P = len(PRODUCTOS)
    tasa_dia = TASA_MANTENER_MES / 30

    lotes, pipeline, ventas_hist = [], [], []
    for p, (_n, _b, _pv, _c, _lt, vida) in enumerate(PRODUCTOS):
        ini = round(prom_train[p] * (7 if vida is None else min(7, vida - 1)))
        cad = DIAS_TRAIN + (vida if vida else 10_000)
        lotes.append(deque([[ini, cad]]))
        pipeline.append([])
        # historial de ventas registradas: el 80 % inicial se asume sin quiebres
        ventas_hist.append(list(demanda[p, :DIAS_TRAIN].astype(float)))

    k = {x: 0.0 for x in ("demanda", "vendidas", "perdidas", "ingresos", "margen",
                         "venta_perdida", "margen_perdido", "merma_unid", "merma_costo",
                         "inv_costo_dias", "mantener", "pedidos", "dias_quiebre")}
    diario, pedidos_log = [], []

    for t in range(DIAS_TRAIN, DIAS):
        f = FECHAS[t]
        for p, (nombre, _b, precio, costo, lt, vida) in enumerate(PRODUCTOS):
            # a) llegan pedidos
            llegada = 0
            for item in [x for x in pipeline[p] if x[0] == t]:
                cad = t + (vida if vida else 10_000)
                lotes[p].append([item[1], cad])
                llegada += item[1]
            pipeline[p] = [x for x in pipeline[p] if x[0] != t]
            stock_ini = sum(q for q, _ in lotes[p])

            # b) ventas FIFO
            dem = int(demanda[p, t])
            pend = dem
            while pend > 0 and lotes[p]:
                q, cad = lotes[p][0]
                tom = min(q, pend)
                pend -= tom
                lotes[p][0][0] -= tom
                if lotes[p][0][0] == 0:
                    lotes[p].popleft()
            vend = dem - pend
            ventas_hist[p].append(float(vend))

            # c) merma por vencimiento al cierre
            merma = 0
            while lotes[p] and lotes[p][0][1] <= t + 1:
                merma += lotes[p].popleft()[0]
            # (lotes no siempre llegan ordenados por fecha; limpiar el resto)
            vivos = deque()
            for q, cad in lotes[p]:
                if cad <= t + 1:
                    merma += q
                else:
                    vivos.append([q, cad])
            lotes[p] = vivos
            stock_fin = sum(q for q, _ in lotes[p])

            # d) decisión de pedido al cierre del día
            pedido, info = 0, None
            hay_pedido_en_camino = len(pipeline[p]) > 0
            if politica in ("P0", "P0x"):
                err_conteo = ERROR_CONTEO_MANUAL if politica == "P0" else 0.0
                cada = (0,) if vida is None else (0, 3)   # lunes / lunes y jueves
                if f.weekday() in cada and not hay_pedido_en_camino:
                    percibido = max(0, round(stock_fin * (1 + rng_conteo.normal(0, err_conteo) if err_conteo else 1)))
                    revision = 7 if vida is None else 3.5
                    nivel = prom_train[p] * (revision + lt) * MARGEN_DUENO
                    if vida is not None:
                        nivel = min(nivel, prom_train[p] * (vida - 1))
                    pedido = max(0, round(nivel - percibido))
                    info = dict(stock_leido=percibido, pronostico_7d=round(prom_train[p] * 7, 1),
                                demanda_diaria=round(prom_train[p], 2), punto_reorden=None,
                                stock_objetivo=round(nivel, 1))
            else:
                if politica == "P1":
                    dd = float(np.mean(ventas_hist[p][-28:]))
                    sd7 = sd_ma[p]
                elif politica == "P3":
                    # misma serie que vería la app: ventas registradas (si hubo
                    # faltante, lo que no se vendió no queda registrado)
                    dem7, sd7 = motor_nuevo(ventas_hist[p], len(ventas_hist[p]) - 1, modelo_v2)
                    dd = dem7 / HORIZONTE
                else:
                    serie = [{"fecha": FECHAS_ISO[i], "demanda": v}
                             for i, v in enumerate(ventas_hist[p])]
                    row = next_features(serie)
                    x = np.array([[row[c] for c in COLUMNAS]])
                    dd = max(0.0, float(modelos[p].predict(x)[0])) / HORIZONTE
                    sd7 = sd_rf[p]
                ss = Z_SERVICIO * sd7 * np.sqrt(lt / HORIZONTE) if usa_stock_seguridad(vida) else 0.0
                D = dias_cobertura(vida, lt)
                rop = dd * lt + ss
                objetivo = dd * D + ss
                if stock_fin <= rop and not hay_pedido_en_camino:
                    pedido = max(0, round(objetivo - stock_fin))
                info = dict(stock_leido=stock_fin, pronostico_7d=round(dd * 7, 1),
                            demanda_diaria=round(dd, 2), punto_reorden=round(rop, 1),
                            stock_objetivo=round(objetivo, 1))
            if pedido > 0:
                pipeline[p].append((t + lt, pedido))
                k["pedidos"] += 1
                if detalle:
                    pedidos_log.append({"politica": politica, "fecha": FECHAS_ISO[t],
                                        "producto": nombre, **info, "cantidad": pedido,
                                        "llega": FECHAS_ISO[t + lt] if t + lt < DIAS else "fuera del periodo"})

            # e) acumulados
            k["demanda"] += dem
            k["vendidas"] += vend
            k["perdidas"] += pend
            k["ingresos"] += vend * precio
            k["margen"] += vend * (precio - costo)
            k["venta_perdida"] += pend * precio
            k["margen_perdido"] += pend * (precio - costo)
            k["merma_unid"] += merma
            k["merma_costo"] += merma * costo
            k["inv_costo_dias"] += stock_fin * costo
            k["mantener"] += stock_fin * costo * tasa_dia
            k["dias_quiebre"] += 1 if pend > 0 else 0
            if detalle:
                diario.append({"politica": politica, "fecha": FECHAS_ISO[t], "producto": nombre,
                               "stock_inicio": stock_ini, "llegada": llegada, "demanda": dem,
                               "vendidas": vend, "perdidas": pend, "merma": merma,
                               "stock_cierre": stock_fin, "pedido": pedido})

    k["costo_pedidos"] = k["pedidos"] * COSTO_PEDIDO
    k["utilidad"] = k["margen"] - k["merma_costo"] - k["mantener"] - k["costo_pedidos"]
    k["nivel_servicio"] = k["vendidas"] / k["demanda"] * 100
    k["pct_dias_quiebre"] = k["dias_quiebre"] / (P * DIAS_TEST) * 100
    k["inv_promedio"] = k["inv_costo_dias"] / DIAS_TEST
    return k, diario, pedidos_log


# --------------------------------------------------------------------------
# 4. Réplica completa
# --------------------------------------------------------------------------
def replica(semilla, detalle=False):
    rng = np.random.default_rng(semilla)
    demanda, tendencias = generar_demanda(rng)
    modelo_v2 = _cargar_v2()
    modelos, sd_rf, sd_ma, prom_train, ev = entrenar_y_evaluar(demanda, modelo_v2)

    pron = {}
    for col in ("rf", "rf_con_fuga", "rf_sin_mes", "ingenuo", "prom_movil_28", "dueno", "motor_nuevo"):
        pron[col] = metricas(ev["real"], ev[col], ev["producto"].values)

    kpis, diarios, pedidos = {}, [], []
    for pol in POLITICAS:
        # mismo flujo de error de conteo en cada réplica
        k, dia, ped = simular(pol, demanda, modelos, sd_rf, sd_ma, prom_train,
                              np.random.default_rng(semilla + 10_000), detalle, modelo_v2)
        kpis[pol] = k
        diarios += dia
        pedidos += ped

    out = {"semilla": semilla, "pronostico": pron, "kpis": kpis}
    if detalle:
        out["detalle"] = {
            "demanda": demanda.tolist(),
            "tendencias": tendencias,
            "sd_rf": sd_rf.tolist(),
            "sd_ma": sd_ma.tolist(),
            "evaluacion": ev.to_dict("records"),
            "diario": diarios,
            "pedidos": pedidos,
        }
    return out


def _ic95(x):
    x = np.asarray(x, float)
    m = float(x.mean())
    if len(x) < 2:
        return {"media": m, "ic_bajo": m, "ic_alto": m}
    from scipy import stats  # noqa: WPS433 (scipy viene con scikit-learn)
    h = float(stats.t.ppf(0.975, len(x) - 1) * x.std(ddof=1) / np.sqrt(len(x)))
    return {"media": m, "ic_bajo": m - h, "ic_alto": m + h}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--replicas", type=int, default=30)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "resultados"))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    t0 = time.time()
    res = Parallel(n_jobs=-1, verbose=5)(
        delayed(replica)(s, detalle=(s == 0)) for s in range(args.replicas)
    )
    print(f"{args.replicas} réplicas en {time.time() - t0:.0f} s")

    # --- tablas por réplica
    filas_k, filas_p = [], []
    for r in res:
        for pol, k in r["kpis"].items():
            filas_k.append({"replica": r["semilla"], "politica": pol, **k})
        for mod, m in r["pronostico"].items():
            filas_p.append({"replica": r["semilla"], "modelo": mod, **m})
    dk = pd.DataFrame(filas_k)
    dp = pd.DataFrame(filas_p)
    dk.to_csv(os.path.join(args.out, "kpis_por_replica.csv"), index=False)
    dp.to_csv(os.path.join(args.out, "pronostico_por_replica.csv"), index=False)

    # --- resumen con IC 95 %
    resumen = {
        "supuestos": {
            "tienda": "Minimercado de barrio (Barranquilla), 15 productos de canasta básica",
            "inicio": FECHAS_ISO[0], "fin": FECHAS_ISO[-1], "dias": DIAS,
            "dias_train": DIAS_TRAIN, "dias_test": DIAS_TEST,
            "pct_train": PCT_TRAIN * 100, "pct_test": (1 - PCT_TRAIN) * 100,
            "inicio_test": FECHAS_ISO[DIAS_TRAIN],
            "horizonte": HORIZONTE, "replicas": args.replicas,
            "z_servicio": Z_SERVICIO, "error_conteo_manual": ERROR_CONTEO_MANUAL,
            "margen_dueno": MARGEN_DUENO, "costo_pedido": COSTO_PEDIDO,
            "tasa_mantener_mes": TASA_MANTENER_MES,
            "productos": [dict(zip(("nombre", "base", "precio", "costo", "lead_time", "vida_util"), p))
                          for p in PRODUCTOS],
        },
        "pronostico": {},
        "kpis": {},
        "diferencias": {},
    }
    for mod in dp["modelo"].unique():
        sub = dp[dp["modelo"] == mod]
        resumen["pronostico"][mod] = {c: _ic95(sub[c]) for c in
                                      ("MAE", "RMSE", "WAPE", "MAPE", "sesgo", "R2_global", "R2_por_producto")}
    cols = ["nivel_servicio", "pct_dias_quiebre", "perdidas", "venta_perdida", "margen_perdido",
            "merma_unid", "merma_costo", "inv_promedio", "mantener", "pedidos", "costo_pedidos",
            "margen", "ingresos", "utilidad", "demanda", "vendidas"]
    for pol in POLITICAS:
        sub = dk[dk["politica"] == pol]
        resumen["kpis"][pol] = {c: _ic95(sub[c]) for c in cols}
    piv = {pol: dk[dk["politica"] == pol].set_index("replica") for pol in POLITICAS}
    for a, b, nombre in (("P1", "P0", "lectura_inventario"), ("P2", "P1", "pronostico_ia"),
                         ("P2", "P0", "app_completa"), ("P1", "P0x", "lectura_vs_conteo_exacto"),
                         ("P3", "P2", "motor_nuevo_vs_rf"), ("P3", "P1", "motor_nuevo_vs_lectura"),
                         ("P3", "P0", "app_motor_nuevo")):
        resumen["diferencias"][nombre] = {
            c: {**_ic95(piv[a][c] - piv[b][c]),
                "pct_replicas_mejor": float(np.mean((piv[a][c] - piv[b][c]) > 0) * 100)}
            for c in cols
        }

    det = res[0]["detalle"]
    with open(os.path.join(args.out, "resumen.json"), "w", encoding="utf-8") as fh:
        json.dump(resumen, fh, ensure_ascii=False, indent=2)
    with open(os.path.join(args.out, "detalle_replica0.json"), "w", encoding="utf-8") as fh:
        json.dump({k: v for k, v in det.items() if k not in ("diario", "pedidos", "evaluacion")},
                  fh, ensure_ascii=False)
    pd.DataFrame(det["diario"]).to_csv(os.path.join(args.out, "bitacora_diaria_replica0.csv"), index=False)
    pd.DataFrame(det["pedidos"]).to_csv(os.path.join(args.out, "pedidos_replica0.csv"), index=False)
    ev = pd.DataFrame(det["evaluacion"])
    ev["producto"] = ev["producto"].map(lambda i: PRODUCTOS[i][0])
    ev["fecha_origen"] = ev["origen"].map(lambda i: FECHAS_ISO[i])
    ev.to_csv(os.path.join(args.out, "pronostico_test_replica0.csv"), index=False)

    # --- consola
    print("\nPRONÓSTICO (test 20 %, horizonte 7 d) — media de réplicas")
    for mod, m in resumen["pronostico"].items():
        print(f"  {mod:15s} WAPE {m['WAPE']['media']:5.1f} %  MAPE {m['MAPE']['media']:5.1f} %  "
              f"MAE {m['MAE']['media']:5.2f}  RMSE {m['RMSE']['media']:5.2f}  "
              f"R2g {m['R2_global']['media']:.3f}  R2p {m['R2_por_producto']['media']:.3f}  "
              f"sesgo {m['sesgo']['media']:+.1f} %")
    print("\nINVENTARIO (73 días de prueba)")
    for pol in POLITICAS:
        k = resumen["kpis"][pol]
        print(f"  {pol} servicio {k['nivel_servicio']['media']:5.1f} %  quiebre {k['pct_dias_quiebre']['media']:5.1f} %  "
              f"vta perdida ${k['venta_perdida']['media']:,.0f}  merma ${k['merma_costo']['media']:,.0f}  "
              f"inv ${k['inv_promedio']['media']:,.0f}  pedidos {k['pedidos']['media']:.0f}  "
              f"utilidad ${k['utilidad']['media']:,.0f}")
    for n, d in resumen["diferencias"].items():
        u = d["utilidad"]
        print(f"  Δ {n:20s} utilidad ${u['media']:,.0f} [{u['ic_bajo']:,.0f}; {u['ic_alto']:,.0f}] "
              f"mejor en {u['pct_replicas_mejor']:.0f} % de réplicas")


if __name__ == "__main__":
    main()
