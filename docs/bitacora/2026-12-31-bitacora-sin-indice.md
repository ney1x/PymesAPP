# Bitácora sin índice

Rama: `docs/bitacora-sin-indice`

## Problema

Con varias ramas abiertas a la vez, cada una agregaría su fila en el mismo lugar del índice de `docs/bitacora/README.md`, y al fusionarlas habría conflictos.

## Qué se tocó

- `docs/bitacora/README.md`: se quitan el índice y el paso que pedía actualizarlo.

## Por qué así

El nombre de cada archivo empieza por la fecha, así que la carpeta ya sale ordenada. La rama está escrita dentro de cada entrada.

## Pruebas

Solo cambia documentación: se revisó el resultado, sin ejecutar pruebas de código.
