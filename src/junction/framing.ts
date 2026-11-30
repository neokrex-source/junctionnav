/**
 * How the 3D junction view frames the junction from where the driver is: the camera stands over
 * the car's real position on the approach (from 300 m out, when the view comes up), raised above
 * the road, and zooms so the splits ahead fill the middle of the view, between the signs at the
 * top and the chips at the bottom. Far out it is a long lens, so the junction looks as it does
 * from the car, only larger; it widens as the car comes nearer.
 */
import { angleDiff, clamp, lerp, smoothstep } from '../geo/geo';

/** A point the view should show (scene metres; h is height), with how much it counts (0 to 1). */
export interface FocusPoint {
  x: number;
  y: number;
  h: number;
  w: number;
  /**
   * Whether it must fit up and down too (the junction's own split; points of other splits only
   * need to fit across, and may run under the signs or the chips).
   */
  v?: boolean;
}

export interface FrameInput {
  /** Camera position (scene metres) and height. */
  x: number;
  y: number;
  h: number;
  /** Direction of travel at the camera (degrees from north). */
  heading: number;
  points: FocusPoint[];
  /** Width / height of the view. */
  aspect: number;
  /** The part of the view's height the junction should sit in (0 = top, 1 = bottom). */
  band: [number, number];
  /** Horizontal field of view limits (degrees). */
  hfovMin: number;
  hfovMax: number;
  /**
   * The zoom for the distance (horizontal field of view, degrees): the view is at least this
   * close, and opens wider only where the junction would not fit.
   */
  hfov?: number;
  /** The point that goes to the middle of the band (the split), when not the middle of the points. */
  aim?: { x: number; y: number; h: number };
}

export interface Frame {
  /** Where the camera looks: compass direction and angle below the horizon (degrees). */
  yaw: number;
  pitch: number;
  /** Vertical and horizontal field of view (degrees). */
  vfov: number;
  hfov: number;
}

const RAD = Math.PI / 180;

/** The horizontal field of view for a vertical one at an aspect ratio, and back (degrees). */
export function hfovOf(vfov: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((vfov * RAD) / 2) * aspect)) / RAD;
}
export function vfovOf(hfov: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((hfov * RAD) / 2) / aspect)) / RAD;
}

/**
 * Aim and zoom so the points fill the band. Points that count fully set the box; points that
 * count partly (fading in as they come into view, out as the car reaches them) widen it partly,
 * so the camera never jumps.
 */
export function frameFocus(f: FrameInput): Frame {
  const pts = f.points.map((p) => {
    const dx = p.x - f.x;
    const dy = p.y - f.y;
    const r = Math.max(1, Math.hypot(dx, dy));
    const az = angleDiff(f.heading, Math.atan2(dx, dy) / RAD);
    const el = Math.atan2(p.h - f.h, r) / RAD;
    return { az, el, w: clamp(p.w, 0, 1), v: p.v !== false };
  });
  const core = pts.filter((p) => p.w >= 0.999);
  const base = core.length ? core : pts.filter((p) => p.w > 0);
  if (!base.length) {
    const vfov = vfovOf(f.hfovMax, f.aspect);
    return { yaw: f.heading, pitch: 8, vfov, hfov: f.hfovMax };
  }
  const vBase = base.some((p) => p.v) ? base.filter((p) => p.v) : base;
  let azMin = Math.min(...base.map((p) => p.az));
  let azMax = Math.max(...base.map((p) => p.az));
  let elMin = Math.min(...vBase.map((p) => p.el));
  let elMax = Math.max(...vBase.map((p) => p.el));
  if (core.length) {
    // Partly counted points stretch the box by their share of the way out.
    const [a0, a1, e0, e1] = [azMin, azMax, elMin, elMax];
    for (const p of pts) {
      if (p.w <= 0 || p.w >= 0.999) continue;
      azMin = Math.min(azMin, lerp(clamp(p.az, a0, a1), p.az, p.w));
      azMax = Math.max(azMax, lerp(clamp(p.az, a0, a1), p.az, p.w));
      if (!p.v) continue;
      elMin = Math.min(elMin, lerp(clamp(p.el, e0, e1), p.el, p.w));
      elMax = Math.max(elMax, lerp(clamp(p.el, e0, e1), p.el, p.w));
    }
  }
  const [b0, b1] = f.band;
  const share = Math.max(0.2, b1 - b0);
  // The aim: the split, or the middle of the box.
  let aimAz = (azMin + azMax) / 2;
  let aimEl = (elMin + elMax) / 2;
  if (f.aim) {
    const dx = f.aim.x - f.x;
    const dy = f.aim.y - f.y;
    aimAz = clamp(angleDiff(f.heading, Math.atan2(dx, dy) / RAD), azMin, azMax);
    aimEl = Math.atan2(f.aim.h - f.h, Math.max(1, Math.hypot(dx, dy))) / RAD;
  }
  // Wide enough for the box either side of the aim (with a margin); with a zoom for the distance,
  // the box may run under the signs or the chips up and down, so only its width counts then.
  const needH = 2 * Math.max(aimAz - azMin, azMax - aimAz) * 1.12 + 2;
  const needV = (2 * Math.max(aimEl - elMin, elMax - aimEl)) / share + 1;
  let hfov = f.hfov != null ? Math.max(f.hfov, needH, hfovOf(needV * 0.8, f.aspect)) : Math.max(needH, hfovOf(needV, f.aspect));
  hfov = clamp(hfov, f.hfovMin, f.hfovMax);
  const vfov = vfovOf(hfov, f.aspect);
  // The aim goes to the middle of the band: the camera looks a little above or below it.
  const yc = (b0 + b1) / 2;
  const tilt = Math.atan((1 - 2 * yc) * Math.tan((vfov * RAD) / 2)) / RAD;
  return { yaw: f.heading + aimAz, pitch: -(aimEl - tilt), vfov, hfov };
}

/**
 * The zoom for a distance (horizontal field of view, degrees): about 80 m across at the split,
 * a long lens far out (14° at 300 m), opening to a normal view near it.
 */
export function zoomFor(d: number): number {
  return (2 * Math.atan(40 / (d + 25))) / RAD;
}

/** How high the camera stands over the car, `d` metres before the split (metres). */
export function cameraHeight(d: number, climbing: boolean): number {
  // About 16° above the split far out (over the flyovers in between), steeper close to it.
  const h = clamp(10 + 0.25 * d, 18, 90);
  // Up a ramp: lower, so the climb is seen rising ahead rather than lying flat from above.
  return climbing ? Math.max(11, h * 0.62) : h;
}

/** How much a point `ahead` metres in front of the camera counts: not at all once the car is on it. */
export function aheadWeight(ahead: number): number {
  return smoothstep(5, 30, ahead);
}

/**
 * How much a split counts for where the view looks, `ahead` metres in front of the car: the
 * junction's own always; another one fully from about 140 m and not at all within 60 m, so a
 * split close in front of the car does not pull the view wide (its pin still shows while it is in
 * view) while the junction is still a long way off.
 */
export function splitWeight(ahead: number, own: boolean): number {
  return own ? 1 : smoothstep(60, 140, ahead);
}
