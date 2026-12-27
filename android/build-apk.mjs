/*
 * Compila el APK de PymesAPP (modo demo) sin Gradle ni Android Studio, solo
 * con el Android SDK de línea de comandos:
 *
 *   1. cd frontend && npm run build:demo     (genera el HTML del prototipo)
 *   2. node android/build-apk.mjs            (genera android/out/PymesAPP.apk)
 *
 * Requiere: JDK 17+ (javac, jar, keytool) y en el SDK
 * "platforms;android-34" y "build-tools;34.0.0".
 * SDK: ANDROID_HOME, o %LOCALAPPDATA%\Android\Sdk por defecto.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const raiz = path.dirname(fileURLToPath(import.meta.url));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const bt = path.join(sdk, 'build-tools', '34.0.0');
const androidJar = path.join(sdk, 'platforms', 'android-34', 'android.jar');
const win = process.platform === 'win32';
const tool = (n) => path.join(bt, win ? (['d8', 'apksigner'].includes(n) ? `${n}.bat` : `${n}.exe`) : n);
const out = path.join(raiz, 'out');
const tmp = path.join(out, 'tmp');

const correr = (cmd, args) => {
  console.log('>', path.basename(cmd), args.slice(0, 3).join(' '), args.length > 3 ? '…' : '');
  execFileSync(cmd, args, { stdio: 'inherit', shell: win && cmd.endsWith('.bat') });
};

for (const req of [androidJar, tool('aapt2')]) {
  if (!fs.existsSync(req)) throw new Error(`Falta ${req}. Instala con sdkmanager "platforms;android-34" "build-tools;34.0.0"`);
}
const html = path.join(raiz, '..', 'frontend', 'dist-demo', 'PymesAPP-demo.html');
if (!fs.existsSync(html)) throw new Error('Falta el prototipo: corre primero "npm run build:demo" en frontend/');

fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'classes'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'dex'), { recursive: true });
fs.copyFileSync(html, path.join(tmp, 'assets', 'index.html'));

// 1. Recursos (íconos) y manifest -> APK base con assets
correr(tool('aapt2'), ['compile', '--dir', path.join(raiz, 'res'), '-o', path.join(tmp, 'res.zip')]);
const base = path.join(tmp, 'base.apk');
correr(tool('aapt2'), [
  'link', '-o', base, '-I', androidJar,
  '--manifest', path.join(raiz, 'AndroidManifest.xml'),
  '--min-sdk-version', '24', '--target-sdk-version', '34',
  '--version-code', '1', '--version-name', '1.0.0',
  '-A', path.join(tmp, 'assets'),
  path.join(tmp, 'res.zip'),
]);

// 2. Java -> .class -> classes.dex
const fuentes = [];
const recorrer = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) recorrer(p);
  else if (p.endsWith('.java')) fuentes.push(p);
});
recorrer(path.join(raiz, 'src'));
correr('javac', ['--release', '11', '-classpath', androidJar, '-d', path.join(tmp, 'classes'), ...fuentes]);
const clases = [];
const recorrerClases = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) recorrerClases(p);
  else if (p.endsWith('.class')) clases.push(p);
});
recorrerClases(path.join(tmp, 'classes'));
correr(tool('d8'), ['--release', '--min-api', '24', '--lib', androidJar, '--output', path.join(tmp, 'dex'), ...clases]);

// 3. Meter classes.dex en el APK, alinear y firmar
correr('jar', ['uf', base, '-C', path.join(tmp, 'dex'), 'classes.dex']);
const alineado = path.join(tmp, 'aligned.apk');
correr(tool('zipalign'), ['-p', '-f', '4', base, alineado]);

// Llave de firma del demo: fuera del repo, en el perfil del usuario.
const ks = path.join(os.homedir(), '.android', 'pymesapp-demo.jks');
if (!fs.existsSync(ks)) {
  fs.mkdirSync(path.dirname(ks), { recursive: true });
  correr('keytool', [
    '-genkeypair', '-keystore', ks, '-alias', 'pymesapp', '-keyalg', 'RSA', '-keysize', '2048',
    '-validity', '10000', '-storepass', 'pymesapp-demo', '-keypass', 'pymesapp-demo',
    '-dname', 'CN=PymesAPP Demo, O=PymesAPP, C=CO',
  ]);
}
const apk = path.join(out, 'PymesAPP.apk');
correr(tool('apksigner'), [
  'sign', '--ks', ks, '--ks-key-alias', 'pymesapp', '--ks-pass', 'pass:pymesapp-demo',
  '--key-pass', 'pass:pymesapp-demo', '--out', apk, alineado,
]);
correr(tool('apksigner'), ['verify', apk]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAPK listo: ${apk} (${(fs.statSync(apk).size / 1024 / 1024).toFixed(2)} MB)`);
