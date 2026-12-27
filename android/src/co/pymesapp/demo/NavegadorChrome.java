package co.pymesapp.demo;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

/**
 * Lo que la WebView no hace sola y la página necesita:
 * - diálogos de JS (confirmar "Reiniciar datos"),
 * - cámara para el escáner de códigos (pide el permiso de Android la primera vez),
 * - `<input type="file">` para importar productos desde Excel/CSV.
 */
public class NavegadorChrome extends WebChromeClient {
    public static final int PEDIR_CAMARA = 1;
    public static final int ELEGIR_ARCHIVO = 2;

    private final Activity activity;
    private PermissionRequest camaraPendiente;
    private ValueCallback<Uri[]> archivoPendiente;

    public NavegadorChrome(Activity activity) {
        this.activity = activity;
    }

    @Override
    public void onPermissionRequest(PermissionRequest request) {
        for (String r : request.getResources()) {
            if (!PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                request.deny();
                return;
            }
        }
        if (activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(request.getResources());
        } else {
            camaraPendiente = request;
            activity.requestPermissions(new String[] { Manifest.permission.CAMERA }, PEDIR_CAMARA);
        }
    }

    /** Llamar desde onRequestPermissionsResult de la Activity. */
    public void camaraRespondida(boolean concedido) {
        if (camaraPendiente == null) return;
        if (concedido) {
            camaraPendiente.grant(camaraPendiente.getResources());
        } else {
            camaraPendiente.deny();
        }
        camaraPendiente = null;
    }

    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (archivoPendiente != null) archivoPendiente.onReceiveValue(null);
        archivoPendiente = callback;
        // "*/*" y no los tipos del `accept`: Android reporta .xlsx/.csv con
        // MIME distintos según el explorador de archivos y filtrar por MIME
        // deja archivos válidos sin poder elegirse. La página valida la extensión.
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            activity.startActivityForResult(Intent.createChooser(intent, "Elegir archivo"), ELEGIR_ARCHIVO);
        } catch (Exception e) {
            archivoPendiente = null;
            return false;
        }
        return true;
    }

    /** Llamar desde onActivityResult de la Activity. */
    public void archivoElegido(int resultCode, Intent data) {
        if (archivoPendiente == null) return;
        archivoPendiente.onReceiveValue(FileChooserParams.parseResult(resultCode, data));
        archivoPendiente = null;
    }
}
