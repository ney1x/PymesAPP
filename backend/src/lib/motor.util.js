// Consultas al motor de predicción, que recibe un producto por llamada.

// Tienda con la que el motor conoce a un producto. Tiene que ser la misma con la
// que iaSync registra sus ventas (la sede, o la PYME si no tiene): con otra, el
// motor responde "sin datos".
const tiendaDe = (producto) => String(producto.sedeId ?? producto.pymeId);

const LIMITE = 8;

// Aplica `fn` a cada elemento, hasta `limite` a la vez, y devuelve los resultados
// en el mismo orden. Si uno falla, no empieza los que faltan.
const enParalelo = async (elementos, fn, limite = LIMITE) => {
  const resultados = new Array(elementos.length);
  let siguiente = 0;
  const trabajar = async () => {
    while (siguiente < elementos.length) {
      const i = siguiente++;
      try {
        resultados[i] = await fn(elementos[i]);
      } catch (err) {
        siguiente = elementos.length;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, elementos.length) }, trabajar));
  return resultados;
};

module.exports = { tiendaDe, enParalelo };
