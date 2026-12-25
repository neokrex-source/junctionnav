package io.github.neokrexsource.junctionnav;

import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.os.Build;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * A still from each part of a recording, for the recordings list and the replay: a frame two
 * seconds in (or halfway, for a shorter part), at most 360 px across, as seg-001.jpg beside
 * seg-001.mp4. Made once, the first time it is asked for (or when the part is finished), then kept
 * with the part and deleted with it.
 */
final class DriveCamThumbs {

    private static final Object LOCK = new Object();
    private static final int MAX_PX = 360;

    private DriveCamThumbs() {}

    /** Where a part's still is kept. */
    static File of(File mp4) {
        String n = mp4.getName();
        return new File(mp4.getParentFile(), (n.endsWith(".mp4") ? n.substring(0, n.length() - 4) : n) + ".jpg");
    }

    /** The part's still, made now if there is none yet; null when it cannot be made. */
    static File get(File mp4) {
        File jpg = of(mp4);
        if (jpg.isFile() && jpg.length() > 0) return jpg;
        if (!mp4.isFile()) return null;
        synchronized (LOCK) {
            if (jpg.isFile() && jpg.length() > 0) return jpg;
            MediaMetadataRetriever r = new MediaMetadataRetriever();
            Bitmap frame = null;
            File tmp = new File(jpg.getParentFile(), jpg.getName() + ".tmp");
            try {
                r.setDataSource(mp4.getAbsolutePath());
                long ms = 0;
                try {
                    String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                    if (d != null) ms = Long.parseLong(d);
                } catch (NumberFormatException ignored) {
                    // Taken from the start, then.
                }
                long atUs = Math.min(2000L, Math.max(0L, ms / 2)) * 1000L;
                if (Build.VERSION.SDK_INT >= 27) {
                    frame = r.getScaledFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, MAX_PX, MAX_PX);
                } else {
                    Bitmap full = r.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (full != null) {
                        float k = Math.min(1f, (float) MAX_PX / Math.max(full.getWidth(), full.getHeight()));
                        frame = k < 1f ? Bitmap.createScaledBitmap(full, Math.round(full.getWidth() * k), Math.round(full.getHeight() * k), true) : full;
                        if (frame != full) full.recycle();
                    }
                }
                if (frame == null) return null;
                try (FileOutputStream out = new FileOutputStream(tmp)) {
                    if (!frame.compress(Bitmap.CompressFormat.JPEG, 78, out)) throw new IOException("not encoded");
                }
                if (!tmp.renameTo(jpg)) throw new IOException("not put in place");
                return jpg;
            } catch (RuntimeException | IOException e) {
                tmp.delete();
                return null;
            } finally {
                if (frame != null) frame.recycle();
                try {
                    r.release();
                } catch (Exception ignored) {
                    // Let go as far as it goes.
                }
            }
        }
    }
}
