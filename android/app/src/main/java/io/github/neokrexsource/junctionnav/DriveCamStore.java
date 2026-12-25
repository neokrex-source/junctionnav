package io.github.neokrexsource.junctionnav;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Where the drive camera keeps its recordings, and the space set aside for them.
 *
 * Each drive is a folder, drivecam/YYYYMMDD-HHMMSS, with its video in five-minute MP4 segments
 * (seg-001.mp4, ...), the car's positions while it recorded (track.jsonl: one JSON line per GPS
 * fix, with the phone's clock in milliseconds), and session.json: when each segment started and
 * how long it is, so a moment in the video is a moment on the track.
 *
 * At most three hours are kept: past that the oldest segments go. Before recording starts the
 * space for three hours at the chosen quality is set aside in a reserve file (.reserve, its
 * blocks allocated with posix_fallocate, so nothing else can take them); the reserve shrinks by
 * each segment as it is written, so recordings and reserve together stay at three hours' worth.
 */
final class DriveCamStore {

    /** Three hours of driving. */
    static final long KEEP_MS = 3L * 3600_000L;
    /** One segment: a crash or a full phone loses at most this much. */
    static final long SEGMENT_MS = 5L * 60_000L;
    /** Room beyond the reserve for the segment being written and the track (bytes). */
    static final long MARGIN = 64L * 1024 * 1024;
    /** Work on finished parts, one after another: the index put first, the still made. */
    static final ExecutorService WORK = Executors.newSingleThreadExecutor();

    private DriveCamStore() {}

    /** The qualities offered: name, CameraX quality, and the video bitrate asked of the encoder (bits/s). */
    static int bitrate(String quality) {
        if ("1080p".equals(quality)) return 6_000_000;
        if ("480p".equals(quality)) return 1_500_000;
        return 3_000_000;
    }

    /** Three hours of video at this quality, with the container's overhead and the track (bytes). */
    static long needBytes(String quality) {
        long video = (long) bitrate(quality) / 8L * (KEEP_MS / 1000L);
        return video + video / 33 + 4L * 1024 * 1024;
    }

    /** One segment at this quality (bytes): the room the segment being written needs beyond the reserve. */
    static long segmentBytes(String quality) {
        return (long) bitrate(quality) / 8L * (SEGMENT_MS / 1000L) * 105 / 100;
    }

    static File root(Context ctx) {
        File ext = ctx.getExternalFilesDir(null);
        File dir = new File(ext != null ? ext : ctx.getFilesDir(), "drivecam");
        if (!dir.isDirectory()) dir.mkdirs();
        return dir;
    }

    static File reserveFile(Context ctx) {
        return new File(root(ctx), ".reserve");
    }

    /** The drives, oldest first. */
    static List<File> sessions(Context ctx) {
        File[] dirs = root(ctx).listFiles((f) -> f.isDirectory() && f.getName().matches("\\d{8}-\\d{6}"));
        List<File> out = new ArrayList<>();
        if (dirs == null) return out;
        Arrays.sort(dirs, (a, b) -> a.getName().compareTo(b.getName()));
        out.addAll(Arrays.asList(dirs));
        return out;
    }

