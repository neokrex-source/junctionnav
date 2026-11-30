import { describe, expect, it } from 'vitest';
import { aheadWeight, along, driverCamera, driverFov, driverHeight, hfovOf, splitWeight, vfovOf, type DriverCam, type PathXYH } from '../src/junction/framing';
import { followCamera } from '../src/junction/zoomMap';
import { formatSplitDistance } from '../src/routing/instructions';
import type { XY } from '../src/geo/geo';

const R = Math.PI / 180;

/** Where a point lands in the driver's view (0..1 across, 0..1 down), and whether it is in front. */
export function onScreen(c: DriverCam, p: { x: number; y: number; h: number }) {
  const F = [Math.sin(c.yaw * R) * Math.cos(c.pitch * R), Math.cos(c.yaw * R) * Math.cos(c.pitch * R), Math.sin(c.pitch * R)];
  const Rt = [Math.cos(c.yaw * R), -Math.sin(c.yaw * R), 0];
  const U = [Rt[1] * F[2] - Rt[2] * F[1], Rt[2] * F[0] - Rt[0] * F[2], Rt[0] * F[1] - Rt[1] * F[0]];
  const V = [p.x - c.eye.x, p.y - c.eye.y, p.h - c.eye.h];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = dot(V, F);
  return {
    x: 0.5 + dot(V, Rt) / z / (2 * Math.tan((c.hfov * R) / 2)),
    y: 0.5 - dot(V, U) / z / (2 * Math.tan((c.vfov * R) / 2)),
    front: z > 0,
  };
}

/** A route line from s = -340 to +320: `shape` gives the point and height at each s. */
function path(shape: (s: number) => [number, number, number]): PathXYH {
  const pts: XY[] = [];
  const h: number[] = [];
  const s: number[] = [];
  let acc = -340;
  let prev: [number, number, number] | null = null;
  for (let k = -340; k <= 320; k += 2) {
    const q = shape(k);
    if (prev) acc += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
    pts.push([q[0], q[1]]);
    h.push(q[2]);
    s.push(acc);
    prev = q;
  }
  return { pts, h, s };
}

const straight = path((s) => [0, s, 0]);
/** North to the split, then a bend of 90° to the east (radius 120 m). */
const bend = path((s) => {
  if (s <= 0) return [0, s, 0];
  const a = Math.min(s / 120, Math.PI / 2);
  const rest = Math.max(0, s - (Math.PI / 2) * 120);
  return [120 - 120 * Math.cos(a) + rest, 120 * Math.sin(a), 0];
});
/** Up a ramp from the split: 14 m higher 150 m on. */
const ramp = path((s) => [0, s, s <= 0 ? 0 : 14 * Math.min(1, s / 150)]);

const BAND: [number, number] = [0.32, 0.86];

