/**
 * The drive camera: records the road while driving (Android app), with the car's GPS track beside
 * the video, so a replay shows where the car was on the map at each moment. At most three hours
 * are kept (the oldest goes first), and the space for three hours is set aside before recording.
 */

/** off: never; ask: a question before a drive starts or carries on after a break; auto: always while driving. */
export type DriveCamMode = 'off' | 'ask' | 'auto';
export type DriveCamQuality = '480p' | '720p' | '1080p';

export const DRIVE_CAM_MODES: [DriveCamMode, string][] = [
  ['off', 'Off'],
  ['ask', 'Ask before each drive'],
  ['auto', 'Record every drive automatically'],
];

/** The video bitrate asked of the camera (bits per second), as DriveCamStore.java has it. */
export const BITRATE: Record<DriveCamQuality, number> = { '480p': 1_500_000, '720p': 3_000_000, '1080p': 6_000_000 };
export const QUALITY_LABEL: Record<DriveCamQuality, string> = { '480p': 'Standard (480p)', '720p': 'HD (720p)', '1080p': 'Full HD (1080p)' };

/** Three hours, the most kept. */
export const KEEP_MS = 3 * 3600_000;
/** A break this long (standing at an R&R, a petrol station, a car park) pauses recording. */
export const REST_PAUSE_MS = 2 * 60_000;

/** Three hours at a quality, with the container's overhead and the track (bytes), as DriveCamStore.java has it. */
export function needBytes(q: DriveCamQuality): number {
  const video = (BITRATE[q] / 8) * (KEEP_MS / 1000);
  return video + Math.floor(video / 33) + 4 * 1024 * 1024;
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  return `${Math.max(0, Math.round(n / 1e3))} kB`;
}

/** "1 h 05 min", "12 min", "40 s". */
export function formatSpan(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** "4:07" or "1:04:07", for the recording clock. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** Whether three hours at a quality fit, as the phone answers. */
export interface DriveCamSpace {
  quality: DriveCamQuality;
  free: number;
  need: number;
  /** The part of `need` not already taken by recordings kept (those make way past three hours). */
  reserve: number;
  /** Room needed beyond the reserve: the segment being written and a margin. */
  slack: number;
  stored: number;
  storedMs: number;
  fits: boolean;
  /** After start: whether the space is held (allocated), not only checked. */
  reserved?: boolean;
}

export interface DriveCamState {
  recording: boolean;
  id?: string;
  quality?: DriveCamQuality;
  startedAt?: number;
  elapsedMs?: number;
  segments?: number;
  points?: number;
  error?: string;
}

export interface DriveSegment {
  /** Where the page reads it (/_drivecam_/drive/seg-001.mp4). */
  url: string;
  /** The phone's clock when it started (ms). */
  start: number;
  durationMs: number;
  bytes: number;
  /** A still from it (/_drivecam_/drive/seg-001.jpg), made on the phone the first time it is asked for. */
  thumb?: string;
}

/** A part's still: the one the phone gives, else beside the video with the same name. */
export function thumbOf(s: DriveSegment): string {
  return s.thumb ?? s.url.replace(/\.(mp4|webm)$/, '.jpg');
}

/** A part's file name (seg-001.mp4). */
export function fileOf(s: DriveSegment): string {
  return s.url.slice(s.url.lastIndexOf('/') + 1);
}

export interface DriveRecording {
  id: string;
  quality: string;
  start: number;
  end: number;
  durationMs: number;
  bytes: number;
  recording: boolean;
  segments: DriveSegment[];
  /** The GPS track (JSON lines), or null. */
  track: string | null;
}

export interface DriveCamApi {
  /** A stand-in for the browser checks (no camera); simulated drives may record with it. */
  readonly fake?: boolean;
  space(o: { quality: DriveCamQuality }): Promise<DriveCamSpace>;
  start(o: { quality: DriveCamQuality }): Promise<DriveCamSpace>;
  stop(): Promise<void>;
  status(): Promise<DriveCamState>;
  list(): Promise<{ drives: DriveRecording[]; storedMs: number; stored: number }>;
  remove(o: { id: string }): Promise<void>;
  saveToPhone(o: { id: string }): Promise<{ saved: number }>;
  /** Before playing a part (or all, without `file`): its index first, so the app's player can start it from its first bytes. */
  prepare?(o: { id: string; file?: string }): Promise<{ converted: number; failed: number }>;
  /** One part in the phone's own video player. */
  openVideo?(o: { id: string; file: string }): Promise<void>;
  onState(cb: (s: DriveCamState) => void): void;
  requestNotifications?(): Promise<void>;
}

/** A failed start: no space (with the numbers), no camera permission, or something else. */
export interface DriveCamError {
  code: 'NO_SPACE' | 'NO_CAMERA' | 'OTHER';
  message: string;
  space?: DriveCamSpace;
}
