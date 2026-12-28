// La demo no tiene SQL: suma las ventas en memoria.
module.exports = require('../../../backend/src/lib/ventasAgregadas.memoria')(require('./prisma'));
