package com.axialume.axialcad;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/** Files going into the page: queued until window.__axial exists, then streamed in 512 KB chunks. */
final class Transfers {
    private static final int CHUNK = 512 * 1024;
    private static final SecureRandom RANDOM = new SecureRandom();

    static final class Item {
        final String id = token();
        /** null for the marker that ends a pick */
        final Uri uri;
        final String pickIds;
        Item(Uri uri) { this.uri = uri; this.pickIds = null; }
        Item(String pickIds) { this.uri = null; this.pickIds = pickIds; }
    }

    private final Context context;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    // UI thread only
    private final ArrayDeque<Item> queue = new ArrayDeque<>();
    private WebView web;
    private boolean ready;
    private boolean sending;
    private boolean polling;
    private volatile int generation;
    private volatile Semaphore ack;

    Transfers(Context context) { this.context = context.getApplicationContext(); }

    static String token() {
        byte[] b = new byte[16];
        RANDOM.nextBytes(b);
        StringBuilder s = new StringBuilder(32);
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    static String quote(String s) {
        if (s == null) return "null";
        return JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    /** A new document is loading (or a new WebView): whatever was in flight restarts later. */
    void reset(WebView view) {
        web = view;
        ready = false;
        generation++;
        Semaphore s = ack;
        if (s != null) s.release();
    }

    void pageReady() {
        ready = true;
        pump();
    }

    boolean isReady() { return ready; }

    ArrayList<String> pendingUris() {
        ArrayList<String> out = new ArrayList<>();
        for (Item i : queue) if (i.uri != null) out.add(i.uri.toString());
        return out;
    }

    /** picked: these answer openFiles(), so the page hears pickDone(ids) after the last openEnd. */
    void add(List<Uri> uris, boolean picked) {
        JSONArray ids = new JSONArray();
        for (Uri u : uris) {
            Item i = new Item(u);
            ids.put(i.id);
            queue.add(i);
        }
        if (picked) queue.add(new Item(ids.toString()));
        pump();
        poll();
    }

    /** window.__axial.fn(args), if the page has one. */
    void call(String fn, String args) {
        if (web != null) {
            web.evaluateJavascript("window.__axial&&window.__axial." + fn + "&&window.__axial." + fn + "(" + args + ")", null);
        }
    }

    /** The page signals readiness by defining window.__axial (or calling AxialNative.ready()). */
    void poll() {
        if (polling || ready) return;
        polling = true;
        ui.post(new Runnable() {
            @Override public void run() {
                if (ready || queue.isEmpty() || web == null) { polling = false; return; }
                web.evaluateJavascript("!!(window.__axial&&window.__axial.openBegin)", r -> {
                    if ("true".equals(r)) pageReady();
                });
                ui.postDelayed(this, 250);
            }
        });
    }

    private void pump() {
        if (!ready || sending || queue.isEmpty() || web == null) return;
        Item item = queue.peek();
        if (item.uri == null) {
            queue.poll();
            call("pickDone", item.pickIds);
            pump();
            return;
        }
        sending = true;
        WebView target = web;
        int gen = generation;
        worker.execute(() -> {
            send(item, target, gen);
            ui.post(() -> {
                sending = false;
                if (gen == generation) queue.poll();
                pump();
                poll();
            });
        });
    }

    private void send(Item item, WebView target, int gen) {
        String id = quote(item.id);
        File tmp = new File(dir("xfer"), "in-" + item.id);
        boolean begun = false;
        try {
            String name = nameOf(item.uri);
            // Spool first so the size is exact whatever the provider claims.
            try (InputStream in = context.getContentResolver().openInputStream(item.uri);
                 OutputStream out = new FileOutputStream(tmp)) {
                if (in == null) throw new IOException("The file could not be opened");
                copy(in, out);
            } catch (IOException | RuntimeException e) {
                if (eval(target, gen, "openBegin", id + "," + quote(name) + ",0")) {
                    eval(target, gen, "openEnd", id + ",false," + quote(message(e)));
                }
                return;
            }
            if (!eval(target, gen, "openBegin", id + "," + quote(name) + "," + tmp.length())) return;
            begun = true;
            byte[] buf = new byte[CHUNK];
            try (InputStream in = new FileInputStream(tmp)) {
                int n;
                while ((n = fill(in, buf)) > 0) {
                    String b64 = Base64.encodeToString(buf, 0, n, Base64.NO_WRAP);
                    if (!eval(target, gen, "openChunk", id + ",\"" + b64 + "\"")) return;
                }
            }
            eval(target, gen, "openEnd", id + ",true,null");
        } catch (IOException | RuntimeException e) {
            if (begun) eval(target, gen, "openEnd", id + ",false," + quote(message(e)));
        } finally {
            tmp.delete();
        }
    }

    private static String message(Exception e) {
        return e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
    }

    /** Evaluates and waits for the result: this is the backpressure. */
    private boolean eval(WebView target, int gen, String fn, String args) {
        Semaphore s = new Semaphore(0);
        ack = s;
        if (gen != generation) return false;
        String js = "window.__axial&&window.__axial." + fn + "(" + args + ")";
        ui.post(() -> {
            if (gen == generation) target.evaluateJavascript(js, r -> s.release());
        });
        try {
            return s.tryAcquire(60, TimeUnit.SECONDS) && gen == generation;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private String nameOf(Uri uri) {
        String name = null;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = context.getContentResolver()
                    .query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (RuntimeException ignored) {
                // fall back to the path
            }
        }
        if (name == null) name = uri.getLastPathSegment();
        return safeName(name);
    }

    static String safeName(String name) {
        if (name == null) name = "file";
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        name = name.replaceAll("[\\x00-\\x1f\\x7f:*?\"<>|]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) return "file";
        // stay under the 255-byte file name limit, keeping the extension
        int dot = name.lastIndexOf('.');
        String ext = dot > 0 && name.length() - dot <= 16 ? name.substring(dot) : "";
        String stem = name.substring(0, name.length() - ext.length());
        while (stem.length() > 1 && (stem + ext).getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 200) {
            stem = stem.substring(0, stem.offsetByCodePoints(stem.length(), -1));
        }
        return stem + ext;
    }

    File dir(String name) {
        File d = new File(context.getCacheDir(), name);
        d.mkdirs();
        return d;
    }

    private static int fill(InputStream in, byte[] buf) throws IOException {
        int n = 0;
        while (n < buf.length) {
            int r = in.read(buf, n, buf.length - n);
            if (r < 0) break;
            n += r;
        }
        return n;
    }

    static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    static void delete(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) delete(k);
        f.delete();
    }
}
