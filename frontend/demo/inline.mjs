/*
 * Junta el build del demo (dist-demo/) en un único HTML autocontenido:
 * JS, CSS y fuentes Inter embebidos. Ese archivo se abre con doble clic en
 * cualquier navegador moderno, sin servidor ni internet.
 *
 *   node demo/inline.mjs [ruta-de-salida.html]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const frontend = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(frontend, 'dist-demo');
const salida = path.resolve(process.argv[2] || path.join(dist, 'PymesAPP-demo.html'));

let html = fs.readFileSync(path.join(dist, 'demo', 'index.html'), 'utf8');

const leerAsset = (href) => fs.readFileSync(path.join(dist, 'demo', href));

html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_m, href) => {
  let css = leerAsset(href).toString('utf8');
  css = css.replace(/url\((['"]?)\/fonts\/([^'")]+)\1\)/g, (_u, _q, archivo) => {
    const data = fs.readFileSync(path.join(frontend, 'public', 'fonts', archivo)).toString('base64');
    return `url(data:font/woff2;base64,${data})`;
  });
  return `<style>\n${css}\n</style>`;
});

html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_m, src) => {
  const js = leerAsset(src).toString('utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">\n${js}\n</script>`;
});

if (/src="\.\.\/assets|href="\.\.\/assets/.test(html)) throw new Error('Quedó un asset sin embeber');

fs.writeFileSync(salida, html);
console.log(`Prototipo: ${salida} (${(fs.statSync(salida).size / 1024 / 1024).toFixed(2)} MB)`);
