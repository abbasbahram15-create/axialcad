package com.axialume.axialcad;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

public final class MainActivity extends Activity {
    private static final int REQ_SAVE = 1;
    private static final int REQ_OPEN = 2;
    private static final int REQ_CHOOSER = 3;
    private static final int REQ_MEDIA = 4;
    private static final int REQ_CHOOSER_PERMISSION = 5;
    private static final int BACKGROUND = 0xFF0A0D18;

    private static final class Save {
        final File file;
        final String name;
        final String mime;
        OutputStream out;
        boolean failed;
        Save(File file, String name, String mime) {
            this.file = file;
            this.name = name;
            this.mime = mime;
        }
    }

    private final ConcurrentHashMap<String, Save> saves = new ConcurrentHashMap<>();
    private AssetServer server;
    private Transfers transfers;
    private FrameLayout root;
    private WebView web;

    private String pendingSaveToken;
    private File pendingSaveFile;

    private ValueCallback<Uri[]> chooser;
    private WebChromeClient.FileChooserParams chooserParams;
    private File captureFile;
    private Uri captureUri;
    private PermissionRequest mediaRequest;

    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;

    private int insetTop, insetBottom, insetLeft, insetRight, insetIme;
    private long lastRendererLoss;

    // ------------------------------------------------------------------ lifecycle

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        server = new AssetServer(getAssets());
        transfers = new Transfers(this);
        if (state == null) cleanCache();

        root = new FrameLayout(this);
        root.setBackgroundColor(BACKGROUND);
        setContentView(root);
        edgeToEdge();

