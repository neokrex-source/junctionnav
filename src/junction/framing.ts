/**
 * How the 3D junction view looks at the junction: from the driver's seat, moving along the road
 * with the car. The camera rides a little behind and above the car (which is on the route line, in
 * the lanes to be in), straight back along the way the car is heading, and looks along the road
 * ahead, through bends, the way a driver does. It keeps the
 * road ahead (up to the horizon, or the top of a climb) just under the signs at the top of the
 * view, and the car just above the chips at the bottom, so the lanes between the two are as large
 * as the view allows. Far out it closes in a little, like a short zoom, and opens up near the split.
 *
 * The map mode (zoomMap.ts) shares the weights at the end for where it looks.
 */
import { angleDiff, clamp, lerp, smoothstep, xyBearing, type XY } from '../geo/geo';

const RAD = Math.PI / 180;

/** The horizontal field of view for a vertical one at an aspect ratio, and back (degrees). */
export function hfovOf(vfov: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((vfov * RAD) / 2) * aspect)) / RAD;
}
export function vfovOf(hfov: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((hfov * RAD) / 2) / aspect)) / RAD;
}

/** A line of the scene with heights, its points at `s` metres along the route (0 at the split). */
export interface PathXYH {
  pts: XY[];
  h: number[];
  s: number[];
}

/**
 * The point `s` metres along the route on a path, with its height and the direction of travel
 * there (a unit vector). Before the first point and past the last it carries on straight, level.
 */
export function along(path: PathXYH, s: number): { p: XY; h: number; dir: XY } {
  const { pts, h, s: ss } = path;
  const n = pts.length;
  if (n === 0) return { p: [0, 0], h: 0, dir: [0, 1] };
  if (n === 1) return { p: pts[0], h: h[0] ?? 0, dir: [0, 1] };
  // The segment that holds s (the first or last one past the ends), skipping repeated points.
  let i: number;
  if (s <= ss[0]) i = 0;
  else if (s >= ss[n - 1]) i = n - 2;
  else {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ss[mid] <= s) lo = mid;
      else hi = mid;
    }
    i = lo;
  }
  let a = i;
  let b = i + 1;
  while (b < n - 1 && ss[b] - ss[a] < 1e-6) b++;
  while (a > 0 && ss[b] - ss[a] < 1e-6) a--;
  const len = ss[b] - ss[a];
  const dx = pts[b][0] - pts[a][0];
  const dy = pts[b][1] - pts[a][1];
  const dl = Math.hypot(dx, dy) || 1;
  const dir: XY = [dx / dl, dy / dl];
  if (s <= ss[0]) return { p: [pts[0][0] + dir[0] * (s - ss[0]), pts[0][1] + dir[1] * (s - ss[0])], h: h[0] ?? 0, dir };
  if (s >= ss[n - 1]) return { p: [pts[n - 1][0] + dir[0] * (s - ss[n - 1]), pts[n - 1][1] + dir[1] * (s - ss[n - 1])], h: h[n - 1] ?? 0, dir };
  const t = len > 0 ? clamp((s - ss[a]) / len, 0, 1) : 0;
  return { p: [lerp(pts[a][0], pts[b][0], t), lerp(pts[a][1], pts[b][1], t)], h: lerp(h[a] ?? 0, h[b] ?? 0, t), dir };
}

export interface DriverCamInput {
  /** The route line through the splits: the camera and the car ride on it. */
  route: PathXYH;
  /** Metres from the car to the split (negative once the car is past it). */
  dist: number;
  /** Width / height of the view. */
  aspect: number;
  /** The part of the view between the signs (top) and the chips (bottom): 0 is the top, 1 the bottom. */
  band: [number, number];
}

export interface DriverCam {
  /** Where the camera is (scene metres east, north, and height): straight behind the car. */
  eye: { x: number; y: number; h: number };
  /** A point ahead on the camera's axis, to look at. */
  look: { x: number; y: number; h: number };
  /** Compass direction of the view and its angle above the horizon (degrees; negative looks down). */
  yaw: number;
  pitch: number;
  /** Vertical and horizontal field of view (degrees). */
  vfov: number;
  hfov: number;
  /** The car on the route line: position, height, compass heading and slope (rise per metre). */
  car: { x: number; y: number; h: number; heading: number; slope: number };
  /** How far behind the car the camera rides (metres) and how high above the road. */
  back: number;
  height: number;
}

/** How high above the road the camera rides `d` metres before the split: higher far out. */
export function driverHeight(d: number): number {
  return clamp(6.5 + 0.015 * d, 6.5, 11);
}

/** The horizontal field of view `d` metres before the split: a little closed in far out (degrees). */
export function driverFov(d: number): number {
  return clamp(64 - 0.05 * d, 48, 64);
}

/** How far ahead along the road the camera looks `d` metres before the split (metres). */
export function lookAhead(d: number): number {
  return clamp(40 + 0.35 * d, 40, 150);
}

/**
 * Never closer behind the car than this, nor further: further back, on a bend or among flyovers,
 * the camera would lose the car behind the road's turn or a pier.
 */
const BACK_MIN = 12;
const BACK_MAX = 45;

/**
 * The driver's view `dist` metres before the split. The height and zoom come from the distance;
 * the camera tilts so the top of the road ahead lands just under the signs, and rides as far behind
 * the car as puts the car just above the chips. Where the signs and chips leave little room
 * between them, the view opens wider rather than the camera falling further back.
 */
