// Los vectores llegan normalizados, así que el producto punto es la similitud coseno.
function coseno(a, b) {
  if (a.length !== b.length) throw new Error(`Vectores de distinta dimensión: ${a.length} y ${b.length}`);
  let suma = 0;
  for (let i = 0; i < a.length; i += 1) suma += a[i] * b[i];
  return suma;
}

/** Los `cantidad` fragmentos más parecidos que llegan al umbral, de mayor a menor. */
function masParecidos(consulta, fragmentos, { cantidad, umbral }) {
  return fragmentos
    .map(({ vector, ...resto }) => ({ ...resto, puntaje: coseno(consulta, vector) }))
    .filter((f) => f.puntaje >= umbral)
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, cantidad);
}

module.exports = { masParecidos };
