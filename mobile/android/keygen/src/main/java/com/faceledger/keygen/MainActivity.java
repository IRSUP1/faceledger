package com.faceledger.keygen;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;

/**
 * The seller's Key Generator, as a self-contained offline Android app.
 *
 * The Key Generator is a web page that uses WebCrypto (PBKDF2 + AES-GCM) to lock the seller's signing
 * key in a password vault. WebCrypto only runs in a "secure context", which file:// pages are not, so
 * the page is served over https://appassets.androidplatform.net via WebViewAssetLoader. The page keeps
 * its vault and register in the WebView's localStorage. Downloads (the encrypted backup, the shop
 * register CSV) are handed to Android through a small bridge and sent to a share sheet, so the owner
 * can save them to Google Drive or email. There is no INTERNET permission: nothing leaves the phone
 * except what the owner explicitly shares.
 */
public class MainActivity extends Activity {
    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(web);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(DOWNLOAD_HOOK, null);
            }
        });

        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "AndroidKeygen");
        web.loadUrl("https://appassets.androidplatform.net/assets/keygen/index.html");
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    // The page saves files with a hidden <a download> + blob/data URL (works on a PC browser). A plain
    // Android WebView ignores those, so this reads the blob's bytes and hands them to the app instead.
    private static final String DOWNLOAD_HOOK =
        "(function(){if(window.__flHook)return;window.__flHook=1;var c=HTMLAnchorElement.prototype.click;" +
        "HTMLAnchorElement.prototype.click=function(){try{if(this.download&&this.href&&(this.href.indexOf('blob:')===0||this.href.indexOf('data:')===0)){" +
        "var n=this.download;fetch(this.href).then(function(r){return r.blob();}).then(function(b){var f=new FileReader();" +
        "f.onload=function(){try{AndroidKeygen.saveFile(n,String(f.result).split(',')[1]||'',b.type||'');}catch(e){}};f.readAsDataURL(b);});return;}}catch(e){}" +
        "return c.apply(this,arguments);};})();";

    private class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String base64, String mime) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                File dir = new File(getCacheDir(), "out");
                dir.mkdirs();
                final String fileName = safe(name);
                File f = new File(dir, fileName);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", f);
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime)
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .putExtra(Intent.EXTRA_SUBJECT, fileName)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, "Save " + fileName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Could not save the file", Toast.LENGTH_LONG).show());
            }
        }

        private String safe(String n) {
            String s = (n == null || n.isEmpty()) ? "file" : n;
            return s.replaceAll("[^A-Za-z0-9._-]", "_");
        }
    }
}
