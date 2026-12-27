/*
 * Build del prototipo portable (modo demo): `npm run build:demo`.
 *
 * Empaqueta el frontend real + el backend real (rutas y servicios de
 * ../backend/src) para que corran juntos en el navegador, con una base de
 * datos en memoria en lugar de MySQL. demo/inline.mjs junta todo en un solo
 * HTML que se abre con doble clic, sin servidor ni internet.
 * No toca el build normal (vite.config.js).
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
const { shimPara } = require('./demo/aliases.cjs');
const dir = path.dirname(fileURLToPath(import.meta.url));
const demoDir = path.join(dir, 'demo');
const backendSrc = path.join(dir, '..', 'backend', 'src');
const posix = (p) => p.split(path.sep).join('/');

function modoDemo() {
  return {
    name: 'pymesapp-modo-demo',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer) return null;
      const imp = posix(importer);
      if (source === './client' && imp.endsWith('/src/api/index.js')) {
        return path.join(demoDir, 'client.mjs');
      }
      if (source === 'react-router-dom' && imp.endsWith('/src/App.jsx')) {
        return path.join(demoDir, 'router-shim.mjs');
      }
      const desdeBackend = imp.includes('/backend/src/') || imp.includes('/frontend/demo/');
      if (!desdeBackend) return null;
      const directo = shimPara(source, null);
      if (directo) return directo;
      if (source.startsWith('.')) {
        const resuelto = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resuelto) return shimPara(source, resuelto.id) || resuelto.id;
      }
      return null;
    },
  };
}

export default defineConfig({
  root: dir,
  base: './',
  plugins: [modoDemo(), react()],
  define: {
    __dirname: JSON.stringify('/'),
  },
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 5000,
    modulePreload: false,
    commonjsOptions: {
      include: [/node_modules/, /backend[\\/]src/, /frontend[\\/]demo/],
      transformMixedEsModules: true,
      requireReturnsDefault: 'auto',
    },
    rollupOptions: {
      input: path.join(demoDir, 'index.html'),
      output: { inlineDynamicImports: true },
    },
  },
  server: { fs: { allow: [dir, backendSrc] } },
});
