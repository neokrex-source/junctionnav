/**
 * The replay map's camera. Free, it moves as the main map does: drag to pan, pinch or the wheel to
 * zoom, twist two fingers to rotate, slide two fingers up or down to tilt, the compass back to
 * north. Following (the Follow button), it drives along with the car the way navigation does:
 * heading up, tilted, the car low on the map so more of the road ahead shows, turning smoothly
 * rather than with every wobble of the GPS.
 *
 * As on the main map: dragging, rotating or tilting while following leaves it (the map stays
 * where the fingers put it); zooming keeps following at the new zoom; while a finger is down the
 * camera holds still, so a gesture is never cut short by the car moving.
 */
import type maplibregl from 'maplibre-gl';
import { angleDiff, type LngLat } from '../geo/geo';

export const FOLLOW_PITCH = 55;
export const FOLLOW_ZOOM = 16.5;
export const MIN_FOLLOW_ZOOM = 12;
export const MAX_FOLLOW_ZOOM = 19;
/** How far down the map the car sits while following (share of the map's height above it). */
export const FOLLOW_TOP = 0.38;

/** A heading eased toward the car's (degrees, 0 to 360), half-way in about `tauMs` (none yet: the car's). */
export function easeHeading(cur: number | null, target: number, dtMs: number, tauMs = 450): number {
  const norm = (x: number) => ((x % 360) + 360) % 360;
  if (cur == null || !Number.isFinite(cur)) return norm(target);
  const k = 1 - Math.exp(-Math.max(0, dtMs) / tauMs);
  return norm(cur + angleDiff(cur, target) * k);
}

export const clampZoom = (z: number) => Math.max(MIN_FOLLOW_ZOOM, Math.min(MAX_FOLLOW_ZOOM, z));

export class ReplayCamera {
  following = false;
  /** The zoom while following: set by pinching or the wheel as it follows. */
  zoom = FOLLOW_ZOOM;
  private heading: number | null = null;
  private last: { p: LngLat; heading: number | null } | null = null;
  private lastAt = 0;
  /** Until then an eased move of its own is under way (into following, after a zoom). */
  private easingUntil = 0;
  private pointers = new Set<number>();
  private userZooming = false;
  private wheelAcc = 0;
  private off: (() => void)[] = [];

  constructor(
    private map: maplibregl.Map,
    /** Following started or stopped: by the button, or (`byGesture`) by a drag, twist or tilt. */
    private onChange: (following: boolean, byGesture: boolean) => void,
  ) {
    // Only gestures carry an originalEvent; the camera's own moves do not.
    const leave = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && this.following) this.stop(true);
    };
    map.on('dragstart', leave);
    map.on('rotatestart', leave);
    map.on('pitchstart', leave);
    map.on('zoomstart', (e) => {
      if (e.originalEvent && this.following) this.userZooming = true;
    });
    map.on('zoomend', () => {
      if (this.userZooming && !this.pointers.size) this.finishZoom();
    });
    const canvas = map.getCanvasContainer();
    canvas.addEventListener('pointerdown', (e) => {
      this.pointers.add(e.pointerId);
      // End a move of its own in flight so the gesture starts from a still map.
      if (this.following) map.stop();
    });
    const release = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId) || this.pointers.size) return;
      if (this.userZooming && !map.isZooming()) this.finishZoom();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    this.off.push(() => window.removeEventListener('pointerup', release), () => window.removeEventListener('pointercancel', release));
    // The wheel while following steps the zoom itself (the map's own wheel zoom would be undone
    // by the next frame): half a step a notch.
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.following) return;
        e.preventDefault();
        e.stopPropagation();
        const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
        this.wheelAcc += px;
        if (Math.abs(this.wheelAcc) < 60) return;
        this.zoom = clampZoom(this.zoom - Math.sign(this.wheelAcc) * 0.5);
        this.wheelAcc = 0;
        this.ease(250);
      },
      { passive: false, capture: true },
    );
  }

  /** Start or stop following (the Follow button). */
  setFollowing(on: boolean) {
    if (on === this.following) return;
    if (!on) return this.stop(false);
    this.following = true;
    this.heading = this.last?.heading ?? this.map.getBearing();
    this.lastAt = 0;
    this.ease(700);
    this.onChange(true, false);
  }

  /** The car is here now, heading so (each frame while playing, and after a jump). */
  update(p: LngLat, heading: number | null) {
    this.last = { p, heading };
    if (!this.following) return;
    const now = performance.now();
    const dt = this.lastAt ? now - this.lastAt : 1e9;
    this.lastAt = now;
    if (heading != null && Number.isFinite(heading)) this.heading = easeHeading(this.heading, heading, dt);
    if (this.pointers.size || this.userZooming || now < this.easingUntil) return;
    this.map.jumpTo(this.view(p));
  }

  /** The camera while following, for the car at `p`. */
  view(p: LngLat): maplibregl.JumpToOptions {
    const hgt = this.map.getContainer().clientHeight || 300;
    return { center: p, bearing: this.heading ?? this.map.getBearing(), pitch: FOLLOW_PITCH, zoom: this.zoom, padding: { top: Math.round(hgt * FOLLOW_TOP), bottom: 0, left: 0, right: 0 } };
  }

  destroy() {
    for (const f of this.off) f();
    this.off = [];
  }

  private stop(byGesture: boolean) {
    this.following = false;
    this.userZooming = false;
    this.easingUntil = 0;
    this.onChange(false, byGesture);
  }

  /** A zoom gesture while following ended: its zoom is the zoom from now on, and the car comes back to its place. */
  private finishZoom() {
    this.userZooming = false;
    if (!this.following) return;
    this.zoom = clampZoom(this.map.getZoom());
    this.ease(400);
  }

  private ease(ms: number) {
    if (!this.last) return;
    this.easingUntil = performance.now() + ms + 30;
    this.map.easeTo({ ...this.view(this.last.p), duration: ms });
  }
}
