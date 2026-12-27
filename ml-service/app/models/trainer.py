"""Reporte fuera de línea: qué método elegiría el motor para cada producto.

Ya no hay un modelo global que entrenar: el predictor elige y entrena por
producto en cada consulta (app/models/seleccion.py). Este script corre esa
misma selección sobre un CSV de ventas y muestra, por producto, el método
elegido, su error medido y el pronóstico.

La versión anterior juntaba las ventas de todos los productos en una sola
serie y entrenaba un Random Forest con la demanda total de la tienda, que
luego se aplicaba a cada producto: escala equivocada.

Uso:
    python -m app.models.trainer --data data/raw/ventas.csv [--horizonte 7] [--sin-rf]

El CSV debe tener las columnas: fecha,producto_id,cantidad
"""

import argparse
from datetime import date

import numpy as np
import pandas as pd

from .features import build_daily_series
from . import seleccion


def reporte(ventas_df, horizonte=7, usar_rf=True, hasta=None):
    filas = []
    for producto, df in ventas_df.groupby("producto_id"):
        hist = [{"fecha": str(f)[:10], "cantidad": float(c)} for f, c in zip(df["fecha"], df["cantidad"])]
        fin = hasta or max(date.fromisoformat(h["fecha"]) for h in hist)
        serie = build_daily_series(hist, hasta=fin)
        d = np.array([s["demanda"] for s in serie], dtype=float)
        try:
            r = seleccion.pronosticar(d, date.fromisoformat(serie[-1]["fecha"]), horizonte, usar_rf=usar_rf)
            filas.append({"producto_id": producto, "metodo": r["metodo"], "wape_backtest": round(r["wape"], 3),
                          "confianza": seleccion.confianza_desde_error(r["wape"], r["origenes"]),
                          f"demanda_{horizonte}d": round(r["demanda"], 1)})
        except ValueError as err:
            filas.append({"producto_id": producto, "metodo": "historial_corto", "detalle": str(err)})
    return pd.DataFrame(filas)


def main():
    parser = argparse.ArgumentParser(description="Reporte de selección de método por producto")
    parser.add_argument("--data", required=True, help="Ruta al CSV de ventas")
    parser.add_argument("--horizonte", type=int, default=7, help="Días a predecir")
    parser.add_argument("--sin-rf", action="store_true", help="No probar Random Forest (más rápido)")
    args = parser.parse_args()

    df = pd.read_csv(args.data, parse_dates=["fecha"])
    print(reporte(df, args.horizonte, usar_rf=not args.sin_rf).to_string(index=False))


if __name__ == "__main__":
    main()
