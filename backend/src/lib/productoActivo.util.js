// Eliminar un producto que ya se vendió lo deja INACTIVO: sus ventas siguen en los
// reportes, pero para trabajar es como si no existiera. ACTIVO es la condición para
// las listas de trabajo; las sumas de ventas no la llevan.
const ACTIVO = { estado: 'ACTIVO' };
const esInactivo = (producto) => producto?.estado === 'INACTIVO';

module.exports = { ACTIVO, esInactivo };
