package co.pymesapp.demo;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Navegación dentro del prototipo en la app; enlaces http(s) en el navegador del celular. */
public class EnlacesExternos extends WebViewClient {
    private final Activity activity;

    public EnlacesExternos(Activity activity) {
        this.activity = activity;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        String scheme = uri.getScheme();
        if ("http".equals(scheme) || "https".equals(scheme)) {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
            return true;
        }
        return false;
    }
}
