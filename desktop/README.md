# PymesAPP para Windows (modo demo)

Empaqueta el prototipo portable (`frontend/demo`) como aplicación de
escritorio con Electron: instalador `.exe` y versión portable.

```bash
cd frontend && npm run build:demo     # genera el HTML del prototipo
cd ../desktop && npm install
npm run dist                          # -> desktop/release/
```

- `PymesAPP-Instalador-1.0.0.exe`: instala con acceso directo en escritorio y menú inicio.
- `PymesAPP-Portable-1.0.0.exe`: se ejecuta sin instalar (USB).
- `npm start` abre la app sin empaquetar.

Los `.exe` no están firmados: Windows SmartScreen muestra "Windows protegió
su PC" → **Más información** → **Ejecutar de todas formas**.

Si `npm run dist` falla con *Cannot create symbolic link* (winCodeSign), es
porque Windows no deja crear symlinks sin modo desarrollador: activa el Modo
de desarrollador de Windows o extrae a mano
`%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\*.7z` en
`winCodeSign-2.6.0` (los dos errores son de archivos de macOS, no afectan).
