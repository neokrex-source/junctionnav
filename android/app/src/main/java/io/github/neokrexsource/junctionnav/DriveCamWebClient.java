package io.github.neokrexsource.junctionnav;

import android.content.Context;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Serves the drive camera's recordings to the page at /_drivecam_/DRIVE/FILE, answering byte
 * ranges as asked (206 Partial Content), so the video player can seek anywhere (the parts have
 * their index first, see Mp4FastStart), and each part's still (seg-001.jpg, made the first time it
 * is asked for, see DriveCamThumbs). Everything else goes to Capacitor as before.
 */
public class DriveCamWebClient extends BridgeWebViewClient {

    private static final Pattern PATH = Pattern.compile("^/_drivecam_/(\\d{8}-\\d{6})/((?:seg-\\d{3,4}\\.(?:mp4|jpg))|(?:track\\.jsonl))$");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private final Context ctx;

    public DriveCamWebClient(Bridge bridge, Context ctx) {
        super(bridge);
        this.ctx = ctx.getApplicationContext();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path != null && path.startsWith("/_drivecam_/")) return serve(ctx, request);
        return super.shouldInterceptRequest(view, request);
    }

    static WebResourceResponse serve(Context ctx, WebResourceRequest request) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Accept-Ranges", "bytes");
        Matcher m = PATH.matcher(request.getUrl().getPath());
        if (!m.matches()) return empty(404, "Not Found", headers);
        File dir = new File(DriveCamStore.root(ctx), m.group(1));
        if (m.group(2).endsWith(".jpg")) {
            // A part's still: made from the part the first time it is asked for, then kept.
            File thumb = DriveCamThumbs.get(new File(dir, m.group(2).replace(".jpg", ".mp4")));
            if (thumb == null) return empty(404, "Not Found", headers);
            try {
                headers.put("Content-Length", String.valueOf(thumb.length()));
                headers.put("Cache-Control", "private, max-age=3600");
                return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new FileInputStream(thumb));
            } catch (IOException e) {
                return empty(500, "Error", headers);
            }
        }
        File f = new File(dir, m.group(2));
        if (!f.isFile()) return empty(404, "Not Found", headers);
        String mime = f.getName().endsWith(".mp4") ? "video/mp4" : "application/x-ndjson";
        long size = f.length();
        try {
            String range = null;
            for (Map.Entry<String, String> h : request.getRequestHeaders().entrySet()) if ("range".equalsIgnoreCase(h.getKey())) range = h.getValue();
            Matcher r = range != null ? RANGE.matcher(range.trim()) : null;
            if (r == null || !r.matches() || size == 0) {
                headers.put("Content-Length", String.valueOf(size));
                return new WebResourceResponse(mime, null, 200, "OK", headers, new FileInputStream(f));
            }
            long from;
            long to;
            if (r.group(1).isEmpty()) {
                // The last N bytes.
                long n = Long.parseLong(r.group(2));
                from = Math.max(0, size - n);
                to = size - 1;
            } else {
                from = Long.parseLong(r.group(1));
                to = r.group(2).isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(r.group(2)));
            }
            if (from >= size || from > to) {
                headers.put("Content-Range", "bytes */" + size);
                return empty(416, "Range Not Satisfiable", headers);
            }
            long len = to - from + 1;
            InputStream in = new FileInputStream(f);
            long skipped = 0;
            while (skipped < from) {
                long k = in.skip(from - skipped);
                if (k <= 0) break;
                skipped += k;
            }
            headers.put("Content-Range", "bytes " + from + "-" + to + "/" + size);
            headers.put("Content-Length", String.valueOf(len));
            return new WebResourceResponse(mime, null, 206, "Partial Content", headers, new Bounded(in, len));
        } catch (IOException | NumberFormatException e) {
            return empty(500, "Error", headers);
        }
    }

    /**
     * An answer with no body. Given as an empty stream, not null: with null some web views take
     * the request as not answered at all and the player fails instead of reading the status.
     */
    static WebResourceResponse empty(int status, String reason, Map<String, String> headers) {
        headers.put("Content-Length", "0");
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    /** At most `left` bytes of a stream. */
    static final class Bounded extends InputStream {

        private final InputStream in;
        private long left;

        Bounded(InputStream in, long left) {
            this.in = in;
            this.left = left;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int b = in.read();
            if (b >= 0) left--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = in.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(Integer.MAX_VALUE, Math.min(left, in.available()));
        }

        @Override
        public void close() throws IOException {
            in.close();
        }
    }
}
