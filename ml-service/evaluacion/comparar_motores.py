"""Compara los motores de predicción con la misma vara.

Horizonte 7 días, métrica WAPE (error absoluto total / venta total) y sesgo,
siempre pronosticando con datos anteriores al día de origen.

Conjuntos:
  1. Minimercado simulado (evaluar_tienda.py), 20 % final de cada réplica.
  2. Datos reales por producto y tienda: Predict Future Sales (Kaggle, Rusia),
     último año, 20 % final. Dos grupos: alta rotación (>= 150 días con
     venta en el año) y rotación media (40 a 149 días).

Motores:
  antes_heuristica   predictor.heuristica tal como estaba (divide por filas
                     de venta, no por días)
  antes_v2           Store Sales V2 tal como estaba (serie armada solo con
                     días con venta, sin los días sin venta del final)
  <candidato>        cada método del selector, con la serie diaria completa
  selector           el método que elige seleccion.pronosticar por producto

Uso (desde ml-service/):
    .venv\\Scripts\\python evaluacion\\comparar_motores.py --replicas 3 --series 60
"""

import argparse
import json
import os
import sys
import time
from datetime import date

import lightgbm as lgb
import numpy as np
import pandas as pd
from joblib import Parallel, delayed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "evaluacion"))

from app.models import features_v2, seleccion  # noqa: E402

H = 7
MODELO_V2 = os.path.join(ROOT, "app", "models", "modelo_lgb_v2.txt")


def _antes_heuristica(filas):
    total = sum(int(v["cantidad"]) for v in filas)
    return total / max(1, len(filas)) * H


def evaluar_serie(d, fechas, origenes, usar_rf):
    v2 = lgb.Booster(model_file=MODELO_V2)
    out = []
    for i in origenes:
        real = float(d[i:i + H].sum())
        filas = [{"fecha": fechas[j], "cantidad": float(d[j])} for j in range(i) if d[j] > 0][-200:]
        if not filas:
            continue
        r = {"real": real, "antes_heuristica": _antes_heuristica(filas)}
        try:
            r["antes_v2"] = features_v2.predecir_store_sales_v2(v2, filas, None, "1", None, H)
        except Exception:
            r["antes_v2"] = np.nan
        try:
            res = seleccion.pronosticar(d[:i], date.fromisoformat(fechas[i - 1]), H, modelo_v2=v2,
                                        store_id="1", usar_rf=usar_rf)
            r.update(res["pronosticos"])
            r["selector"] = res["demanda"]
            r["selector_sin_margen"] = res["pronosticos"][res["ranking"][0][0]]
            r["elegido"] = res["metodo"]
        except ValueError:
            continue
        out.append(r)
    return out


def resumen(df, nombre):
    cols = [c for c in df.columns if c not in ("real", "elegido", "serie")]
    filas = []
    for c in cols:
        ok = df[c].notna()
        e = df.loc[ok, c] - df.loc[ok, "real"]
        filas.append({"motor": c, "WAPE": e.abs().sum() / df.loc[ok, "real"].sum() * 100,
                      "sesgo": e.sum() / df.loc[ok, "real"].sum() * 100})
    t = pd.DataFrame(filas).sort_values("WAPE")
    print(f"\n== {nombre}: {df['serie'].nunique()} series, {len(df)} pronósticos, venta media 7 d = {df.real.mean():.1f}")
    for _, f in t.iterrows():
        print(f"  {f.motor:22s} WAPE {f.WAPE:6.1f} %   sesgo {f.sesgo:+7.1f} %")
    print("  métodos elegidos:", df["elegido"].value_counts(normalize=True).round(2).to_dict())
    return {"series": int(df["serie"].nunique()), "pronosticos": int(len(df)),
            "venta_media_7d": float(df.real.mean()),
            "motores": t.to_dict("records"),
            "elegidos": df["elegido"].value_counts(normalize=True).to_dict()}


def correr(series, fechas, origenes, usar_rf, nombre):
    res = Parallel(n_jobs=-1)(delayed(evaluar_serie)(d, fechas, origenes, usar_rf) for d in series)
    filas = [dict(r, serie=s) for s, lst in enumerate(res) for r in lst]
    return resumen(pd.DataFrame(filas), nombre)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--replicas", type=int, default=3)
    ap.add_argument("--series", type=int, default=60)
    ap.add_argument("--sin-rf", action="store_true")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "resultados", "comparar_motores.json"))
    args = ap.parse_args()
    usar_rf = not args.sin_rf
    t0 = time.time()
    salida = {}

    # 1. minimercado simulado
    import evaluar_tienda as et
    series = []
    for s in range(args.replicas):
        dem, _ = et.generar_demanda(np.random.default_rng(s))
        series += [dem[p] for p in range(len(et.PRODUCTOS))]
    orig = list(range(et.DIAS_TRAIN, et.DIAS - H + 1, 2))
    salida["minimercado_simulado"] = correr(series, et.FECHAS_ISO, orig, usar_rf,
                                            f"Minimercado simulado ({args.replicas} réplicas)")
    print(f"  [{time.time() - t0:.0f} s]")

    # 2. datos reales por producto
    ruta = os.path.join(ROOT, "data", "predict-future-sales", "sales_train.csv")
    pfs = pd.read_csv(ruta, usecols=["date", "shop_id", "item_id", "item_cnt_day"])
    pfs["date"] = pd.to_datetime(pfs["date"], format="%d.%m.%Y")
    fin = pfs["date"].max()
    ini = fin - pd.Timedelta(days=364)
    pfs = pfs[pfs["date"] >= ini]
    dias = pd.date_range(ini, fin)
    fechas = [x.date().isoformat() for x in dias]
    activos = pfs.groupby(["shop_id", "item_id"])["date"].nunique()
    rng = np.random.default_rng(1)
    grupos = {
        "real_alta_rotacion": ("Real · alta rotación (>= 150 días con venta)", activos[activos >= 150].index),
        "real_rotacion_media": ("Real · rotación media (40 a 149 días con venta)",
                                activos[(activos >= 40) & (activos < 150)].index),
    }
    pfs = pfs.set_index(["shop_id", "item_id"]).sort_index()
    for clave, (nombre, idx) in grupos.items():
        pick = [idx[k] for k in rng.choice(len(idx), size=min(args.series, len(idx)), replace=False)]
        series = []
        for key in pick:
            x = pfs.loc[key].groupby("date")["item_cnt_day"].sum()
            series.append(x.reindex(dias, fill_value=0).clip(lower=0).values.astype(float))
        n = len(dias)
        orig = list(range(int(n * 0.8), n - H + 1, 3))
        salida[clave] = correr(series, fechas, orig, usar_rf, nombre)
        print(f"  [{time.time() - t0:.0f} s]")

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(salida, fh, ensure_ascii=False, indent=2)
    print(f"\nGuardado en {args.out}")


if __name__ == "__main__":
    main()
