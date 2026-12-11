import { describe, expect, it } from 'vitest';
import { aheadWeight, bandFill, cameraHeight, forkWindow, frameFocus, hfovOf, splitWeight, vfovOf, zoomFor, type FrameInput } from '../src/junction/framing';
import type { RoadStrip } from '../src/junction/scene';
import { formatSplitDistance } from '../src/routing/instructions';

/** Where a point lands in the view (0..1 across, 0..1 down) for a frame from a camera. */
function screen(f: ReturnType<typeof frameFocus>, cam: { x: number; y: number; h: number }, p: { x: number; y: number; h: number }, aspect: number) {
  const R = Math.PI / 180;
  const dx = p.x - cam.x;
  const dy = p.y - cam.y;
  const az = (Math.atan2(dx, dy) / R - f.yaw) * R;
  const r = Math.hypot(dx, dy);
  const el = Math.atan2(p.h - cam.h, r) / R + f.pitch;
  const x = 0.5 + Math.tan(az) / (2 * Math.tan((f.hfov * R) / 2));
  const y = 0.5 - Math.tan(el * R) / (2 * Math.tan((f.vfov * R) / 2));
  void aspect;
  return { x, y };
}

describe('the junction view frames the junction from where the driver is', () => {
  it('stands higher over the car far out, and lower up a ramp', () => {
    expect(cameraHeight(300, false)).toBeGreaterThan(cameraHeight(150, false));
    expect(cameraHeight(150, false)).toBeGreaterThan(cameraHeight(40, false));
    expect(cameraHeight(300, true)).toBeLessThan(cameraHeight(300, false));
    const deg = (d: number) => (Math.atan(cameraHeight(d, false) / d) * 180) / Math.PI;
    // About 12° above the split from 300 m: the ways part across the view rather than up it,
    // still well over the road; steeper close to the split, and never down at the road.
    expect(deg(300)).toBeGreaterThan(10);
    expect(deg(300)).toBeLessThan(14);
    expect(deg(60)).toBeGreaterThan(deg(300) + 4);
    expect(cameraHeight(40, false)).toBeGreaterThanOrEqual(14);
  });

  it('is a long lens far out and opens to a normal view near the split', () => {
    expect(zoomFor(300)).toBeLessThan(16);
    expect(zoomFor(300)).toBeGreaterThan(11);
    expect(zoomFor(150)).toBeGreaterThan(zoomFor(300));
    expect(zoomFor(40)).toBeGreaterThan(55);
    expect(vfovOf(hfovOf(30, 1.4), 1.4)).toBeCloseTo(30, 6);
  });

  it('fills the band exactly at the zoom it works out', () => {
    const R = Math.PI / 180;
    for (const [elMin, elMax, b0, b1] of [
      [-20, -12, 0.3, 0.75],
      [-14, -3, 0.25, 0.8],
      [-35, -25, 0.4, 0.7],
    ]) {
      const vfov = bandFill(elMin, elMax, b0, b1);
      const T = Math.tan((vfov * R) / 2);
      // Looking down so the lowest point is at the bottom of the band: the highest is at its top.
      const pitch = Math.atan((1 - 2 * b1) * T) / R - elMin;
      expect(0.5 - Math.tan((elMax + pitch) * R) / (2 * T)).toBeCloseTo(b0, 4);
    }
  });

  it('fills the band with the ways off the split: the split low in it, the ways rising across it', () => {
    const cam = { x: 0, y: -300, h: 64 };
    // The lanes just before the split, and two ways parting from it to 100 m on.
    const ways = [
      { x: -6, y: -15, h: 0, w: 1 },
      { x: 6, y: -15, h: 0, w: 1 },
      { x: -40, y: 100, h: 0, w: 1 },
      { x: -22, y: 100, h: 0, w: 1 },
      { x: 18, y: 100, h: 0, w: 1 },
      { x: 34, y: 100, h: 0, w: 1 },
    ];
    const input: FrameInput = { ...cam, heading: 0, points: ways, aspect: 2.06, band: [0.3, 0.75], hfovMin: 9, hfovMax: 72, hfov: zoomFor(300) };
    const f = frameFocus(input);
    const q = ways.map((p) => screen(f, cam, p, 2.06));
    // The lanes before the split at the bottom of the band, the far ends of the ways at its top.
    expect(Math.max(...q.map((p) => p.y))).toBeCloseTo(0.75, 1);
    expect(Math.min(...q.map((p) => p.y))).toBeGreaterThan(0.28);
    for (const p of q) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1);
    }
    // The split itself sits in the lower half of the band, so the ways have the room above it.
    const split = screen(f, cam, { x: 0, y: 0, h: 0 }, 2.06);
    expect(split.y).toBeGreaterThan(0.6);
    // A wider junction opens the view wider; a long lens stays a long lens for a narrow one.
    const wide = frameFocus({ ...input, points: [...ways, { x: -160, y: 60, h: 0, w: 1 }] });
    expect(wide.hfov).toBeGreaterThan(f.hfov);
    expect(f.hfov).toBeLessThan(20);
    // Points that need not fit up and down (another split, the gantry) widen the view a little at
    // most, and do not move the ways off the band.
    const others = frameFocus({ ...input, points: [...ways, { x: -400, y: 300, h: 0, w: 1, v: false }, { x: 0, y: -8, h: 9, w: 1, v: false }] });
    expect(others.hfov).toBeLessThan(f.hfov * 1.8);
    const qo = ways.map((p) => screen(others, cam, p, 2.06));
    expect(Math.max(...qo.map((p) => p.y))).toBeCloseTo(0.75, 1);
    // Opened wider than the ways need, the view keeps them at the bottom of the band.
    const opened = frameFocus({ ...input, hfov: 40 });
    const qw = ways.map((p) => screen(opened, cam, p, 2.06));
    expect(Math.max(...qw.map((p) => p.y))).toBeCloseTo(0.75, 1);
    expect(Math.min(...qw.map((p) => p.y))).toBeGreaterThan(0.4);
  });

  it('frames a narrow fork further on than a wide one: until its ways have parted', () => {
    const strip = (id: string, role: RoadStrip['role'], pts: [number, number][], width: number): RoadStrip => {
      const s = [0];
      for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return { id, role, cls: 'motorway', pts, h: pts.map(() => 0), width: pts.map(() => width), lanes: pts.map(() => 2), laneWidth: 3.5, shoulder: 1, oneway: true, guardrail: false, tunnel: pts.map(() => false), s };
    };
    const fork = (deg: number) => {
      const t = Math.tan((deg * Math.PI) / 180);
      const route: [number, number][] = [];
      const branch: [number, number][] = [];
      for (let y = 0; y <= 200; y += 5) {
        route.push([3.5, y]);
        branch.push([-3.5 - y * t, y]);
      }
      const r = strip('taken', 'taken', route, 7);
      return { route: { pts: route, h: route.map(() => 0), s: r.s }, roads: [r, strip('b', 'branch', branch, 7)], routeHalf: route.map(() => 3.5), arrowWidth: 3 };
    };
    expect(forkWindow(fork(4))).toBeGreaterThan(forkWindow(fork(12)));
    expect(forkWindow(fork(30))).toBe(55);
    expect(forkWindow(fork(2))).toBe(140);
  });

  it('lets a split the car is reaching drop out of the frame smoothly', () => {
    expect(aheadWeight(2)).toBe(0);
    expect(aheadWeight(40)).toBe(1);
    // Another split close in front of the car stops pulling the view; the junction's own always does.
    expect(splitWeight(50, false)).toBe(0);
    expect(splitWeight(150, false)).toBe(1);
    expect(splitWeight(20, true)).toBe(1);
    const cam = { x: 0, y: -100, h: 35 };
    const base: FrameInput = { ...cam, heading: 0, points: [{ x: 0, y: 0, h: 0, w: 1 }, { x: 6, y: 20, h: 0, w: 1 }], aspect: 1.4, band: [0.3, 0.75], hfovMin: 9, hfovMax: 72 };
    const far = { x: -60, y: -60, h: 0 };
    const at = (w: number) => frameFocus({ ...base, points: [...base.points, { ...far, w }] });
    // Partly counted, the far point widens the frame partly: no jump.
    expect(at(0.5).hfov).toBeGreaterThan(at(0).hfov);
    expect(at(0.5).hfov).toBeLessThan(at(1).hfov);
  });

  it('writes the distance on a split’s pin in tens of metres', () => {
    expect(formatSplitDistance(183)).toBe('180 m');
    expect(formatSplitDistance(236)).toBe('240 m');
    expect(formatSplitDistance(4)).toBe('10 m');
    expect(formatSplitDistance(1240)).toBe('1.2 km');
    expect(formatSplitDistance(183, 'imperial')).toMatch(/ft$/);
  });

});