        // Requests made by a service worker bypass the WebViewClient; give them the same rules.
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest r) {
                return server.serve(r);
            }
        });
        createWebView();

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }

        if (state == null) {
            if ((getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) handleIntent(getIntent());
        } else {
            pendingSaveToken = state.getString("saveToken");
            String f = state.getString("saveFile");
            if (f != null) pendingSaveFile = new File(f);
            ArrayList<String> queued = state.getStringArrayList("queue");
            if (queued != null && !queued.isEmpty()) {
                List<Uri> uris = new ArrayList<>();
                for (String s : queued) uris.add(Uri.parse(s));
                transfers.add(uris, false);
            }
        }
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("saveToken", pendingSaveToken);
        if (pendingSaveFile != null) out.putString("saveFile", pendingSaveFile.getPath());
        out.putStringArrayList("queue", transfers.pendingUris());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override protected void onDestroy() {
        if (web != null) {
            transfers.reset(null);
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void cleanCache() {
        Transfers.delete(new File(getCacheDir(), "xfer"));
        long old = System.currentTimeMillis() - TimeUnit.HOURS.toMillis(1);
        for (String area : new String[] {"share", "capture"}) {
            File[] kids = new File(getCacheDir(), area).listFiles();
            if (kids != null) for (File k : kids) if (k.lastModified() < old) Transfers.delete(k);
        }
    }

    // ------------------------------------------------------------------ WebView

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        // The page gets its files from AssetServer. Nothing it asks for may reach the network.
        s.setBlockNetworkLoads(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(), "AxialNative");
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        transfers.reset(web);
        web.loadUrl(AssetServer.ORIGIN + "/index.html");
    }

    private final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            return server.serve(r);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (AssetServer.isAppUrl(u)) return false;
            String scheme = u.getScheme();
            if (r.isForMainFrame() && r.hasGesture() && ("http".equals(scheme) || "https".equals(scheme))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException ignored) {
                    // no browser: the link stays refused
                }
            }
            return true;
        }

        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
            transfers.reset(v);
            dropSaves();
        }

        @Override public void onPageFinished(WebView v, String url) {
            pushInsets();
            transfers.poll();
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            if (v != web) return true;
            transfers.reset(null);
            hideFullscreen();
            if (chooser != null) { chooser.onReceiveValue(null); chooser = null; }
            mediaRequest = null;
            dropSaves();
            root.removeView(web);
            web.destroy();
            web = null;
            long now = android.os.SystemClock.elapsedRealtime();
            // Two losses within 10 s: stop rather than loop.
            if (lastRendererLoss != 0 && now - lastRendererLoss < 10_000) finish();
            else createWebView();
            lastRendererLoss = now;
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (chooser != null) chooser.onReceiveValue(null);
            chooser = cb;
            chooserParams = p;
            startChooser(true);
            return true;
        }

        @Override public void onPermissionRequest(PermissionRequest request) {
            Uri o = request.getOrigin();
            if (!AssetServer.isAppUrl(o) || mediaRequest != null) { request.deny(); return; }
            List<String> need = new ArrayList<>();
            for (String r : request.getResources()) {
                String p = permissionFor(r);
                if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
            }
            mediaRequest = request;
            if (need.isEmpty()) answerMedia();
            else requestPermissions(need.toArray(new String[0]), REQ_MEDIA);
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == mediaRequest) mediaRequest = null;
        }

        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreenView != null) { callback.onCustomViewHidden(); return; }
            fullscreenView = view;
            fullscreenCallback = callback;
            view.setBackgroundColor(Color.BLACK);
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            systemBarsVisible(false);
        }

        @Override public void onHideCustomView() { hideFullscreen(); }

        @Override public boolean onJsAlert(WebView v, String url, String message, JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override public boolean onJsConfirm(WebView v, String url, String message, JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override public boolean onJsPrompt(WebView v, String url, String message, String value, JsPromptResult result) {
            EditText input = new EditText(MainActivity.this);
            input.setSingleLine(true);
            input.setText(value);
            new AlertDialog.Builder(MainActivity.this).setMessage(message).setView(input)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }
    }

    private static String permissionFor(String resource) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        return null;
    }

    private void answerMedia() {
        PermissionRequest r = mediaRequest;
        mediaRequest = null;
        if (r == null) return;
        List<String> grant = new ArrayList<>();
        for (String res : r.getResources()) {
            String p = permissionFor(res);
            if (p != null && checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) grant.add(res);
        }
        if (grant.isEmpty()) r.deny();
        else r.grant(grant.toArray(new String[0]));
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == REQ_MEDIA) answerMedia();
        else if (code == REQ_CHOOSER_PERMISSION) startChooser(false);
    }

    private void hideFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        systemBarsVisible(true);
        fullscreenCallback.onCustomViewHidden();
        fullscreenCallback = null;
    }

    // ------------------------------------------------------------------ <input type=file>

    private void startChooser(boolean mayAsk) {
        if (chooser == null) return;
        String accept = String.join(",", chooserParams.getAcceptTypes()).toLowerCase(Locale.ROOT);
        boolean multiple = chooserParams.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        captureFile = null;
        captureUri = null;
        Intent intent = null;
        if (chooserParams.isCaptureEnabled()) {
            boolean image = accept.contains("image");
            boolean video = !image && accept.contains("video");
            if (image || video) {
                if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    if (mayAsk) {
                        requestPermissions(new String[] {Manifest.permission.CAMERA}, REQ_CHOOSER_PERMISSION);
                    } else {
                        finishChooser(null);
                    }
                    return;
                }
                String token = Transfers.token();
                String name = image ? "photo.jpg" : "video.mp4";
                captureFile = ShareProvider.fileFor(this, "capture", token, name);
                captureFile.getParentFile().mkdirs();
                captureUri = ShareProvider.uriFor("capture", token, name);
                intent = new Intent(image ? MediaStore.ACTION_IMAGE_CAPTURE : MediaStore.ACTION_VIDEO_CAPTURE)
                        .putExtra(MediaStore.EXTRA_OUTPUT, captureUri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                intent.setClipData(ClipData.newRawUri("", captureUri));
            } else if (accept.contains("audio")) {
                intent = new Intent(MediaStore.Audio.Media.RECORD_SOUND_ACTION);
            }
        }
        if (intent != null) {
            try {
                startActivityForResult(intent, REQ_CHOOSER);
                return;
            } catch (ActivityNotFoundException e) {
                captureFile = null;
                captureUri = null;
            }
        }
        List<String> types = new ArrayList<>();
        boolean any = false;
        for (String t : accept.split(",")) {
            t = t.trim();
            if (t.isEmpty()) continue;
            if (t.startsWith(".")) t = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1));
            if (t == null) any = true;
            else types.add(t);
        }
        Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(!any && types.size() == 1 ? types.get(0) : "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        if (!any && types.size() > 1) open.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        try {
            startActivityForResult(open, REQ_CHOOSER);
        } catch (ActivityNotFoundException e) {
            finishChooser(null);
        }
    }

    private void finishChooser(Uri[] result) {
        if (chooser == null) return;
        chooser.onReceiveValue(result);
        chooser = null;
    }

    // ------------------------------------------------------------------ results

    @Override protected void onActivityResult(int request, int result, Intent data) {
        boolean ok = result == RESULT_OK;
        if (request == REQ_CHOOSER) {
            Uri[] uris = null;
            if (ok) {
                List<Uri> list = picked(data);
                if (list.isEmpty() && captureFile != null && captureFile.length() > 0) list.add(captureUri);
                if (!list.isEmpty()) uris = list.toArray(new Uri[0]);
            }
            finishChooser(uris);
        } else if (request == REQ_OPEN) {
            transfers.add(ok ? picked(data) : new ArrayList<>(), true);
        } else if (request == REQ_SAVE) {
            String token = pendingSaveToken;
            File file = pendingSaveFile;
            pendingSaveToken = null;
            pendingSaveFile = null;
            if (file == null) return;
            Uri to = ok && data != null ? data.getData() : null;
            if (to == null) {
                file.delete();
                saveDone(token, false);
                return;
            }
            new Thread(() -> writeSaved(token, file, to)).start();
        }
    }

    private static List<Uri> picked(Intent data) {
        List<Uri> out = new ArrayList<>();
        if (data == null) return out;
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) out.add(u);
            }
        }
        if (out.isEmpty() && data.getData() != null) out.add(data.getData());
        return out;
    }

    private void writeSaved(String token, File file, Uri to) {
        boolean ok = false;
        try (InputStream in = new FileInputStream(file);
             OutputStream out = getContentResolver().openOutputStream(to, "wt")) {
            if (out != null) {
                Transfers.copy(in, out);
                ok = true;
            }
        } catch (IOException | RuntimeException e) {
            ok = false;
        }
        if (!ok) {
            try {
                DocumentsContract.deleteDocument(getContentResolver(), to);
            } catch (Exception ignored) {
                // a partial file may remain; the page is told the save failed
            }
        }
        file.delete();
        if (ok) saveDone(token, true); else saveFailed(token);
    }

    private void saveDone(String token, boolean ok) {
        runOnUiThread(() -> transfers.call("saveDone", Transfers.quote(token) + "," + ok));
    }

    /** Not the same as the user cancelling: the page must say that nothing was saved. */
    private void saveFailed(String token) {
        runOnUiThread(() -> transfers.call("saveDone", Transfers.quote(token) + ",false,true"));
    }

    private void dropSaves() {
        for (Save s : saves.values()) {
            synchronized (s) {
                close(s);
                s.file.delete();
            }
        }
        saves.clear();
    }

    private static void close(Save s) {
        if (s.out == null) return;
        try {
            s.out.close();
        } catch (IOException e) {
            s.failed = true;
        }
        s.out = null;
    }

    private void share(String token, Save s) {
        File target = ShareProvider.fileFor(this, "share", token, s.name);
        target.getParentFile().mkdirs();
        if (!s.file.renameTo(target)) {
            s.file.delete();
            saveFailed(token);
            return;
        }
        Uri uri = ShareProvider.uriFor("share", token, s.name);
        Intent send = new Intent(Intent.ACTION_SEND).setType(s.mime).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(s.name, uri));
        try {
            startActivity(Intent.createChooser(send, null));
            saveDone(token, true);
        } catch (ActivityNotFoundException e) {
            saveFailed(token);
        }
    }

    // ------------------------------------------------------------------ incoming intents

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        List<Uri> in = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null && "axialcad".equals(intent.getData().getScheme())) {
            Uri u = intent.getData();
            String answer = "signin".equals(u.getHost()) ? u.getQueryParameter("r") : null;
            if (answer != null && answer.length() < 16384) signInAnswer(answer);
            return;
        }
        if (Intent.ACTION_VIEW.equals(action)) {
            if (intent.getData() != null) in.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            @SuppressWarnings("deprecation")
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) in.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            @SuppressWarnings("deprecation")
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) for (Uri u : list) if (u != null) in.add(u);
        }
        in.removeIf(u -> !acceptable(u));
        if (!in.isEmpty()) transfers.add(in, false);
    }

    /** Another app must not make us read our own private files and hand them to the page as an import. */
    private boolean acceptable(Uri u) {
        if ("content".equals(u.getScheme())) return true;
        if (!"file".equals(u.getScheme()) || u.getPath() == null) return false;
        try {
            String p = new File(u.getPath()).getCanonicalPath() + "/";
            List<File> own = new ArrayList<>();
            own.add(new File(getApplicationInfo().dataDir));
            own.add(new File("/data/data/" + getPackageName()));
            own.add(createDeviceProtectedStorageContext().getFilesDir().getParentFile());
            for (File f : getExternalFilesDirs(null)) if (f != null) own.add(f.getParentFile());
            for (File f : own) if (p.startsWith(f.getCanonicalPath() + "/")) return false;
            return !p.startsWith("/proc/") && !p.startsWith("/data/");
        } catch (IOException e) {
            return false;
        }
    }

    // ------------------------------------------------------------------ sign-in

    private static final String KEYS = "https://www.googleapis.com/oauth2/v3/certs";

    /** Any app can send this, so nothing here is trusted: the page checks Google's signature and its own nonce. */
    private void signInAnswer(String answer) {
        new Thread(() -> {
            String keys = googleKeys();
            for (int i = 1; keys.isEmpty() && i < 3; i++) { // often offline for a moment after the browser
                try { Thread.sleep(1500L * i); } catch (InterruptedException e) { break; }
                keys = googleKeys();
            }
            final String found = keys;
            runOnUiThread(() -> deliverSignIn(Transfers.quote(answer) + "," + Transfers.quote(found), 80));
        }).start();
    }

    /** The page may still be loading when the browser hands over. */
    private void deliverSignIn(String args, int tries) {
        if (web == null) return;
        web.evaluateJavascript("!!(window.__axial&&window.__axial.signedIn&&(window.__axial.signedIn(" + args + "),true))", r -> {
            if (!"true".equals(r) && tries > 0) root.postDelayed(() -> deliverSignIn(args, tries - 1), 250);
        });
    }

    /** The only network request of the app: Google's public signing keys. "" when they cannot be read. */
    private static String googleKeys() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(KEYS).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(15_000);
            c.setReadTimeout(15_000);
            if (c.getResponseCode() != 200) return "";
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) {
                    out.write(b, 0, n);
                    if (out.size() > 65536) return "";
                }
            }
            return out.toString("UTF-8");
        } catch (IOException | RuntimeException e) {
            return "";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ------------------------------------------------------------------ insets, bars, back

    @SuppressWarnings("deprecation")
    private void edgeToEdge() {
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                setInsets(bars.top, bars.bottom, bars.left, bars.right, ime.bottom);
                return WindowInsets.CONSUMED;
            }
            int t = insets.getSystemWindowInsetTop();
            int b = insets.getSystemWindowInsetBottom();
            int l = insets.getSystemWindowInsetLeft();
            int r = insets.getSystemWindowInsetRight();
            // Below API 30 the bottom inset already includes the keyboard.
            int ime = b > insets.getStableInsetBottom() ? b : 0;
            if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                t = Math.max(t, insets.getDisplayCutout().getSafeInsetTop());
                b = Math.max(b, insets.getDisplayCutout().getSafeInsetBottom());
                l = Math.max(l, insets.getDisplayCutout().getSafeInsetLeft());
                r = Math.max(r, insets.getDisplayCutout().getSafeInsetRight());
            }
            setInsets(t, b, l, r, ime);
            return insets.consumeSystemWindowInsets();
        });
    }

    private void setInsets(int top, int bottom, int left, int right, int ime) {
        insetTop = top;
        insetBottom = Math.max(bottom, ime);
        insetLeft = left;
        insetRight = right;
        insetIme = ime;
        pushInsets();
    }

    /** env(safe-area-inset-*) is not reliable in WebView, so the page gets CSS variables in CSS px. */
    private void pushInsets() {
        if (web == null) return;
        float d = getResources().getDisplayMetrics().density;
        web.evaluateJavascript("(function(){var e=document.documentElement;if(!e)return;var s=e.style;"
                + css("top", insetTop / d) + css("bottom", insetBottom / d) + css("left", insetLeft / d)
                + css("right", insetRight / d) + css("ime", insetIme / d)
                // the names base.css already uses for env(safe-area-inset-*)
                + "s.setProperty('--safe-t','var(--sai-top)');s.setProperty('--safe-b','var(--sai-bottom)');"
                + "s.setProperty('--safe-l','var(--sai-left)');s.setProperty('--safe-r','var(--sai-right)');"
                + "window.dispatchEvent(new Event('axial-insets'));})()", null);
    }

    private static String css(String side, float px) {
        return "s.setProperty('--sai-" + side + "','" + Math.round(px * 100) / 100f + "px');";
    }

    @SuppressWarnings("deprecation")
    private void systemBarsVisible(boolean visible) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (visible) c.show(WindowInsets.Type.systemBars());
            else {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            }
        } else {
            View d = getWindow().getDecorView();
            int hide = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            d.setSystemUiVisibility(visible ? d.getSystemUiVisibility() & ~hide : d.getSystemUiVisibility() | hide);
        }
    }

    @SuppressWarnings("deprecation")
    private void barsForLightPage(boolean light) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(light ? mask : 0, mask);
        } else {
            View d = getWindow().getDecorView();
            int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            d.setSystemUiVisibility(light ? d.getSystemUiVisibility() | mask : d.getSystemUiVisibility() & ~mask);
        }
    }

    private void back() {
        if (fullscreenView != null) { hideFullscreen(); return; }
        if (web == null) { finish(); return; }
        web.evaluateJavascript("!!(window.__axial&&window.__axial.back&&window.__axial.back())", r -> {
            if (!"true".equals(r)) finish();
        });
    }

    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }

    // ------------------------------------------------------------------ bridge

    /** Runs on the WebView's bridge thread. */
    private boolean fromApp() {
        FutureTask<Boolean> t = new FutureTask<>(
                () -> web != null && web.getUrl() != null && AssetServer.isAppUrl(Uri.parse(web.getUrl())));
        runOnUiThread(t);
        try {
            return t.get(3, TimeUnit.SECONDS);
        } catch (Exception e) {
            return false;
        }
    }

    private final class Bridge {
        @JavascriptInterface public String saveBegin(String name, String mime) {
            if (!fromApp() || saves.size() >= 16) return "";
            String token = Transfers.token();
            String safe = Transfers.safeName(name);
            String type = mime != null && mime.matches("[\\w.+-]+/[\\w.+-]+") ? mime : "application/octet-stream";
            Save s = new Save(new File(transfers.dir("xfer"), "out-" + token), safe, type);
            try {
                s.out = new FileOutputStream(s.file);
            } catch (IOException e) {
                return "";
            }
            saves.put(token, s);
            return token;
        }

        @JavascriptInterface public boolean saveChunk(String token, String base64) {
            Save s = token == null ? null : saves.get(token);
            if (s == null) return false;
            synchronized (s) {
                if (s.failed || s.out == null) return false;
                try {
                    s.out.write(Base64.decode(base64, Base64.DEFAULT));
                    return true;
                } catch (IOException | RuntimeException e) {
                    s.failed = true;
                    return false;
                }
            }
        }

        @JavascriptInterface public void saveEnd(String token, String mode) {
            Save s = token == null ? null : saves.get(token);
            if (s == null || !fromApp()) { saveFailed(token); return; }
            saves.remove(token);
            synchronized (s) {
                close(s);
            }
            runOnUiThread(() -> {
                if (s.failed) {
                    s.file.delete();
                    saveFailed(token);
                } else if ("share".equals(mode)) {
                    share(token, s);
                } else if ("save".equals(mode) && pendingSaveFile == null) {
                    pendingSaveToken = token;
                    pendingSaveFile = s.file;
                    // A type that disagrees with the extension makes the picker rename the file.
                    String ext = s.name.substring(s.name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
                    String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(s.mime.equals(known) ? s.mime : "application/octet-stream")
                            .putExtra(Intent.EXTRA_TITLE, s.name);
                    try {
                        startActivityForResult(create, REQ_SAVE);
                    } catch (ActivityNotFoundException e) {
                        pendingSaveToken = null;
                        pendingSaveFile = null;
                        s.file.delete();
                        saveFailed(token);
                    }
                } else {
                    s.file.delete();
                    saveFailed(token);
                }
            });
        }

        @JavascriptInterface public void openFiles(String accept, boolean multiple) {
            if (!fromApp()) return;
            runOnUiThread(() -> {
                // CAD MIME types are unreliable, so the picker shows everything and the page validates.
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
                try {
                    startActivityForResult(open, REQ_OPEN);
                } catch (ActivityNotFoundException e) {
                    transfers.add(new ArrayList<>(), true);
                }
            });
        }

        @JavascriptInterface public void ready() {
            if (!fromApp()) return;
            runOnUiThread(() -> {
                pushInsets();
                transfers.pageReady();
            });
        }

        /** light = true when the page under the system bars is light, so their icons turn dark. */
        @JavascriptInterface public void setBars(boolean light) {
            if (!fromApp()) return;
            runOnUiThread(() -> barsForLightPage(light));
        }

        /** Google refuses sign-in inside a WebView, so its page opens in the browser. */
        @JavascriptInterface public boolean signIn(String url) {
            if (url == null || !fromApp()) return false;
            Uri u = Uri.parse(url);
            if (!"https".equals(u.getScheme()) || !"accounts.google.com".equals(u.getEncodedAuthority())
                    || !"/o/oauth2/v2/auth".equals(u.getPath())) return false;
            try {
                Intent open = new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE);
                // Only real browsers match this selector, not an app that claims Google's address for itself.
                open.setSelector(new Intent(Intent.ACTION_VIEW, Uri.fromParts("http", "", null)).addCategory(Intent.CATEGORY_BROWSABLE));
                startActivity(open);
                return true;
            } catch (ActivityNotFoundException | SecurityException e) {
                return false;
            }
        }

        @JavascriptInterface public void exitApp() {
            if (!fromApp()) return;
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
