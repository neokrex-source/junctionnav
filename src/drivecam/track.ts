/**
 * A recorded drive's GPS track and its video side by side: where the car was at a moment of the
 * video, and which moment of the video a point on the map is. The track and the video share the
 * phone's clock (milliseconds); the video is a list of segments, each with when it started.
 */
import type { LngLat } from '../geo/geo';
import { bearing, haversine } from '../geo/geo';
import type { DriveSegment } from './types';

export interface TrackPoint {
  /** The phone's clock (ms). */
  t: number;
  lngLat: LngLat;
  /** m/s, when the GPS gave it. */
  speed?: number;
  heading?: number;
}

/** The track file: one JSON object a line ({t, lat, lng, spd, hdg, acc}); bad lines are skipped. */
export function parseTrack(text: string): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    try {
      const o = JSON.parse(l) as { t?: unknown; lat?: unknown; lng?: unknown; spd?: unknown; hdg?: unknown };
      const t = Number(o.t);
      const lat = Number(o.lat);
      const lng = Number(o.lng);
      if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      out.push({ t, lngLat: [lng, lat], ...(Number.isFinite(Number(o.spd)) && o.spd != null ? { speed: Number(o.spd) } : {}), ...(Number.isFinite(Number(o.hdg)) && o.hdg != null ? { heading: Number(o.hdg) } : {}) });
    } catch {
      // A line cut short by the phone stopping: skipped.
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** Track length (m). */
export function trackLength(track: TrackPoint[]): number {
  let d = 0;
  for (let i = 1; i < track.length; i++) d += haversine(track[i - 1].lngLat, track[i].lngLat);
  return d;
}

export interface TrackSample {
  lngLat: LngLat;
  /** Degrees from north, the way the car was going. */
  heading: number;
  /** m/s, or null. */
  speed: number | null;
  /** Further than 10 s from a GPS point (in a tunnel, before the first fix). */
  stale: boolean;
}

/** Where the car was at a moment: between the two points around it, in proportion. */
export function sampleAt(track: TrackPoint[], t: number): TrackSample | null {
  if (!track.length) return null;
  if (t <= track[0].t) return { lngLat: track[0].lngLat, heading: headingAt(track, 0), speed: track[0].speed ?? null, stale: track[0].t - t > 10_000 };
  const last = track.length - 1;
  if (t >= track[last].t) return { lngLat: track[last].lngLat, heading: headingAt(track, last), speed: track[last].speed ?? null, stale: t - track[last].t > 10_000 };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[hi];
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  const lngLat: LngLat = [a.lngLat[0] + (b.lngLat[0] - a.lngLat[0]) * f, a.lngLat[1] + (b.lngLat[1] - a.lngLat[1]) * f];
  const moved = haversine(a.lngLat, b.lngLat) > 2;
  // Fixes without a speed (from the network rather than GPS): the distance between the two over the time.
  const gap = (b.t - a.t) / 1000;
  const speed =
    a.speed != null && b.speed != null ? a.speed + (b.speed - a.speed) * f : (a.speed ?? b.speed ?? (gap > 0 && gap <= 20 ? haversine(a.lngLat, b.lngLat) / gap : null));
  return { lngLat, heading: moved ? bearing(a.lngLat, b.lngLat) : headingAt(track, lo), speed, stale: b.t - a.t > 20_000 };
}

/** The way the car was going at a point: the GPS heading, else towards the next point that moved. */
function headingAt(track: TrackPoint[], i: number): number {
  const p = track[i];
  if (p.heading != null) return p.heading;
  for (let k = i + 1; k < track.length; k++) if (haversine(p.lngLat, track[k].lngLat) > 3) return bearing(p.lngLat, track[k].lngLat);
  for (let k = i - 1; k >= 0; k--) if (haversine(track[k].lngLat, p.lngLat) > 3) return bearing(track[k].lngLat, p.lngLat);
  return 0;
}

/**
 * The video as one timeline: the segments one after another (the short gaps between them left
 * out). A position on it is a segment and a time into it, and a moment on the phone's clock.
 */
export class Timeline {
  readonly total: number;
  private offsets: number[] = [];

  constructor(readonly segments: DriveSegment[]) {
    let t = 0;
    for (const s of segments) {
      this.offsets.push(t);
      t += Math.max(0, s.durationMs);
    }
    this.total = t;
  }

  /** The segment and the seconds into it for a position on the timeline (ms). */
  locate(pos: number): { index: number; seconds: number } {
    const p = Math.max(0, Math.min(this.total, pos));
    let i = 0;
    while (i + 1 < this.segments.length && this.offsets[i + 1] <= p) i++;
    return { index: i, seconds: (p - (this.offsets[i] ?? 0)) / 1000 };
  }

  /** The position on the timeline of a time into a segment. */
  position(index: number, seconds: number): number {
    return (this.offsets[index] ?? 0) + Math.max(0, seconds) * 1000;
  }

  /** The phone's clock at a position on the timeline. */
  clockAt(pos: number): number {
    const { index, seconds } = this.locate(pos);
    const s = this.segments[index];
    return s ? s.start + seconds * 1000 : 0;
  }

  /** The position on the timeline of a moment on the phone's clock (the nearest one, between segments). */
  positionOf(clock: number): number {
    let best = 0;
    let bestGap = Infinity;
    this.segments.forEach((s, i) => {
      const into = Math.max(0, Math.min(s.durationMs, clock - s.start));
      const gap = Math.abs(clock - (s.start + into));
      if (gap < bestGap) {
        bestGap = gap;
        best = this.offsets[i] + into;
      }
    });
    return best;
  }
}

/** The track point nearest a place on the map (for a tap on the drawn track), with its distance. */
export function nearestPoint(track: TrackPoint[], at: LngLat): { point: TrackPoint; metres: number } | null {
  let best: TrackPoint | null = null;
  let d = Infinity;
  for (const p of track) {
    const m = haversine(p.lngLat, at);
    if (m < d) {
      d = m;
      best = p;
    }
  }
  return best ? { point: best, metres: d } : null;
}
