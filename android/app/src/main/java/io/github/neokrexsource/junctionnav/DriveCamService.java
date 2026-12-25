package io.github.neokrexsource.junctionnav;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.camera.core.CameraSelector;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.video.FallbackStrategy;
import androidx.camera.video.FileOutputOptions;
import androidx.camera.video.Quality;
import androidx.camera.video.QualitySelector;
import androidx.camera.video.Recorder;
import androidx.camera.video.Recording;
import androidx.camera.video.VideoCapture;
import androidx.camera.video.VideoRecordEvent;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleService;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The drive camera: records the road through the back camera in five-minute MP4 segments, with
 * the car's GPS positions beside them, as a foreground service, so recording carries on with the
 * screen off or another app in front. Started and stopped by DriveCamPlugin; the space for three
 * hours is set aside before it starts (DriveCamStore).
 */
public class DriveCamService extends LifecycleService {

    static final String ACTION_START = "io.github.neokrexsource.junctionnav.drivecam.START";
    static final String ACTION_STOP = "io.github.neokrexsource.junctionnav.drivecam.STOP";
    static final String EXTRA_QUALITY = "quality";
    private static final String CHANNEL = "drivecam";
    private static final int NOTE_ID = 7301;

    /** What the page is told: recording or not, since when, how much, and any error. */
    interface Listener {
        void onState(JSONObject state);
    }

    static volatile Listener listener;
    private static volatile JSONObject last = idle(null);

    private final Handler main = new Handler(Looper.getMainLooper());
    private ProcessCameraProvider provider;
    private Recorder recorder;
    private Recording recording;
    private File sessionDir;
    private JSONObject session;
    private String quality = "720p";
    private int segIndex = 0;
    private long segStart = 0;
    private long startedAt = 0;
    private boolean stopping = false;
    private boolean cleaned = false;
    private BufferedWriter track;
    private int trackPoints = 0;
    private long lastFlush = 0;
    private LocationManager locations;
    private String error = null;

