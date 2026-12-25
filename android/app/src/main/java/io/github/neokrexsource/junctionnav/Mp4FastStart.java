package io.github.neokrexsource.junctionnav;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.List;

/**
 * Puts an MP4's index (its moov box) in front of its video (the mdat box), as streaming sites do
 * ("fast start"). The camera writes the index last, after up to a few hundred megabytes of video:
 * the phone's own player jumps to the end of the file to read it, but the app's player reads the
 * recording through the web view and must fetch the far end of the file before it can show a
 * frame, which on a long part can fail. With the index first it starts from the first bytes.
 *
 * The file is rewritten to a new one beside it (the index, then everything else as it was, the
 * index's chunk offsets moved on by its size) and put in place by a rename, so a crash leaves the
 * old file or the new one, never half of each. Nothing is changed when the index is already first
 * or the file is not one this understands.
 */
final class Mp4FastStart {

    /** One conversion at a time, app-wide (the recorder and the replay may both ask). */
    static final Object LOCK = new Object();
    /** A larger index than this is not a drive camera part. */
    private static final long MAX_MOOV = 64L * 1024 * 1024;

    private Mp4FastStart() {}

    /** A top-level box: its type, where it starts, its size. */
    static final class Box {
        final String type;
        final long offset;
        final long size;

        Box(String type, long offset, long size) {
            this.type = type;
            this.offset = offset;
            this.size = size;
        }

        long end() {
            return offset + size;
        }
    }

    /** The file's top-level boxes, or null when it is not a whole MP4 (cut short, or not one at all). */
    static List<Box> boxes(RandomAccessFile f) throws IOException {
        List<Box> out = new ArrayList<>();
        long len = f.length();
        long at = 0;
        byte[] head = new byte[16];
        while (at < len) {
            if (len - at < 8) return null;
            f.seek(at);
            f.readFully(head, 0, 8);
            long size = u32(head, 0);
            String type = new String(head, 4, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            if (size == 1) {
                if (len - at < 16) return null;
                f.readFully(head, 8, 8);
                size = u64(head, 8);
            } else if (size == 0) {
                size = len - at;
            }
            if (size < 8 || at + size > len) return null;
            out.add(new Box(type, at, size));
            at += size;
        }
        return out;
    }

    /** Whether the index comes after the video, so the file would be rewritten. */
    static boolean needed(File file) {
        try (RandomAccessFile f = new RandomAccessFile(file, "r")) {
            List<Box> bs = boxes(f);
            return bs != null && plan(bs) != null;
        } catch (IOException e) {
            return false;
        }
    }

    /** [ftyp, moov, first box after ftyp] when moov comes after mdat; null otherwise. */
    private static Box[] plan(List<Box> bs) {
        if (bs.isEmpty() || !"ftyp".equals(bs.get(0).type)) return null;
        int moov = -1;
        int mdat = -1;
        for (int i = 0; i < bs.size(); i++) {
            if ("moov".equals(bs.get(i).type) && moov < 0) moov = i;
            if ("mdat".equals(bs.get(i).type) && mdat < 0) mdat = i;
        }
        if (moov < 0 || mdat < 0 || moov < mdat || bs.get(moov).size > MAX_MOOV) return null;
        return new Box[] { bs.get(0), bs.get(moov), bs.get(1) };
    }

    /**
     * Rewrites `file` with its index first. True when it was rewritten; false when there was
     * nothing to do or it could not be (the file is then as it was).
     */
    static boolean apply(File file) throws IOException {
        synchronized (LOCK) {
            File tmp = new File(file.getParentFile(), file.getName() + ".faststart");
            try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
                List<Box> bs = boxes(in);
                if (bs == null) return false;
                Box[] p = plan(bs);
                if (p == null) return false;
                Box ftyp = p[0];
                Box moov = p[1];
                byte[] index = new byte[(int) moov.size];
                in.seek(moov.offset);
                in.readFully(index);
                // Everything after ftyp moves on by the index's size: so do the chunk offsets.
                if (!shift(index, 0, index.length, moov.size, true)) return false;
                long len = in.length();
                try (FileOutputStream os = new FileOutputStream(tmp)) {
                    FileChannel src = in.getChannel();
                    FileChannel dst = os.getChannel();
                    copy(src, dst, 0, ftyp.end());
                    dst.write(ByteBuffer.wrap(index));
                    copy(src, dst, ftyp.end(), moov.offset);
                    copy(src, dst, moov.end(), len);
                    os.getFD().sync();
                    if (dst.size() != len) throw new IOException("rewritten file is " + dst.size() + " bytes, not " + len);
                }
            } catch (IOException e) {
                tmp.delete();
                throw e;
            }
            if (!tmp.renameTo(file)) {
                tmp.delete();
                throw new IOException("could not put the rewritten file in place");
            }
            return true;
        }
    }

