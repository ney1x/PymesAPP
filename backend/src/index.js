const app = require('./app');
const { port, nodeEnv } = require('./config/env');
const { reasignarHistorial } = require('./lib/motorHistorial');
const { obtenerIndexador } = require('./lib/rag/indexador');
const { programarPurga } = require('./services/preguntas.service');

let server;

process.on('SIGTERM', () => {
  if (!server) process.exit(0);
  server.close(() => process.exit(0));
});

// Antes de aceptar ventas, para que ninguna entre a mitad de la reasignación. Si
// falla, la API abre igual: se reintenta en el próximo arranque.
reasignarHistorial()
  .catch((err) => console.error('[motor] No se pudo reasignar el historial:', err.message))
  .finally(() => {
    server = app.listen(port, () => {
      console.log(`[backend] API escuchando en http://localhost:${port} (${nodeEnv})`);
      programarPurga();
      // Indexar es auxiliar: una configuración inválida no debe tumbar la API.
      try {
        obtenerIndexador().arrancar();
      } catch (err) {
        console.error('[rag] Indexador desactivado:', err.message);
      }
    });
  });