describe('the 3D junction view is the driver’s view, moving along the road', () => {
  it('finds points along the route line, and carries on straight past its ends', () => {
    const a = along(straight, -100);
    expect(a.p[0]).toBeCloseTo(0, 6);
    expect(a.p[1]).toBeCloseTo(-100, 6);
    expect(a.dir[1]).toBeCloseTo(1, 6);
    expect(along(straight, -400).p[1]).toBeCloseTo(-400, 6);
    expect(along(straight, 400).p[1]).toBeCloseTo(400, 6);
    expect(along(ramp, 75).h).toBeCloseTo(7, 1);
    const turned = along(bend, 300);
    expect(turned.dir[0]).toBeCloseTo(1, 2);
    // Repeated points do not stop it.
    const dup: PathXYH = { pts: [[0, 0], [0, 0], [0, 10]], h: [0, 0, 0], s: [0, 0, 10] };
    expect(along(dup, 5).p[1]).toBeCloseTo(5, 6);
    expect(along(dup, -5).p[1]).toBeCloseTo(-5, 6);
  });

  it('rides behind the car on the road, looks along it, and has the car just above the chips', () => {
    for (const d of [300, 150, 60, 0]) {
      const c = driverCamera({ route: straight, dist: d, aspect: 1.6, band: BAND });
      // Behind the car on the route line, at its height over the road.
      expect(c.eye.x).toBeCloseTo(0, 6);
      expect(c.eye.y).toBeCloseTo(-d - c.back, 6);
      expect(c.back).toBeGreaterThanOrEqual(12);
      expect(c.back).toBeLessThanOrEqual(70);
      expect(c.eye.h).toBeCloseTo(driverHeight(d), 6);
      // Looking along the road, a little down.
      expect(Math.abs(((c.yaw + 540) % 360) - 180)).toBeLessThan(0.1);
      expect(c.pitch).toBeLessThan(0);
      expect(c.car.heading).toBeCloseTo(0, 6);
      // The car near the bottom of the band, in the middle; the horizon just under the signs.
      const car = onScreen(c, { x: 0, y: -d, h: 0 });
      expect(car.front).toBe(true);
      expect(car.x).toBeCloseTo(0.5, 3);
      expect(car.y).toBeGreaterThan(BAND[1] - 0.12);
      expect(car.y).toBeLessThan(BAND[1]);
      const horizon = onScreen(c, { x: 0, y: -d + 100_000, h: c.eye.h });
      expect(horizon.y).toBeGreaterThan(BAND[0]);
      expect(horizon.y).toBeLessThan(BAND[0] + 0.08);
      // The split ahead is in view between the two.
      if (d > 0) {
        const split = onScreen(c, { x: 0, y: 0, h: 0 });
        expect(split.y).toBeGreaterThan(horizon.y);
        expect(split.y).toBeLessThan(car.y);
      }
    }
  });

  it('moves on along the road as the car does, past the split too, closing in on the car and opening the view', () => {
    const at = (d: number) => driverCamera({ route: straight, dist: d, aspect: 1.6, band: BAND });
    const ds = [300, 250, 200, 150, 100, 50, 0, -40];
    for (let k = 1; k < ds.length; k++) {
      expect(at(ds[k]).eye.y).toBeGreaterThan(at(ds[k - 1]).eye.y);
      expect(at(ds[k]).hfov).toBeGreaterThanOrEqual(at(ds[k - 1]).hfov);
    }
    expect(at(60).back).toBeLessThan(at(300).back);
    expect(at(300).eye.h).toBeGreaterThan(at(60).eye.h);
    expect(driverFov(300)).toBeLessThan(driverFov(0));
    // Small steps of the car make small steps of the camera: no jumps.
    for (let d = 300; d > -60; d -= 1) {
      const a = at(d);
      const b = at(d - 1);
      expect(Math.hypot(b.eye.x - a.eye.x, b.eye.y - a.eye.y)).toBeLessThan(2.5);
      expect(Math.abs(b.pitch - a.pitch)).toBeLessThan(0.5);
    }
  });

  it('looks into a bend ahead, and follows the road round it past the split', () => {
    const before = driverCamera({ route: bend, dist: 0, aspect: 1.6, band: BAND });
    // Looking along the road: between north (the road here) and east (where it goes).
    expect(before.yaw).toBeGreaterThan(3);
    expect(before.yaw).toBeLessThan(60);
    expect(before.car.heading).toBeLessThan(2);
    const after = driverCamera({ route: bend, dist: -150, aspect: 1.6, band: BAND });
    // Round the bend the car heads east and the camera rides behind it on the curve.
    expect(after.car.heading).toBeGreaterThan(60);
    expect(after.eye.x).toBeGreaterThan(5);
    expect(Math.hypot(after.eye.x - after.car.x, after.eye.y - after.car.y)).toBeLessThanOrEqual(after.back + 0.01);
    const car = onScreen(after, { x: after.car.x, y: after.car.y, h: after.car.h });
    expect(car.front).toBe(true);
    expect(car.x).toBeGreaterThan(0.2);
    expect(car.x).toBeLessThan(0.8);
  });

  it('keeps the car in view coming out of a loop or a U-turn just behind it', () => {
    // South for 60 m, a U-turn of radius 15 m, then north to the split.
    const r = 15;
    const loop = path((s) => {
      const a = s + 340;
      if (a < 60) return [0, -300 - a, 0];
      const arc = Math.PI * r;
      if (a < 60 + arc) {
        const t = (a - 60) / r;
        return [r - r * Math.cos(t), -360 - r * Math.sin(t), 0];
      }
      return [2 * r, -360 + (a - 60 - arc), 0];
    });
    for (const d of [270, 250, 230]) {
      const c = driverCamera({ route: loop, dist: d, aspect: 1.6, band: BAND });
      const car = onScreen(c, { x: c.car.x, y: c.car.y, h: c.car.h });
      expect(car.front).toBe(true);
      expect(car.x).toBeGreaterThan(0.2);
      expect(car.x).toBeLessThan(0.8);
      expect(car.y).toBeGreaterThan(BAND[0]);
      expect(car.y).toBeLessThan(BAND[1] + 0.02);
    }
  });

  it('keeps the top of a climb ahead in view under the signs', () => {
    const c = driverCamera({ route: ramp, dist: 120, aspect: 1.6, band: BAND });
    const top = onScreen(c, { x: 0, y: 150, h: 14 });
    expect(top.front).toBe(true);
    expect(top.y).toBeGreaterThan(BAND[0]);
    // And the camera climbs with the road once it is on the ramp.
    const up = driverCamera({ route: ramp, dist: -120, aspect: 1.6, band: BAND });
    expect(up.eye.h).toBeGreaterThan(c.eye.h);
  });

  it('fits tall and wide views, within sensible zooms', () => {
    for (const aspect of [0.5, 0.8, 1.2, 2.2]) {
      const c = driverCamera({ route: straight, dist: 200, aspect, band: BAND });
      expect(c.vfov).toBeGreaterThanOrEqual(24);
      expect(c.vfov).toBeLessThanOrEqual(64);
      expect(hfovOf(c.vfov, aspect)).toBeCloseTo(c.hfov, 6);
      const car = onScreen(c, { x: 0, y: -200, h: 0 });
      expect(car.y).toBeGreaterThan(BAND[0]);
      expect(car.y).toBeLessThan(1);
    }
    expect(vfovOf(hfovOf(30, 1.4), 1.4)).toBeCloseTo(30, 6);
  });

  it('the map mode lets a split the car is reaching drop out of its aim smoothly', () => {
    expect(aheadWeight(2)).toBe(0);
    expect(aheadWeight(40)).toBe(1);
    // Another split close in front of the car stops pulling the view; the junction's own always does.
    expect(splitWeight(50, false)).toBe(0);
    expect(splitWeight(150, false)).toBe(1);
    expect(splitWeight(20, true)).toBe(1);
  });

  it('writes the distance on a split’s pin in tens of metres', () => {
    expect(formatSplitDistance(183)).toBe('180 m');
    expect(formatSplitDistance(236)).toBe('240 m');
    expect(formatSplitDistance(4)).toBe('10 m');
    expect(formatSplitDistance(1240)).toBe('1.2 km');
    expect(formatSplitDistance(183, 'imperial')).toMatch(/ft$/);
  });

  it('the map follows the car, closing in on the splits', () => {
    const far = followCamera(300);
    const near = followCamera(60);
    expect(far.lead).toBeGreaterThan(near.lead);
    expect(near.zoom).toBeGreaterThan(far.zoom);
    expect(far.zoom).toBeGreaterThanOrEqual(16.6);
  });
});
