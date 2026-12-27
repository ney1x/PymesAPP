"""Servicio de predicción de demanda.

Flujo:
1. Se arma la serie diaria completa del producto (días sin venta = 0) hasta
   hoy. Antes la serie terminaba en la última venta y los productos que
   llevaban días sin venderse se sobreestimaban.
2. Selección automática (app/models/seleccion.py): para este producto se
   prueban varios métodos sobre sus últimas semanas (promedios móviles,
   suavizado exponencial, método para venta intermitente, Store Sales V2 y
   Random Forest) y se usa el que menos se equivocó. La confianza sale de ese
   error medido, no de un valor fijo.
3. Con historial corto para elegir: promedio diario en días calendario.

Opcionales por variable de entorno (apagados por defecto porque en la
evaluación no superan al flujo de arriba; ver evaluacion/comparar_motores.py):
- PFS_DOS_ETAPAS_ACTIVO=true   modelo PFS dos etapas como primer paso.
- MOTOR_M5_ACTIVO=true         motor LightGBM vendorizado (esquema M5/Walmart).

Nunca bloquea el flujo del backend: cualquier error de un paso cae al
siguiente.
"""

import os
from datetime import date, timedelta

import lightgbm as lgb
import numpy as np

from db import repository as ia_repository

from app.models.features import build_daily_series
from app.models import features_v2, seleccion

MODEL_PATH_V2 = os.getenv("MODEL_PATH_V2", "app/models/modelo_lgb_v2.txt")
MODEL_PATH_PFS_CLF = os.getenv("MODEL_PATH_PFS_CLF", "app/models/modelo_clasificador_pfs.txt")
MODEL_PATH_PFS_REG = os.getenv("MODEL_PATH_PFS_REG", "app/models/modelo_regresor_pfs.txt")
MIN_VENTAS = int(os.getenv("MIN_VENTAS_PARA_ML", "5"))
UMBRAL_VENTAS_PFS = int(os.getenv("UMBRAL_VENTAS_PFS", "60"))
HORIZONTE = int(os.getenv("HORIZONTE_DIAS", "7"))
VENTANA_HEURISTICA = 28


def _flag(nombre, defecto):
    return os.getenv(nombre, defecto).lower() in ("1", "true", "yes")


# El motor PFS dos etapas se entrenó con el dataset ruso 1C (conteos semanales
# muy chicos) y subestima de forma sistemática en tiendas reales. Queda
# desactivado hasta reentrenarlo con historial real de PYMES.
PFS_DOS_ETAPAS_ACTIVO = _flag("PFS_DOS_ETAPAS_ACTIVO", "false")
# Motor vendorizado con esquema M5/Walmart (snap_CA, wm_yr_wk...): no aplica a
# PYMES sin reescribir su esquema; queda como opción explícita.
MOTOR_M5_ACTIVO = _flag("MOTOR_M5_ACTIVO", "false")
# Candidatos del selector. Store Sales V2 y RF solo ganan si en el backtest del
# producto superan al promedio móvil con margen (ver seleccion.MARGEN).
USAR_V2_EN_SELECCION = _flag("USAR_V2_EN_SELECCION", "true")
USAR_RF_EN_SELECCION = _flag("USAR_RF_EN_SELECCION", "false")
# fetch_ventas trae filas (días con venta), no días calendario.
HISTORIAL_FILAS = int(os.getenv("HISTORIAL_FILAS", "200"))


def heuristica(serie, horizonte=HORIZONTE):
    """Promedio diario de los últimos días *calendario* (incluye los días sin
    venta) multiplicado por el horizonte. La versión anterior dividía por el
    número de días con venta y sobreestimaba los productos que no se venden a
    diario."""
    if not serie:
        return {"demandaPredicha": 0, "nivelConfianza": 0.0, "metodo": "sin_datos"}
    ventana = [s["demanda"] for s in serie[-VENTANA_HEURISTICA:]]
    promedio_diario = sum(ventana) / len(ventana)
    confianza = min(0.5, 0.2 + len(serie) / 200)
    return {
        "demandaPredicha": round(promedio_diario * horizonte),
        "nivelConfianza": round(confianza, 2),
        "metodo": "heuristica",
    }


