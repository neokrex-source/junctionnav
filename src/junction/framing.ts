/**
 * How the 3D junction view frames the junction from where the driver is: the camera stands over
 * the car's real position on the approach (from 300 m out, when the view comes up), raised above
 * the road, and frames the ways off the split in the clear band between the signs at the top and
 * the chips at the bottom: the split low in the band and the ways rising from it and spreading
 * across it, so where they part fills the view rather than the road the car is already on. Far
 * out it is a long lens, so the junction looks as it does from the car, only larger; it widens as
 * the car comes nearer.
 */
import { angleDiff, clamp, lerp, smoothstep, xyAt } from '../geo/geo';
import type { JunctionScene } from './scene';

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
  /**
   * The split (or the middle of a run of them): the points set the frame, but this always stays
   * in it, across and in the band, however big they are.
   */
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
 * The zoom (vertical field of view, degrees) at which elevations from `elMin` to `elMax` fill the
 * band from `b0` to `b1` of the view's height (0 top, 1 bottom) exactly, in perspective.
 */
export function bandFill(elMin: number, elMax: number, b0: number, b1: number): number {
  const A = 1 - 2 * b0;
  const B = 1 - 2 * b1;
  const D = Math.max(0, elMax - elMin) * RAD;
  if (D < 1e-5) return 0.5;
  // The band across the middle of the view: tan(v + D) / tan(v) = A / B, for v (the lowest
  // point's angle off the view's axis) between -D and 0, where tan(v) / B is tan(vfov / 2).
  if (!(A > 0 && B < 0)) return D / RAD / Math.max(0.2, b1 - b0);
  const target = A / B;
  let lo = -D + 1e-7;
  let hi = -1e-7;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (Math.tan(mid + D) / Math.tan(mid) > target) lo = mid;
    else hi = mid;
  }
  const T = Math.tan((lo + hi) / 2) / B;
  return (2 * Math.atan(T)) / RAD;
}

/**
 * Aim and zoom so the ways off the junction's own split (the points that must fit up and down)
 * fill the band: their lowest point, just before the split, at the bottom of the band and the far
 * end of the ways at its top, the whole of them across the middle of the view. Other points (the
 * other splits, the gantry) widen the view a little at most. Points that count partly (fading in
 * as they come into view, out as the car reaches them) stretch the box partly, so the camera
 * never jumps. A view opened wider than the box needs (a long lens's limit, a wide junction)
 * keeps the box at the bottom of the band: more of the ways beyond shows above it.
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
  let azMin = Math.min(...vBase.map((p) => p.az));
  let azMax = Math.max(...vBase.map((p) => p.az));
  let elMin = Math.min(...vBase.map((p) => p.el));
  let elMax = Math.max(...vBase.map((p) => p.el));
  const [a0, a1, e0, e1] = [azMin, azMax, elMin, elMax];
  const inBox = new Set(vBase);
  // Points of the ways fading in or out stretch the box by their share of the way out.
  for (const p of pts) {
    if (p.w <= 0 || inBox.has(p) || !p.v) continue;
    const az = lerp(clamp(p.az, a0, a1), p.az, p.w);
    azMin = Math.min(azMin, az);
    azMax = Math.max(azMax, az);
    elMin = Math.min(elMin, lerp(clamp(p.el, e0, e1), p.el, p.w));
    elMax = Math.max(elMax, lerp(clamp(p.el, e0, e1), p.el, p.w));
  }
  // The rest widens that box at most this far either side (degrees), by their share too.
  const [w0, w1] = [azMin, azMax];
  const reach = (w1 - w0) * 0.35 + 3;
  for (const p of pts) {
    if (p.w <= 0 || inBox.has(p) || p.v) continue;
    const az = lerp(clamp(p.az, w0, w1), p.az, p.w);
    azMin = Math.min(azMin, Math.max(az, w0 - reach));
    azMax = Math.max(azMax, Math.min(az, w1 + reach));
  }
  // A little clear of the band's edges, so the split is not on the chips' edge.
  const [b0, b1] = [f.band[0] + 0.02 * (f.band[1] - f.band[0]), f.band[1] - 0.04 * (f.band[1] - f.band[0])];
  // Across: the box in the middle of the view, with a margin.
  let azC = (azMin + azMax) / 2;
  const needH = (azMax - azMin) * 1.12 + 2;
  // Up and down: wide enough for the box to fill the band, or for the box across, or for the zoom
  // the distance asks for, whichever is widest.
  const fill = hfovOf(bandFill(elMin, elMax, b0, b1), f.aspect);
  const hfov = clamp(Math.max(fill, needH, f.hfov ?? 0), f.hfovMin, f.hfovMax);
  const vfov = vfovOf(hfov, f.aspect);
  // The box's lowest point at the bottom of the band: the camera looks down this far.
  const T = Math.tan((vfov * RAD) / 2);
  let pitch = Math.atan((1 - 2 * b1) * T) / RAD - elMin;
  if (f.aim) {
    // A box too big for the widest view must not lose the split: it stays in the view across,
    // and in the band up and down (the near end of the box goes under the chips instead).
    const dx = f.aim.x - f.x;
    const dy = f.aim.y - f.y;
    const aimAz = angleDiff(f.heading, Math.atan2(dx, dy) / RAD);
    const aimEl = Math.atan2(f.aim.h - f.h, Math.max(1, Math.hypot(dx, dy))) / RAD;
    // The split in the middle half of the view: a way curving off far to one side may leave
    // the view, the split and where the ways part may not.
    const room = hfov * 0.25;
    azC = clamp(azC, aimAz - room, aimAz + room);
    const y = 0.5 - Math.tan((aimEl + pitch) * RAD) / (2 * T);
    if (y < b0 + 0.25 * (b1 - b0)) pitch = Math.atan((1 - 2 * (b0 + 0.55 * (b1 - b0))) * T) / RAD - aimEl;
  }
  return { yaw: f.heading + azC, pitch, vfov, hfov };
}

/**
 * The zoom for a distance (horizontal field of view, degrees): about 80 m across at the split,
 * a long lens far out (14° at 300 m), opening to a normal view near it.
 */
