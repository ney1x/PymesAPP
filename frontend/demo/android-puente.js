// Dentro del APK la WebView no descarga `blob:` (plantilla y exportación de
// productos en Excel/CSV): esos clics en `<a download>` se le pasan a
// `window.PymesAndroid`, que abre el "Guardar como" de Android. En el
// navegador y en Electron no existe el puente y nada cambia.
const puente = typeof window !== 'undefined' ? window.PymesAndroid : null;

if (puente) {
  // El código revoca la URL justo después del clic (antes de que se pueda
  // leer de forma asíncrona), así que se guarda el Blob al crearla.
  const blobs = new Map();
  const crear = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (obj) => {
    const url = crear(obj);
    if (obj instanceof Blob) blobs.set(url, obj);
    return url;
  };
  const revocar = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (url) => {
    setTimeout(() => blobs.delete(url), 60000);
    revocar(url);
  };

  // SheetJS genera todo como octet-stream: con el MIME real Android ofrece
  // abrir el archivo guardado con Excel / Sheets.
  const MIME_POR_EXTENSION = {
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    csv: 'text/csv',
    pdf: 'application/pdf',
  };
  const mimeDe = (blob, nombre) => {
    const ext = nombre.split('.').pop().toLowerCase();
    if (blob.type && blob.type !== 'application/octet-stream') return blob.type.split(';')[0];
    return MIME_POR_EXTENSION[ext] || 'application/octet-stream';
  };

  const enviar = (blob, nombre) => {
    const lector = new FileReader();
    lector.onload = () => {
      const base64 = String(lector.result).split(',')[1] || '';
      puente.guardarArchivo(base64, nombre, mimeDe(blob, nombre));
    };
    lector.readAsDataURL(blob);
  };

  const clickOriginal = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() {
    const blob = this.hasAttribute('download') ? blobs.get(this.href) : null;
    if (!blob) return clickOriginal.call(this);
    enviar(blob, this.getAttribute('download') || 'archivo');
    return undefined;
  };
}
