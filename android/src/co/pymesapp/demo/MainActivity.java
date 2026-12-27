package co.pymesapp.demo;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Base64;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.OutputStream;

/**
 * PymesAPP para Android: una WebView que abre el prototipo (frontend +
 * backend en modo demo, un solo HTML en assets/). Funciona sin internet; los
 * datos quedan en el almacenamiento de la app en el celular.
 */
public class MainActivity extends Activity implements Handler.Callback {
    private static final int GUARDAR_ARCHIVO = 3;

    private WebView web;
    private NavegadorChrome chrome;
    private PuenteAndroid.Archivo porGuardar;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#102A43"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F7F9FC"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // localStorage = la "base de datos" del demo
        s.setAllowFileAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);

        chrome = new NavegadorChrome(this);
        web.setWebChromeClient(chrome);
        web.setWebViewClient(new EnlacesExternos(this));
        // Descargas (plantilla/exportación Excel) e impresión de etiquetas:
        // la WebView no las soporta, la página las delega acá.
        web.addJavascriptInterface(new PuenteAndroid(new Handler(Looper.getMainLooper(), this)), "PymesAndroid");

        setContentView(web);
        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState);
        } else {
            web.loadUrl("file:///android_asset/index.html");
        }
    }

    @Override
    public boolean handleMessage(Message msg) {
        if (msg.what == PuenteAndroid.GUARDAR) {
            porGuardar = (PuenteAndroid.Archivo) msg.obj;
            // "Guardar como" del sistema: el usuario elige carpeta (Descargas,
            // Drive...) y no hace falta permiso de almacenamiento.
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(porGuardar.mime == null || porGuardar.mime.isEmpty() ? "application/octet-stream" : porGuardar.mime);
            intent.putExtra(Intent.EXTRA_TITLE, porGuardar.nombre);
            startActivityForResult(intent, GUARDAR_ARCHIVO);
            return true;
        }
        if (msg.what == PuenteAndroid.IMPRIMIR) {
            new Impresion(this).imprimir((String) msg.obj);
            return true;
        }
        return false;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == NavegadorChrome.ELEGIR_ARCHIVO) {
            chrome.archivoElegido(resultCode, data);
        } else if (requestCode == GUARDAR_ARCHIVO) {
            guardar(resultCode == RESULT_OK && data != null ? data.getData() : null);
        }
    }

    private void guardar(Uri destino) {
        PuenteAndroid.Archivo archivo = porGuardar;
        porGuardar = null;
        if (archivo == null || destino == null) return;
        try (OutputStream out = getContentResolver().openOutputStream(destino)) {
            out.write(Base64.decode(archivo.base64, Base64.DEFAULT));
            Toast.makeText(this, "Archivo guardado: " + archivo.nombre, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "No se pudo guardar el archivo", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode == NavegadorChrome.PEDIR_CAMARA) {
            chrome.camaraRespondida(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
