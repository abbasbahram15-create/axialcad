package com.axialume.axialcad;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Serves assets/www on one fixed virtual origin. Everything else is refused. */
final class AssetServer {
    static final String HOST = "axialcad.app.invalid";
    static final String ORIGIN = "https://" + HOST;

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        String[] m = {
            "html", "text/html", "js", "text/javascript", "mjs", "text/javascript", "css", "text/css",
            "json", "application/json", "webmanifest", "application/manifest+json", "wasm", "application/wasm",
            "txt", "text/plain", "svg", "image/svg+xml", "png", "image/png", "jpg", "image/jpeg",
            "jpeg", "image/jpeg", "webp", "image/webp", "gif", "image/gif", "ico", "image/x-icon",
            "woff", "font/woff", "woff2", "font/woff2", "ttf", "font/ttf", "otf", "font/otf",
            "mp3", "audio/mpeg", "mp4", "video/mp4", "pdf", "application/pdf",
        };
        for (int i = 0; i < m.length; i += 2) MIME.put(m[i], m[i + 1]);
    }

    private final AssetManager assets;

    AssetServer(AssetManager assets) { this.assets = assets; }

    static boolean isAppUrl(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getEncodedAuthority());
    }

    WebResourceResponse serve(WebResourceRequest req) {
        Uri u = req.getUrl();
        String scheme = u.getScheme();
        // blob: and data: are local to the page
        if ("blob".equals(scheme) || "data".equals(scheme)) return null;
        if (!isAppUrl(u)) return error(403, "Forbidden");
        String method = req.getMethod();
        if (!"GET".equals(method) && !"HEAD".equals(method)) return error(405, "Method Not Allowed");

        String path = u.getPath();
        if (path == null || path.isEmpty() || path.equals("/")) path = "/index.html";
        if (!safe(path)) return error(404, "Not Found");
        // No service worker in the wrapper: the assets are already local, and its cache would go stale on update.
        if (path.equals("/sw.js")) return error(404, "Not Found");

        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime = MIME.get(ext);
        if (mime == null) mime = "application/octet-stream";
        boolean text = mime.startsWith("text/") || mime.endsWith("json") || mime.endsWith("xml");
        try {
            InputStream in = assets.open("www" + path, AssetManager.ACCESS_STREAMING);
            Map<String, String> h = headers();
            h.put("Cache-Control", path.matches("/c-[A-Z0-9a-z]{8}\\.js")
                    ? "public, max-age=31536000, immutable" : "no-cache");
            return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK", h, in);
        } catch (IOException e) {
            return error(404, "Not Found");
        }
    }

    private static boolean safe(String path) {
        if (!path.startsWith("/") || path.indexOf('\\') >= 0 || path.indexOf('\0') >= 0) return false;
        for (String seg : path.substring(1).split("/", -1)) {
            if (seg.isEmpty() || seg.equals(".") || seg.equals("..")) return false;
        }
        return true;
    }

    private static Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("X-Content-Type-Options", "nosniff");
        return h;
    }

    static WebResourceResponse error(int code, String reason) {
        Map<String, String> h = headers();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", code, reason, h,
                new ByteArrayInputStream(reason.getBytes()));
    }
}