export function driverCamera(f: DriverCamInput): DriverCam {
  const d = f.dist;
  const sCar = -d;
  const route = f.route;
  const car = along(route, sCar);
  const fore = along(route, sCar + 4);
  const aft = along(route, sCar - 4);
  const heading = xyBearing(fore.p[0] - aft.p[0], fore.p[1] - aft.p[1]);
  const hx = Math.sin(heading * RAD);
  const hy = Math.cos(heading * RAD);
  const slope = (fore.h - aft.h) / 8;
  const height = driverHeight(d);
  const aspect = Math.max(0.3, f.aspect);
  const [b0, b1] = f.band;
  const span = Math.max(0.2, b1 - b0);
  const yTop = b0 + 0.06 * span;
  const yCar = b1 - 0.1 * span;
  // Behind the car, but not off the start of what the scene draws.
  const backLimit = clamp(sCar - route.s[0] + 12, BACK_MIN, BACK_MAX);
  // The zoom for the distance, kept within sensible bounds up and down on very tall or wide views.
  const vfov0 = clamp(vfovOf(driverFov(d), aspect), 24, 64);
  const vfovMax = Math.min(64, vfov0 * 1.5);
  let vfov = vfov0;
  // Straight back from the car (not back along the road, which on a bend or a loop would turn the
  // camera away from it), at its height over the road there, and never below the car.
  const eyeAt = (b: number) => {
    const p: XY = [car.p[0] - hx * b, car.p[1] - hy * b];
    return { p, h: Math.max(along(route, sCar - b).h + height, car.h + 2.5) };
  };
  let back = Math.min(30, backLimit);
  let pitch = 0;
  let eye = eyeAt(back);
  let eyeH = eye.h;
  for (let round = 0; round < 8; round++) {
    const T = Math.tan((vfov * RAD) / 2);
    let want = back;
    // The tilt and the distance behind depend on each other a little: settle them in a few rounds.
    for (let k = 0; k < 4; k++) {
      eye = eyeAt(back);
      eyeH = eye.h;
      const top = topElevation(route, sCar, eye.p, eyeH);
      pitch = top - Math.atan((0.5 - yTop) * 2 * T) / RAD;
      const elCar = pitch + Math.atan((0.5 - yCar) * 2 * T) / RAD;
      const drop = Math.max(0.5, eyeH - car.h);
      want = elCar < -0.5 ? drop / Math.tan(-elCar * RAD) : Infinity;
      back = clamp(want, BACK_MIN, backLimit);
    }
    // Room enough for the camera to stay close behind: done. Otherwise a wider view, up to a point.
    if (want <= backLimit + 0.5 || backLimit < BACK_MAX || vfov >= vfovMax) break;
    vfov = Math.min(vfovMax, vfov * 1.08);
  }
  const hfov = hfovOf(vfov, aspect);
  eye = eyeAt(back);
  eyeH = eye.h;
  // Along the road ahead: towards a point on it, further out the further the split, but never so
  // far round a bend that the car leaves the middle of the view.
  const ahead = along(route, sCar + lookAhead(d));
  const toAhead = xyBearing(ahead.p[0] - eye.p[0], ahead.p[1] - eye.p[1]);
  const turn = clamp(angleDiff(heading, toAhead), -0.3 * hfov, 0.3 * hfov);
  const yaw = (heading + turn + 360) % 360;
  const yr = yaw * RAD;
  const pr = pitch * RAD;
  const L = 100;
  return {
    eye: { x: eye.p[0], y: eye.p[1], h: eyeH },
    look: { x: eye.p[0] + Math.sin(yr) * Math.cos(pr) * L, y: eye.p[1] + Math.cos(yr) * Math.cos(pr) * L, h: eyeH + Math.sin(pr) * L },
    yaw,
    pitch,
    vfov,
    hfov,
    car: { x: car.p[0], y: car.p[1], h: car.h, heading, slope },
    back,
    height,
  };
}

/**
 * The highest the road ahead of the car rises in the view from the eye (degrees above the
 * horizon), or the horizon itself: the top of a climb ahead stays in view, and on the level the
 * road runs on to the horizon.
 */
function topElevation(route: PathXYH, sCar: number, eye: XY, eyeH: number): number {
  let top = 0;
  for (let s = sCar + 10; s <= sCar + 420; s += 10) {
    const q = along(route, s);
    const r = Math.hypot(q.p[0] - eye[0], q.p[1] - eye[1]);
    if (r < 5) continue;
    top = Math.max(top, Math.atan2(q.h + 1 - eyeH, r) / RAD);
  }
  return top + 0.4;
}

/** How much a point `ahead` metres in front of the car counts: not at all once the car is on it. */
export function aheadWeight(ahead: number): number {
  return smoothstep(5, 30, ahead);
}

/**
 * How much a split counts for where the map mode looks, `ahead` metres in front of the car: the
 * junction's own always; another one fully from about 140 m and not at all within 60 m, so a
 * split close in front of the car does not pull the view wide (its pin still shows while it is in
 * view) while the junction is still a long way off.
 */
export function splitWeight(ahead: number, own: boolean): number {
  return own ? 1 : smoothstep(60, 140, ahead);
}