class Predictor:
    def __init__(self):
        self.modelo_v2 = self._cargar_booster(MODEL_PATH_V2)
        self.clasificador_pfs = self._cargar_booster(MODEL_PATH_PFS_CLF)
        self.regresor_pfs = self._cargar_booster(MODEL_PATH_PFS_REG)

    def _cargar_booster(self, path):
        if not os.path.exists(path):
            return None
        try:
            return lgb.Booster(model_file=path)
        except Exception as err:  # pragma: no cover
            print(f"[ml] No se pudo cargar el booster '{path}': {err}")
            return None

    def _obtener_categoria(self, item_id):
        try:
            producto = ia_repository.fetch_producto(item_id)
        except Exception as err:  # pragma: no cover
            print(f"[ml] No se pudo obtener producto '{item_id}': {err}")
            return None
        return producto.get("cat_id") if producto else None

    def _obtener_precio_actual(self, item_id, store_id, fecha_limite):
        try:
            precios = ia_repository.fetch_precios(item_id, store_id, fecha_limite)
        except Exception as err:  # pragma: no cover
            print(f"[ml] No se pudo obtener precios de '{item_id}/{store_id}': {err}")
            return np.nan, 0.0
        if not precios:
            return np.nan, 0.0
        if len(precios) == 1:
            return precios[-1]["sell_price"], 0.0
        return precios[-1]["sell_price"], precios[-1]["sell_price"] - precios[-2]["sell_price"]

    def _intentar_pfs(self, item_id, store_id, historical, categoria, horizonte_dias):
        if not (len(historical) >= UMBRAL_VENTAS_PFS and self.clasificador_pfs and self.regresor_pfs):
            raise ValueError("PFS no aplica")
        fecha_limite = date.fromisoformat(str(historical[-1]["fecha"])[:10])
        price, price_change = self._obtener_precio_actual(item_id, store_id, fecha_limite)
        demanda = features_v2.predecir_pfs_dos_etapas(
            self.clasificador_pfs, self.regresor_pfs, historical, item_id, store_id,
            horizonte_dias, categoria=categoria, price=price, price_change=price_change,
        )
        return {"demandaPredicha": round(demanda), "nivelConfianza": 0.5, "metodo": "ml_pfs_dos_etapas"}

    def _intentar_m5(self, item_id, store_id, horizonte_dias):
        from forecast.engine import forecast as ia_forecast  # paquete vendorizado, opcional

        predicciones = ia_forecast(item_id, store_id, dias=horizonte_dias)
        demanda = float(predicciones["prediction"].sum())
        return {"demandaPredicha": round(max(0, demanda)), "nivelConfianza": 0.5, "metodo": "ml_lightgbm_m5"}

    def predict(self, item_id: str, store_id: str, horizonte_dias: int = HORIZONTE, hoy: date = None):
        hoy = hoy or date.today()
        ventas = ia_repository.fetch_ventas(item_id, store_id, HISTORIAL_FILAS)
        historical = [{"fecha": v["fecha"].isoformat(), "cantidad": v["unidades"]} for v in ventas]
        if not historical:
            return {"demandaPredicha": 0, "nivelConfianza": 0.0, "metodo": "sin_datos"}

        ultima_venta = date.fromisoformat(historical[-1]["fecha"][:10])
        serie = build_daily_series(historical, hasta=max(hoy, ultima_venta))
        categoria = self._obtener_categoria(item_id)

        if PFS_DOS_ETAPAS_ACTIVO:
            try:
                return self._intentar_pfs(item_id, store_id, historical, categoria, horizonte_dias)
            except Exception as err:
                print(f"[ml] PFS no aplica para {item_id}/{store_id}: {err}")

        if MOTOR_M5_ACTIVO:
            try:
                return self._intentar_m5(item_id, store_id, horizonte_dias)
            except Exception as err:
                print(f"[ml] Motor M5 no aplica para {item_id}/{store_id}: {err}")

        if len(historical) >= MIN_VENTAS:
            try:
                bodega = ia_repository.fetch_bodega(store_id)
                state_id = bodega.get("state_id") if bodega else None
                d = np.array([s["demanda"] for s in serie], dtype=float)
                res = seleccion.pronosticar(
                    d, date.fromisoformat(serie[-1]["fecha"]), horizonte_dias,
                    modelo_v2=self.modelo_v2 if USAR_V2_EN_SELECCION else None,
                    categoria=categoria, store_id=store_id, state_id=state_id,
                    usar_rf=USAR_RF_EN_SELECCION,
                )
                return {
                    "demandaPredicha": round(res["demanda"]),
                    "nivelConfianza": seleccion.confianza_desde_error(res["wape"], res["origenes"]),
                    "metodo": f"auto_{res['metodo']}",
                    "errorBacktest": round(res["wape"], 3),
                }
            except ValueError as err:
                print(f"[ml] Selección no aplica para {item_id}/{store_id}: {err}")
            except Exception as err:  # no bloquear el flujo por errores inesperados
                print(f"[ml] Error inesperado en la selección: {err}")

        return heuristica(serie, horizonte_dias)


predictor = Predictor()
