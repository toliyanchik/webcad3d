package com.toliyanchik.webcad;

import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Thin WebView shell around the WebCAD 3D web app (web/ -> assets).
 * Compatible with old Android versions and old WebViews (Chrome 67+):
 *  - no AndroidX dependencies, plain android.app.Activity
 *  - classic <script> loading, file:///android_asset/index.html
 *  - WASM slicer embedded as base64 (no fetch on file:// needed)
 */
public class MainActivity extends Activity {
    private static final String TAG = "WebCAD";
    private static final int REQ_FILE = 1001;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF0F131A);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setDefaultTextEncodingName("utf-8");
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN) {
            s.setAllowFileAccessFromFileURLs(true);
            s.setAllowUniversalAccessFromFileURLs(true);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && request != null && request.getUrl() != null) {
                    return handleUrl(request.getUrl().toString());
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                if (cm != null) {
                    Log.d(TAG, "console: " + cm.message() + " @" + cm.lineNumber());
                }
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    startActivityForResult(Intent.createChooser(intent, "Выберите файл STL или проект"), REQ_FILE);
                } catch (Exception e) {
                    filePathCallback = null;
                    Log.e(TAG, "file chooser failed", e);
                    return false;
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new Bridge(), "AndroidCAD");
        webView.loadUrl("file:///android_asset/index.html");
    }

    private boolean handleUrl(String url) {
        if (url == null) return false;
        if (url.startsWith("file://") || url.startsWith("about:") || url.startsWith("javascript:")) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
        }
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        final String js = "(function(){try{return (window.CAD && CAD.app && CAD.app.handleBack) ? String(CAD.app.handleBack()) : 'false';}catch(e){return 'false';}})()";
        webView.evaluateJavascript(js, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (value != null && value.contains("true")) {
                    return;
                }
                finish();
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidCAD");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** API 29+ MediaStore saver, kept in a separate class so older ART never resolves it. */
    @TargetApi(29)
    private static class Api29Saver {
        static String save(Activity activity, String safe, byte[] data, String mime) throws Exception {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
            cv.put(MediaStore.Downloads.MIME_TYPE, mime);
            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/WebCAD");
            Uri uri = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) {
                throw new Exception("MediaStore не принял файл");
            }
            OutputStream os = activity.getContentResolver().openOutputStream(uri);
            if (os == null) {
                throw new Exception("Не удалось открыть поток записи");
            }
            os.write(data);
            os.flush();
            os.close();
            return "Загрузки/WebCAD/" + safe;
        }
    }

    /** JS bridge: window.AndroidCAD */
    private class Bridge {
        @JavascriptInterface
        public void setReady() {
            Log.i(TAG, "Web app ready, SDK=" + Build.VERSION.SDK_INT);
        }

        @JavascriptInterface
        public void toast(final String msg) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String getSdk() {
            return String.valueOf(Build.VERSION.SDK_INT);
        }

        @JavascriptInterface
        public String getUserAgent() {
            return webView != null ? webView.getSettings().getUserAgentString() : "";
        }

        /**
         * Saves a base64-encoded file.
         * API 29+: Downloads/WebCAD/<name> via MediaStore (no permissions needed).
         * API < 29: app-specific external Downloads directory (no permissions needed).
         */
        @JavascriptInterface
        public void saveFile(String name, String base64) {
            try {
                String safe = name == null ? "file.bin" : name.replaceAll("[^A-Za-z0-9._-]", "_");
                if (safe.length() == 0) safe = "file.bin";
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    where = Api29Saver.save(MainActivity.this, safe, data, mimeOf(safe));
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) dir = getFilesDir();
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new Exception("Не удалось создать папку");
                    }
                    File f = new File(dir, safe);
                    FileOutputStream fos = new FileOutputStream(f);
                    fos.write(data);
                    fos.flush();
                    fos.close();
                    where = f.getAbsolutePath();
                }
                final String msg = "Сохранено: " + where;
                Log.i(TAG, msg);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
                    }
                });
            } catch (final Exception e) {
                Log.e(TAG, "saveFile failed", e);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(MainActivity.this, "Ошибка сохранения: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                });
            }
        }

        private String mimeOf(String n) {
            if (n.endsWith(".gcode")) return "text/plain";
            if (n.endsWith(".stl")) return "model/stl";
            if (n.endsWith(".obj")) return "text/plain";
            if (n.endsWith(".json")) return "application/json";
            return "application/octet-stream";
        }
    }
}
