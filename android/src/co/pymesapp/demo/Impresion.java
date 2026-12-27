package co.pymesapp.demo;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Carga un HTML en una WebView aparte y lo manda al diálogo de impresión / PDF de Android. */
public class Impresion extends WebViewClient {
    private final Context context;
    private WebView web; // referencia viva hasta imprimir, si no el GC corta la carga

    public Impresion(Context context) {
        this.context = context;
    }

    public void imprimir(String html) {
        web = new WebView(context);
        web.setWebViewClient(this);
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        PrintManager pm = (PrintManager) context.getSystemService(Context.PRINT_SERVICE);
        pm.print("PymesAPP", view.createPrintDocumentAdapter("PymesAPP"), new PrintAttributes.Builder().build());
    }
}