export function zoomFor(d: number): number {
  return (2 * Math.atan(40 / (d + 25))) / RAD;
}

/**
 * The camera's angle over the split: from `far` degrees above it 300 m out to `near` close to it,
 * never lower than `minH` metres over the road. Tunable for the audit (src/lab/audit.ts).
 */
export const JV_CAMERA = { far: 12, near: 19, minH: 14 };

/** How high the camera stands over the car, `d` metres before the split (metres). */
export function cameraHeight(d: number, climbing: boolean): number {
  // Low enough far out that the ways part across the view, steeper close to the split.
  const deg = lerp(JV_CAMERA.near, JV_CAMERA.far, smoothstep(40, 300, d));
  const h = clamp(Math.max(d, 1) * Math.tan(deg * RAD), JV_CAMERA.minH, 90);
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

/**
 * How far past the split the view frames the ways off it (metres along them): until they have
 * clearly parted (their edges a lane or so apart, compared at the same distance from the split)
 * and on a little, so a narrow fork is seen splitting rather than only starting to. Between 55
 * and 140 m; 70 m without a way off (a merge).
 */
export function forkWindow(jv: Pick<JunctionScene, 'route' | 'roads' | 'routeHalf' | 'arrowWidth'>): number {
  const r = jv.route;
  const own = jv.roads.filter((st) => st.role === 'branch' && Math.abs(st.s[0]) < 25);
  if (!own.length || r.pts.length < 2) return 70;
  const rc = r.s.map((v) => v - r.s[0]);
  const routeAt = (a: number) => {
    const q = a - r.s[0];
    if (q > rc[rc.length - 1]) return null;
    const at = xyAt(r.pts, rc, Math.max(0, q));
    return { p: at.p, half: jv.routeHalf?.[at.i] ?? jv.arrowWidth };
  };
  let parted = 0;
  for (const st of own) {
    const cum = st.s.map((v) => v - st.s[0]);
    const len = cum[cum.length - 1];
    let a = 10;
    for (; a <= 160; a += 5) {
      if (a > len) break;
      const b = xyAt(st.pts, cum, a);
      const w = lerp(st.width[b.i], st.width[Math.min(b.i + 1, st.width.length - 1)], b.t);
      const rt = routeAt(a);
      if (!rt) break;
      if (Math.hypot(b.p[0] - rt.p[0], b.p[1] - rt.p[1]) - rt.half - w / 2 >= 5) break;
    }
    parted = Math.max(parted, a);
  }
  return clamp(parted * 1.5, 55, 140);
}