    private final LocationListener onLocation = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location l) {
            writePoint(l);
        }

        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        @Override
        public void onProviderEnabled(@NonNull String provider) {}

        @Override
        public void onProviderDisabled(@NonNull String provider) {}
    };

    private final Runnable nextSegment = () -> {
        if (recording != null && !stopping) recording.stop();
    };

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (cleaned) return;
            publish();
            notifyNote();
            main.postDelayed(this, 1000);
        }
    };

    static JSONObject state() {
        return last;
    }

    private static JSONObject idle(String error) {
        JSONObject s = new JSONObject();
        try {
            s.put("recording", false);
            if (error != null) s.put("error", error);
        } catch (JSONException ignored) {
            // Not with these keys.
        }
        return s;
    }

    static void start(Context ctx, String quality) {
        Intent i = new Intent(ctx, DriveCamService.class).setAction(ACTION_START).putExtra(EXTRA_QUALITY, quality);
        ContextCompat.startForegroundService(ctx, i);
    }

    static void stop(Context ctx) {
        ctx.startService(new Intent(ctx, DriveCamService.class).setAction(ACTION_STOP));
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            finish(null);
            return START_NOT_STICKY;
        }
        if (recording != null || provider != null) return START_NOT_STICKY;
        quality = intent != null && intent.getStringExtra(EXTRA_QUALITY) != null ? intent.getStringExtra(EXTRA_QUALITY) : "720p";
        if (!foreground()) {
            finish("The drive camera could not start in the foreground.");
            return START_NOT_STICKY;
        }
        begin();
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(@NonNull Intent intent) {
        super.onBind(intent);
        return null;
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** The ongoing notification, as Android asks of a service using the camera. */
    private boolean foreground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Drive camera", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while the drive camera records");
            nm.createNotificationChannel(ch);
        }
        int type = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            if (granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        }
        try {
            ServiceCompat.startForeground(this, NOTE_ID, note(), type);
            return true;
        } catch (RuntimeException e) {
            error = e.getMessage();
            return false;
        }
    }

    private Notification note() {
        int flags = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, DriveCamService.class).setAction(ACTION_STOP), flags);
        long ms = startedAt > 0 ? System.currentTimeMillis() - startedAt : 0;
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("Drive camera recording")
            .setContentText(clock(ms) + " \u00b7 kept up to 3 hours")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(open)
            .addAction(0, "Stop", stop)
            .build();
    }

    private void notifyNote() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && recording != null) nm.notify(NOTE_ID, note());
    }

    static String clock(long ms) {
        long s = ms / 1000;
        return s >= 3600 ? String.format(Locale.US, "%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60) : String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }

    /** A new drive folder, the GPS track, the camera, the first segment. */
    @SuppressLint("MissingPermission")
    private void begin() {
        String id = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        sessionDir = new File(DriveCamStore.root(this), id);
        sessionDir.mkdirs();
        session = new JSONObject();
        try {
            session.put("id", id);
            session.put("quality", quality);
            session.put("start", System.currentTimeMillis());
            session.put("segments", new JSONArray());
        } catch (JSONException ignored) {
            // Not with these keys.
        }
        DriveCamStore.writeSession(sessionDir, session);
        // Any rewrite a crash cut short leaves its half-written copy: gone.
        DriveCamStore.WORK.execute(() -> {
            for (File d : DriveCamStore.sessions(this)) Mp4FastStart.cleanUp(d);
        });
        try {
            track = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(new File(sessionDir, "track.jsonl"), true), StandardCharsets.UTF_8));
        } catch (IOException e) {
            track = null;
        }
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            locations = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            try {
                if (locations != null) {
                    String p = locations.isProviderEnabled(LocationManager.GPS_PROVIDER) || !locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.GPS_PROVIDER : LocationManager.NETWORK_PROVIDER;
                    locations.requestLocationUpdates(p, 1000L, 0f, onLocation, Looper.getMainLooper());
                    Location known = locations.getLastKnownLocation(p);
                    if (known != null && SystemClock.elapsedRealtimeNanos() - known.getElapsedRealtimeNanos() < 10_000_000_000L) writePoint(known);
                }
            } catch (RuntimeException e) {
                locations = null;
            }
        }
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                provider = future.get();
                Quality q = "1080p".equals(quality) ? Quality.FHD : "480p".equals(quality) ? Quality.SD : Quality.HD;
                QualitySelector qs = QualitySelector.from(q, FallbackStrategy.lowerQualityOrHigherThan(Quality.SD));
                recorder = new Recorder.Builder().setQualitySelector(qs).setTargetVideoEncodingBitRate(DriveCamStore.bitrate(quality)).build();
                VideoCapture<Recorder> capture = VideoCapture.withOutput(recorder);
                provider.unbindAll();
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, capture);
                startedAt = System.currentTimeMillis();
                startSegment();
                main.post(tick);
            } catch (Exception e) {
                finish("The camera could not start: " + e.getMessage());
            }
        }, ContextCompat.getMainExecutor(this));
    }

    @SuppressLint("MissingPermission")
    private void startSegment() {
        if (stopping || recorder == null) return;
        segIndex++;
        String name = String.format(Locale.US, "seg-%03d.mp4", segIndex);
        File file = new File(sessionDir, name);
        FileOutputOptions out = new FileOutputOptions.Builder(file).build();
        recording = recorder.prepareRecording(this, out).start(ContextCompat.getMainExecutor(this), (VideoRecordEvent ev) -> onEvent(ev, name, file));
        main.removeCallbacks(nextSegment);
        main.postDelayed(nextSegment, DriveCamStore.SEGMENT_MS);
    }

    private void onEvent(VideoRecordEvent ev, String name, File file) {
        if (ev instanceof VideoRecordEvent.Start) {
            segStart = System.currentTimeMillis();
            publish();
        } else if (ev instanceof VideoRecordEvent.Finalize) {
            VideoRecordEvent.Finalize f = (VideoRecordEvent.Finalize) ev;
            long ms = f.getRecordingStats().getRecordedDurationNanos() / 1_000_000L;
            long bytes = file.length();
            int err = f.getError();
            boolean kept = file.isFile() && bytes > 0 && err != VideoRecordEvent.Finalize.ERROR_NO_VALID_DATA;
            if (kept) {
                addSegment(name, segStart > 0 ? segStart : System.currentTimeMillis() - ms, ms, bytes);
                DriveCamStore.shrinkReserve(this, bytes);
                // The index in front, so the app's player can start from the first bytes, and the still for the lists.
                DriveCamStore.WORK.execute(() -> {
                    try {
                        Mp4FastStart.apply(file);
                    } catch (IOException ignored) {
                        // Left with its index at the end: the replay tries again before playing it.
                    }
                    DriveCamThumbs.get(file);
                });
            } else if (file.isFile()) {
                file.delete();
            }
            DriveCamStore.trim(this, sessionDir.getName());
            recording = null;
            segStart = 0;
            if (err == VideoRecordEvent.Finalize.ERROR_INSUFFICIENT_STORAGE) {
                finish("The phone is full: recording stopped.");
            } else if (stopping) {
                finish(null);
            } else if (err != VideoRecordEvent.Finalize.ERROR_NONE && !kept) {
                finish("Recording stopped (camera error " + err + ").");
            } else {
                startSegment();
            }
        }
    }

    private void addSegment(String name, long start, long ms, long bytes) {
        try {
            JSONObject seg = new JSONObject();
            seg.put("file", name);
            seg.put("start", start);
            seg.put("durationMs", ms);
            seg.put("bytes", bytes);
            // A segment trimmed away while this drive recorded is gone from the file already.
            JSONObject now = DriveCamStore.readSession(sessionDir);
            JSONArray segs = now.optJSONArray("segments");
            if (segs == null) segs = new JSONArray();
            segs.put(seg);
            session.put("segments", segs);
            session.put("end", start + ms);
            DriveCamStore.writeSession(sessionDir, session);
        } catch (JSONException ignored) {
            // Not with these keys.
        }
    }

    private void writePoint(Location l) {
        if (track == null) return;
        try {
            JSONObject p = new JSONObject();
            p.put("t", System.currentTimeMillis());
            p.put("lat", l.getLatitude());
            p.put("lng", l.getLongitude());
            if (l.hasSpeed()) p.put("spd", Math.round(l.getSpeed() * 10) / 10.0);
            if (l.hasBearing()) p.put("hdg", Math.round(l.getBearing()));
            if (l.hasAccuracy()) p.put("acc", Math.round(l.getAccuracy()));
            track.write(p.toString());
            track.write('\n');
            trackPoints++;
            long now = SystemClock.elapsedRealtime();
            if (now - lastFlush > 5000) {
                track.flush();
                lastFlush = now;
            }
        } catch (IOException | JSONException ignored) {
            // A point missed.
        }
    }

    private void publish() {
        JSONObject s = new JSONObject();
        try {
            s.put("recording", provider != null && !stopping);
            s.put("id", sessionDir != null ? sessionDir.getName() : JSONObject.NULL);
            s.put("quality", quality);
            s.put("startedAt", startedAt);
            s.put("elapsedMs", startedAt > 0 ? System.currentTimeMillis() - startedAt : 0);
            s.put("segments", segIndex);
            s.put("points", trackPoints);
        } catch (JSONException ignored) {
            // Not with these keys.
        }
        last = s;
        Listener l = listener;
        if (l != null) l.onState(s);
    }

    /** Stops recording: the segment being written is finished first, then everything is let go. */
    private void finish(String why) {
        if (why != null && error == null) error = why;
        if (recording != null) {
            if (!stopping) {
                stopping = true;
                main.removeCallbacks(nextSegment);
                recording.stop();
                // Should the camera never report the segment finished, let go anyway.
                main.postDelayed(() -> {
                    recording = null;
                    finish(null);
                }, 8000);
            }
            return;
        }
        if (cleaned) return;
        cleaned = true;
        stopping = true;
        main.removeCallbacks(nextSegment);
        main.removeCallbacks(tick);
        if (locations != null) {
            try {
                locations.removeUpdates(onLocation);
            } catch (RuntimeException ignored) {
                // Already gone.
            }
            locations = null;
        }
        if (track != null) {
            try {
                track.close();
            } catch (IOException ignored) {
                // Closed as far as it goes.
            }
            track = null;
        }
        if (provider != null) {
            provider.unbindAll();
            provider = null;
        }
        // A drive with no video kept (stopped at once, or the camera failed) leaves nothing.
        if (sessionDir != null && DriveCamStore.sessionMs(DriveCamStore.readSession(sessionDir)) == 0) DriveCamStore.deleteDir(sessionDir);
        DriveCamStore.releaseReserve(this);
        last = idle(error);
        Listener l = listener;
        if (l != null) l.onState(last);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (!cleaned) {
            cleaned = true;
            stopping = true;
            main.removeCallbacksAndMessages(null);
            if (recording != null) recording.stop();
            if (provider != null) provider.unbindAll();
            if (locations != null) locations.removeUpdates(onLocation);
            if (track != null) {
                try {
                    track.close();
                } catch (IOException ignored) {
                    // Closed as far as it goes.
                }
            }
            DriveCamStore.releaseReserve(this);
            last = idle(error);
            Listener l = listener;
            if (l != null) l.onState(last);
        }
        super.onDestroy();
    }
}