    /** A rewrite (or a still) cut short by a crash leaves its new file: gone. Waits for any rewrite under way. */
    static void cleanUp(File dir) {
        synchronized (LOCK) {
            File[] left = dir.listFiles((f) -> f.getName().endsWith(".faststart") || f.getName().endsWith(".jpg.tmp"));
            if (left != null) for (File f : left) f.delete();
        }
    }

    /** Boxes that hold others on the way to the chunk offsets. */
    private static boolean container(String type) {
        return "moov".equals(type) || "trak".equals(type) || "mdia".equals(type) || "minf".equals(type) || "stbl".equals(type);
    }

    /**
     * Adds `delta` to every chunk offset (stco, co64) in the boxes within b[from, to). `top` is
     * the moov box itself (its header is skipped). False when an offset would no longer fit.
     */
    static boolean shift(byte[] b, int from, int to, long delta, boolean top) {
        int at = from;
        if (top) {
            long size = u32(b, at);
            at += size == 1 ? 16 : 8;
        }
        while (at + 8 <= to) {
            long size = u32(b, at);
            String type = new String(b, at + 4, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            int head = 8;
            if (size == 1) {
                if (at + 16 > to) return false;
                size = u64(b, at + 8);
                head = 16;
            } else if (size == 0) {
                size = to - at;
            }
            if (size < head || at + size > to) return false;
            int end = (int) (at + size);
            if (container(type)) {
                if (!shift(b, at + head, end, delta, false)) return false;
            } else if ("stco".equals(type)) {
                int n = (int) u32(b, at + head + 4);
                int p = at + head + 8;
                if (p + 4L * n > end) return false;
                for (int k = 0; k < n; k++, p += 4) {
                    long v = u32(b, p) + delta;
                    if (v > 0xFFFFFFFFL) return false;
                    put32(b, p, v);
                }
            } else if ("co64".equals(type)) {
                int n = (int) u32(b, at + head + 4);
                int p = at + head + 8;
                if (p + 8L * n > end) return false;
                for (int k = 0; k < n; k++, p += 8) put64(b, p, u64(b, p) + delta);
            }
            at = end;
        }
        return true;
    }

    private static void copy(FileChannel src, FileChannel dst, long from, long to) throws IOException {
        long at = from;
        while (at < to) {
            long n = src.transferTo(at, Math.min(to - at, 8L * 1024 * 1024), dst);
            if (n <= 0) throw new IOException("copy stopped at " + at);
            at += n;
        }
    }

    static long u32(byte[] b, int at) {
        return ((b[at] & 0xFFL) << 24) | ((b[at + 1] & 0xFFL) << 16) | ((b[at + 2] & 0xFFL) << 8) | (b[at + 3] & 0xFFL);
    }

    static long u64(byte[] b, int at) {
        return (u32(b, at) << 32) | u32(b, at + 4);
    }

    static void put32(byte[] b, int at, long v) {
        b[at] = (byte) (v >>> 24);
        b[at + 1] = (byte) (v >>> 16);
        b[at + 2] = (byte) (v >>> 8);
        b[at + 3] = (byte) v;
    }

    static void put64(byte[] b, int at, long v) {
        put32(b, at, v >>> 32);
        put32(b, at + 4, v);
    }
}
