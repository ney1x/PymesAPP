"""Pruebas del motor de predicción sin base de datos.

Se reemplaza `db.repository` (paquete vendorizado que habla con MySQL) por un
módulo falso con ventas en memoria.

Uso (desde ml-service/):  .venv\\Scripts\\python tests\\test_predictor.py   (también corre con pytest)
"""

import os
import sys
import types
from datetime import date, timedelta

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

HOY = date(2026, 11, 23)
VENTAS = {}

repo = types.ModuleType("db.repository")
repo.fetch_ventas = lambda item, store, dias: [
    {"fecha": f, "unidades": float(u)} for f, u in VENTAS.get(item, [])
][-dias:]
repo.fetch_producto = lambda item: {"cat_id": "Granos"}
repo.fetch_bodega = lambda store: {"state_id": "ATL"}
repo.fetch_precios = lambda *a: []
db = types.ModuleType("db")
db.repository = repo
sys.modules.setdefault("db", db)
sys.modules.setdefault("db.repository", repo)

from app.services import predictor as P  # noqa: E402
from app.models import seleccion  # noqa: E402
from app.models.features import build_daily_series  # noqa: E402


def _cargar(item, diarias):
    """diarias: unidades por día, el último elemento es HOY."""
    n = len(diarias)
    VENTAS[item] = [(HOY - timedelta(days=n - 1 - k), u) for k, u in enumerate(diarias) if u > 0]


def test_producto_estable_cerca_de_la_demanda_real():
    rng = np.random.default_rng(0)
    _cargar("arroz", rng.poisson(9, 150))
    r = P.predictor.predict("arroz", "1", 7, hoy=HOY)
    assert r["metodo"].startswith("auto_")
    assert 50 <= r["demandaPredicha"] <= 76          # real: 63
    assert 0.1 <= r["nivelConfianza"] <= 0.95


def test_producto_que_se_dejo_de_vender_no_se_sobreestima():
    rng = np.random.default_rng(1)
    diarias = list(rng.poisson(6, 120)) + [0] * 30    # lleva 30 días sin venderse
    _cargar("descontinuado", diarias)
    r = P.predictor.predict("descontinuado", "1", 7, hoy=HOY)
    assert r["demandaPredicha"] <= 5


def test_venta_intermitente_promedia_por_dia_calendario():
    diarias = [4 if k % 4 == 0 else 0 for k in range(120)]   # 4 cada 4 días = 1/día
    _cargar("intermitente", diarias)
    r = P.predictor.predict("intermitente", "1", 7, hoy=HOY)
    assert 4 <= r["demandaPredicha"] <= 10            # antes daba 28 (4 x 7)


def test_historial_corto_usa_heuristica_en_dias_calendario():
    _cargar("nuevo", [2, 0, 2, 0, 2, 0, 2, 0, 2, 0])
    r = P.predictor.predict("nuevo", "1", 7, hoy=HOY)
    assert r["metodo"] == "heuristica"
    assert r["demandaPredicha"] == 7                  # 10 unidades en 10 días


def test_sin_ventas():
    r = P.predictor.predict("inexistente", "1", 7, hoy=HOY)
    assert r == {"demandaPredicha": 0, "nivelConfianza": 0.0, "metodo": "sin_datos"}


def test_serie_se_extiende_con_ceros_hasta_hoy():
    serie = build_daily_series([{"fecha": "2026-11-20", "cantidad": 3}], hasta=HOY)
    assert [s["demanda"] for s in serie] == [3, 0, 0, 0]


def test_elige_un_metodo_valido_con_y_sin_rf():
    rng = np.random.default_rng(2)
    d = rng.poisson(5, 140).astype(float)
    for usar_rf in (True, False):
        r = seleccion.pronosticar(d, date(2026, 6, 1), 7, usar_rf=usar_rf)
        assert r["metodo"] in seleccion.ORDEN
        assert 20 <= r["demanda"] <= 50                   # real: 35


def test_historial_corto_para_seleccion_levanta_error():
    try:
        seleccion.pronosticar(np.ones(30), date(2026, 6, 1), 7)
    except ValueError:
        return
    raise AssertionError("debió levantar ValueError")


if __name__ == "__main__":
    pruebas = [(k, v) for k, v in dict(globals()).items() if k.startswith("test_")]
    for nombre, fn in pruebas:
        fn()
        print("ok ", nombre)
    print(f"{len(pruebas)} pruebas pasaron")
