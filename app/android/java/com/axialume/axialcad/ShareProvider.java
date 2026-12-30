package com.axialume.axialcad;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;
import java.util.Locale;

/**
 * Not exported; other apps get in only through per-URI grants.
 * content://com.axialume.axialcad.share/share/TOKEN/NAME   read only (files being shared)
 * content://com.axialume.axialcad.share/capture/TOKEN/NAME writable (camera output for a file input)
 */
public final class ShareProvider extends ContentProvider {
    static final String AUTHORITY = "com.axialume.axialcad.share";

    static Uri uriFor(String area, String token, String name) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY)
                .appendPath(area).appendPath(token).appendPath(name).build();
    }

    static File fileFor(Context c, String area, String token, String name) {
        return new File(new File(new File(c.getCacheDir(), area), token), name);
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        List<String> s = uri.getPathSegments();
        if (s.size() != 3 || !(s.get(0).equals("share") || s.get(0).equals("capture"))
                || !s.get(1).matches("[0-9a-f]{32}")
                || s.get(2).contains("/") || s.get(2).equals("..") || s.get(2).equals(".")) {
            throw new FileNotFoundException("bad uri");
        }
        return fileFor(getContext(), s.get(0), s.get(1), s.get(2));
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = resolve(uri);
        if (!"r".equals(mode)) {
            if (!"capture".equals(uri.getPathSegments().get(0))) throw new SecurityException("read only");
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.parseMode(mode));
        }
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File f;
        try { f = resolve(uri); } catch (FileNotFoundException e) { return null; }
        String[] cols = projection != null ? projection
                : new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols, 1);
        if (!f.exists()) return c;
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
        }
        c.addRow(row);
        return c;
    }

    @Override public String getType(Uri uri) {
        String n = uri.getLastPathSegment();
        if (n == null) return "application/octet-stream";
        String t = MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(n.substring(n.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
        return t != null ? t : "application/octet-stream";
    }

    @Override public boolean onCreate() { return true; }
    @Override public Uri insert(Uri uri, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