    static JSONObject readSession(File dir) {
        File f = new File(dir, "session.json");
        try {
            if (f.isFile()) {
                byte[] b = new byte[(int) f.length()];
                try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
                    int off = 0;
                    while (off < b.length) {
                        int n = in.read(b, off, b.length - off);
                        if (n < 0) break;
                        off += n;
                    }
                }
                return new JSONObject(new String(b, StandardCharsets.UTF_8));
            }
        } catch (IOException | JSONException ignored) {
            // A session.json cut short by a crash: rebuilt from the files below.
        }
        JSONObject s = new JSONObject();
        try {
            s.put("id", dir.getName());
            s.put("segments", new JSONArray());
        } catch (JSONException ignored) {
            // Not with these keys.
        }
        return s;
    }

    /** Written whole to a new file, then put in place, so a crash leaves the old one or the new one. */
    static void writeSession(File dir, JSONObject s) {
        File tmp = new File(dir, "session.json.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(s.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (IOException e) {
            return;
        }
        tmp.renameTo(new File(dir, "session.json"));
    }

    /** Bytes of video kept, all drives. */
    static long storedBytes(Context ctx) {
        long n = 0;
        for (File d : sessions(ctx)) {
            File[] segs = d.listFiles((f) -> f.getName().endsWith(".mp4"));
            if (segs != null) for (File f : segs) n += f.length();
        }
        return n;
    }

    /** Milliseconds of video kept, all drives. */
    static long storedMs(Context ctx) {
        long n = 0;
        for (File d : sessions(ctx)) n += sessionMs(readSession(d));
        return n;
    }

    static long sessionMs(JSONObject s) {
        JSONArray segs = s.optJSONArray("segments");
        long n = 0;
        if (segs != null) for (int i = 0; i < segs.length(); i++) n += segs.optJSONObject(i) != null ? segs.optJSONObject(i).optLong("durationMs") : 0;
        return n;
    }

    /**
     * Past three hours, the oldest segments go (and a drive left with none, with its track).
     * `keep` is the drive being recorded, whose segment being written is never touched.
     * Returns the bytes freed.
     */
    static long trim(Context ctx, String keep) {
        long freed = 0;
        long total = storedMs(ctx);
        for (File d : sessions(ctx)) {
            if (total <= KEEP_MS) break;
            JSONObject s = readSession(d);
            JSONArray segs = s.optJSONArray("segments");
            JSONArray left = new JSONArray();
            if (segs != null) {
                for (int i = 0; i < segs.length(); i++) {
                    JSONObject seg = segs.optJSONObject(i);
                    if (seg == null) continue;
                    if (total > KEEP_MS) {
                        File f = new File(d, seg.optString("file"));
                        freed += f.length();
                        f.delete();
                        DriveCamThumbs.of(f).delete();
                        total -= seg.optLong("durationMs");
                    } else {
                        left.put(seg);
                    }
                }
            }
            if (left.length() == 0 && !d.getName().equals(keep)) {
                freed += deleteDir(d);
            } else {
                try {
                    s.put("segments", left);
                } catch (JSONException ignored) {
                    // Not with this key.
                }
                writeSession(d, s);
            }
        }
        return freed;
    }

    static long deleteDir(File d) {
        long n = 0;
        File[] fs = d.listFiles();
        if (fs != null) {
            for (File f : fs) {
                n += f.length();
                f.delete();
            }
        }
        d.delete();
        return n;
    }

    /** Free space for the drive camera: what other apps could use, plus its own reserve. */
    static long freeBytes(Context ctx) {
        File r = reserveFile(ctx);
        return root(ctx).getUsableSpace() + (r.isFile() ? r.length() : 0);
    }

    /** The space three hours need beyond what is already recorded (recordings past three hours make way). */
    static long reserveTarget(Context ctx, String quality) {
        return Math.max(0, needBytes(quality) - storedBytes(ctx));
    }

    /** Whether three hours at this quality fit: the reserve, plus the segment being written and a margin. */
    static boolean fits(Context ctx, String quality) {
        return freeBytes(ctx) >= reserveTarget(ctx, quality) + segmentBytes(quality) + MARGIN;
    }

    /**
     * Sets the reserve to `size` bytes. Growing it allocates real blocks (posix_fallocate), so the
     * space is taken now; where the file system cannot do that, the file is only sized and false
     * comes back (the space was checked, not held).
     */
    static boolean setReserve(Context ctx, long size) throws IOException {
        File f = reserveFile(ctx);
        try (RandomAccessFile raf = new RandomAccessFile(f, "rw")) {
            long now = raf.length();
            if (size <= 0) {
                raf.setLength(0);
                return true;
            }
            if (size < now) {
                raf.setLength(size);
                return true;
            }
            try {
                Os.posix_fallocate(raf.getFD(), 0, size);
                return true;
            } catch (ErrnoException e) {
                if (e.errno == android.system.OsConstants.ENOSPC) throw new IOException("ENOSPC", e);
                raf.setLength(size);
                return false;
            }
        }
    }

    /** After a segment is written: the reserve gives up as much as the segment took. */
    static void shrinkReserve(Context ctx, long bytes) {
        File f = reserveFile(ctx);
        if (!f.isFile() || bytes <= 0) return;
        try (RandomAccessFile raf = new RandomAccessFile(f, "rw")) {
            raf.setLength(Math.max(0, raf.length() - bytes));
        } catch (IOException ignored) {
            // Left as it is; it goes when recording stops.
        }
    }

    static void releaseReserve(Context ctx) {
        reserveFile(ctx).delete();
    }
}
