// Copia el prototipo ya compilado (frontend/dist-demo) dentro de la app de
// escritorio. Antes hay que correr `npm run build:demo` en frontend/.
const fs = require('fs');
const path = require('path');

const origen = path.join(__dirname, '..', 'frontend', 'dist-demo', 'PymesAPP-demo.html');
const destino = path.join(__dirname, 'app');

if (!fs.existsSync(origen)) {
  console.error(`No existe ${origen}. Corre primero: cd frontend && npm run build:demo`);
  process.exit(1);
}
fs.mkdirSync(destino, { recursive: true });
fs.copyFileSync(origen, path.join(destino, 'index.html'));
fs.copyFileSync(path.join(__dirname, 'build', 'icon.png'), path.join(destino, 'icon.png'));
console.log('Prototipo copiado a desktop/app/index.html');
