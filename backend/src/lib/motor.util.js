// Consultas al motor de predicción, que recibe un producto por llamada.

// Con qué nombre conoce el motor a un producto y a su tienda (la sede, o la PYME
// si no tiene). iaSync guarda las ventas con estas claves y las consultas usan las
// mismas: con otras, el motor responde "sin datos".
// El código de barras no sirve de clave: varios negocios venden el mismo. El número
// de la sede tampoco: puede coincidir con el de otra PYME.
const claveMotor = ({ id, pymeId, sedeId }) => ({
  itemId: `producto-${id}`,
  storeId: sedeId ? `pyme-${pymeId}-sede-${sedeId}` : `pyme-${pymeId}`,
});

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

module.exports = { claveMotor, enParalelo };
