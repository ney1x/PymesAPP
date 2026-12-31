# Bitácora

Qué se cambió, por qué y cómo se probó. Un archivo por rama, dentro del mismo commit o PR que el cambio.

## Cómo se trabaja

1. Rama desde `main`: `fix/…`, `feat/…`, `docs/…`.
2. Prueba que falla, cambio, prueba que pasa.
3. Entrada `AAAA-MM-DD-tema.md` con las secciones de abajo y su fila en el índice.
4. Commit, push y PR hacia `main`.

El repositorio es público: aquí no van contraseñas, tokens, datos de clientes ni información de otros proyectos.

## Secciones de cada entrada

- **Problema**: qué fallaba y cómo se vio.
- **Causa**: por qué pasaba.
- **Qué se tocó**: archivos y cambio en cada uno.
- **Por qué así**: decisiones y alternativas descartadas.
- **Pruebas**: qué se ejecutó y qué resultado dio, incluidos los fallos.
- **Pendiente**: lo que queda fuera.

## Índice

| Fecha | Rama | Entrada |
|---|---|---|
| 2026-12-31 | `fix/seed-historial-motor` | [Predicciones vacías con los datos de demo](2026-12-31-seed-historial-motor.md) |
| 2026-12-31 | `fix/registro-rol` | [El registro permitía elegir el rol](2026-12-31-registro-rol.md) |
| 2026-12-31 | `fix/granel-conversiones` | [Cálculos de granel que mezclaban gramos con libras](2026-12-31-granel-conversiones.md) |
| 2026-12-31 | `fix/eliminar-producto-con-ventas` | [Eliminar un producto borraba sus ventas](2026-12-31-eliminar-producto-con-ventas.md) |
