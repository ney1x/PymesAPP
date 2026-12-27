# PymesAPP para Android (modo demo)

APK mínimo: una `WebView` que abre el prototipo portable (`frontend/demo`)
desde `assets/`. Sin Gradle ni Android Studio.

```bash
cd frontend && npm run build:demo
node android/build-apk.mjs            # -> android/out/PymesAPP.apk
```

Requisitos: JDK 17+ en el PATH y el Android SDK de línea de comandos con:

```bash
sdkmanager "platforms;android-34" "build-tools;34.0.0"
```

El script busca el SDK en `ANDROID_HOME` o en `%LOCALAPPDATA%\Android\Sdk`.
Firma con una llave de demo en `~/.android/pymesapp-demo.jks` (se crea sola).

Para instalar en el celular: pasar el `.apk`, abrirlo y permitir
"Instalar apps desconocidas" para el explorador de archivos o el navegador.

## Funciones nativas

La WebView sola no hace todo lo que usa la app; `MainActivity` lo completa:

- **Cámara** (escáner de códigos): pide el permiso `CAMERA` la primera vez (`NavegadorChrome`).
- **Elegir archivos** (importar productos desde Excel/CSV): abre el selector de Android (`NavegadorChrome`).
- **Descargar** (plantilla y exportación Excel/CSV): `frontend/demo/android-puente.js` pasa el archivo por
  `window.PymesAndroid` y Android abre "Guardar como" — sin permiso de almacenamiento (`PuenteAndroid`).
- **Imprimir etiquetas**: diálogo de impresión / PDF del sistema (`Impresion`).
