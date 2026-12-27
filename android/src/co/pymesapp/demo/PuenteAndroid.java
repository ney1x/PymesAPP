package co.pymesapp.demo;

import android.os.Handler;
import android.os.Message;
import android.webkit.JavascriptInterface;

/**
 * Expuesto a la página como `window.PymesAndroid`. Los métodos corren en un
 * hilo de la WebView, así que solo pasan el pedido al hilo principal.
 */
public class PuenteAndroid {
    public static final int GUARDAR = 1;
    public static final int IMPRIMIR = 2;

    /** Archivo que la página quiere descargar, en espera de que el usuario elija dónde guardarlo. */
    public static class Archivo {
        public final String base64;
        public final String nombre;
        public final String mime;

        Archivo(String base64, String nombre, String mime) {
            this.base64 = base64;
            this.nombre = nombre;
            this.mime = mime;
        }
    }

    private final Handler principal;

    public PuenteAndroid(Handler principal) {
        this.principal = principal;
    }

    @JavascriptInterface
    public void guardarArchivo(String base64, String nombre, String mime) {
        Message.obtain(principal, GUARDAR, new Archivo(base64, nombre, mime)).sendToTarget();
    }

    @JavascriptInterface
    public void imprimir(String html) {
        Message.obtain(principal, IMPRIMIR, html).sendToTarget();
    }
}
