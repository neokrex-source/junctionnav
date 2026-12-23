package io.github.neokrexsource.junctionnav;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The page's side of the drive camera (DriveCamService): whether three hours fit, start, stop,
 * the drives kept, deleting one, and saving one to the phone's videos. Recordings are read by the
 * page at /_drivecam_/... (DriveCamWebClient), with byte ranges, so the video can seek.
 */
@CapacitorPlugin(
    name = "DriveCam",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notifications"),
    }
)
public class DriveCamPlugin extends Plugin {

    static JSObject js(JSONObject o) {
        try {
            return JSObject.fromJSONObject(o);
        } catch (JSONException e) {
            return new JSObject();
        }
    }

    @Override
    public void load() {
        DriveCamService.listener = (state) -> notifyListeners("state", js(state));
    }

    @Override
    protected void handleOnDestroy() {
        DriveCamService.listener = null;
    }

    private String quality(PluginCall call) {
        String q = call.getString("quality", "720p");
        return "1080p".equals(q) || "480p".equals(q) ? q : "720p";
    }

    private JSObject space(String quality) {
        JSObject r = new JSObject();
        r.put("quality", quality);
        r.put("free", DriveCamStore.freeBytes(getContext()));
        r.put("need", DriveCamStore.needBytes(quality));
        r.put("reserve", DriveCamStore.reserveTarget(getContext(), quality));
        r.put("slack", DriveCamStore.segmentBytes(quality) + DriveCamStore.MARGIN);
        r.put("stored", DriveCamStore.storedBytes(getContext()));
        r.put("storedMs", DriveCamStore.storedMs(getContext()));
        r.put("fits", DriveCamStore.fits(getContext(), quality));
        return r;
    }

    /** Whether three hours at a quality fit on the phone, and the numbers. */
    @PluginMethod
    public void space(PluginCall call) {
        call.resolve(space(quality(call)));
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(js(DriveCamService.state()));
    }

    /**
     * Starts recording: the camera permission (asked if need be), then the space for three hours
     * set aside, then the service. Rejected with code NO_SPACE or NO_CAMERA, with the numbers.
     */
    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "afterCamera");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void afterCamera(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("The drive camera needs the camera permission.", "NO_CAMERA");
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        if (DriveCamService.state().optBoolean("recording")) {
            call.resolve(js(DriveCamService.state()));
            return;
        }
        String q = quality(call);
        JSObject sp = space(q);
        if (!sp.optBoolean("fits")) {
            call.reject("Not enough space for 3 hours of recording.", "NO_SPACE", null, sp);
            return;
        }
        boolean held;
        try {
            held = DriveCamStore.setReserve(getContext(), DriveCamStore.reserveTarget(getContext(), q));
        } catch (IOException e) {
            DriveCamStore.releaseReserve(getContext());
            call.reject("Not enough space for 3 hours of recording.", "NO_SPACE", null, space(q));
            return;
        }
        DriveCamService.start(getContext(), q);
        sp.put("reserved", held);
        call.resolve(sp);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        DriveCamService.stop(getContext());
        call.resolve();
    }

    /** The drives kept, newest first: segments (served at /_drivecam_/id/file), times, sizes. */
    @PluginMethod
    public void list(PluginCall call) {
        JSArray out = new JSArray();
        String recording = DriveCamService.state().optBoolean("recording") ? DriveCamService.state().optString("id") : "";
        java.util.List<File> dirs = DriveCamStore.sessions(getContext());
        for (int i = dirs.size() - 1; i >= 0; i--) {
            File d = dirs.get(i);
            JSONObject s = DriveCamStore.readSession(d);
            JSObject o = new JSObject();
            o.put("id", d.getName());
            o.put("quality", s.optString("quality", ""));
            o.put("start", s.optLong("start"));
            o.put("end", s.optLong("end"));
            o.put("durationMs", DriveCamStore.sessionMs(s));
            o.put("recording", d.getName().equals(recording));
            long bytes = 0;
            JSArray segs = new JSArray();
            JSONArray in = s.optJSONArray("segments");
            if (in != null) {
                for (int k = 0; k < in.length(); k++) {
                    JSONObject seg = in.optJSONObject(k);
                    if (seg == null) continue;
                    File f = new File(d, seg.optString("file"));
                    if (!f.isFile()) continue;
                    JSObject g = new JSObject();
                    g.put("url", "/_drivecam_/" + d.getName() + "/" + f.getName());
                    g.put("start", seg.optLong("start"));
                    g.put("durationMs", seg.optLong("durationMs"));
                    g.put("bytes", f.length());
                    bytes += f.length();
                    segs.put(g);
                }
            }
            o.put("segments", segs);
            o.put("bytes", bytes);
            File track = new File(d, "track.jsonl");
            o.put("track", track.isFile() ? "/_drivecam_/" + d.getName() + "/track.jsonl" : JSONObject.NULL);
            out.put(o);
        }
        JSObject r = new JSObject();
        r.put("drives", out);
        r.put("storedMs", DriveCamStore.storedMs(getContext()));
        r.put("stored", DriveCamStore.storedBytes(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id", "");
        if (!id.matches("\\d{8}-\\d{6}")) {
            call.reject("No such drive.");
            return;
        }
        if (id.equals(DriveCamService.state().optString("id")) && DriveCamService.state().optBoolean("recording")) {
            call.reject("That drive is still recording.");
            return;
        }
        DriveCamStore.deleteDir(new File(DriveCamStore.root(getContext()), id));
        call.resolve();
    }

    /** Copies a drive's segments to the phone's videos (Movies/JunctionNav), where they stay past three hours. */
    @PluginMethod
    public void saveToPhone(PluginCall call) {
        String id = call.getString("id", "");
        if (!id.matches("\\d{8}-\\d{6}")) {
            call.reject("No such drive.");
            return;
        }
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("Saving to the phone's videos needs Android 10 or newer.");
            return;
        }
        File dir = new File(DriveCamStore.root(getContext()), id);
        new Thread(() -> {
            int n = 0;
            try {
                JSONArray segs = DriveCamStore.readSession(dir).optJSONArray("segments");
                ContentResolver cr = getContext().getContentResolver();
                for (int i = 0; segs != null && i < segs.length(); i++) {
                    File f = new File(dir, segs.getJSONObject(i).optString("file"));
                    if (!f.isFile()) continue;
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Video.Media.DISPLAY_NAME, "JunctionNav-" + id + "-" + f.getName());
                    v.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
                    v.put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/JunctionNav");
                    v.put(MediaStore.Video.Media.IS_PENDING, 1);
                    Uri uri = cr.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) continue;
                    try (InputStream in = new FileInputStream(f); OutputStream out = cr.openOutputStream(uri)) {
                        if (out == null) continue;
                        byte[] buf = new byte[1 << 16];
                        int r;
                        while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
                    }
                    v.clear();
                    v.put(MediaStore.Video.Media.IS_PENDING, 0);
                    cr.update(uri, v, null, null);
                    n++;
                }
                JSObject r = new JSObject();
                r.put("saved", n);
                call.resolve(r);
            } catch (IOException | JSONException | RuntimeException e) {
                call.reject("Could not save to the phone's videos: " + e.getMessage());
            }
        }).start();
    }
}
