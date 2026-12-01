import { describe, expect, it } from 'vitest';
import { aheadWeight, cameraHeight, frameFocus, hfovOf, splitWeight, vfovOf, zoomFor, type FrameInput } from '../src/junction/framing';
import { followCamera } from '../src/junction/zoomMap';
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
    // About 16° above the split from 300 m: over the flyovers in between.
    const deg = (Math.atan(cameraHeight(300, false) / 300) * 180) / Math.PI;
    expect(deg).toBeGreaterThan(12);
    expect(deg).toBeLessThan(20);
  });

  it('is a long lens far out and opens to a normal view near the split', () => {
    expect(zoomFor(300)).toBeLessThan(16);
    expect(zoomFor(300)).toBeGreaterThan(11);
    expect(zoomFor(150)).toBeGreaterThan(zoomFor(300));
    expect(zoomFor(40)).toBeGreaterThan(55);
    expect(vfovOf(hfovOf(30, 1.4), 1.4)).toBeCloseTo(30, 6);
  });

  it('puts the split in the middle of the band, with every split around it in view', () => {
    const cam = { x: 0, y: -300, h: 85 };
    const points = [
      { x: -8, y: -40, h: 0, w: 1 },
      { x: 8, y: -40, h: 0, w: 1 },
      { x: -30, y: 80, h: 0, w: 1 },
      { x: 25, y: 80, h: 0, w: 1 },
    ];
    const input: FrameInput = { ...cam, heading: 0, points, aspect: 1.4, band: [0.3, 0.75], hfovMin: 9, hfovMax: 72, hfov: zoomFor(300), aim: { x: 0, y: 0, h: 0 } };
    const f = frameFocus(input);
    const aim = screen(f, cam, { x: 0, y: 0, h: 0 }, 1.4);
    expect(aim.x).toBeCloseTo(0.5, 2);
    expect(aim.y).toBeCloseTo(0.525, 1);
    for (const p of points) {
      const q = screen(f, cam, p, 1.4);
      expect(q.x).toBeGreaterThan(0);
      expect(q.x).toBeLessThan(1);
    }
    // A wider junction opens the view wider; a long lens stays a long lens for a narrow one.
    const wide = frameFocus({ ...input, points: [...points, { x: -120, y: 60, h: 0, w: 1 }] });
    expect(wide.hfov).toBeGreaterThan(f.hfov);
    expect(f.hfov).toBeLessThan(20);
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

  it('the map follows the car, closing in on the splits', () => {
    const far = followCamera(300);
    const near = followCamera(60);
    expect(far.lead).toBeGreaterThan(near.lead);
    expect(near.zoom).toBeGreaterThan(far.zoom);
    expect(far.zoom).toBeGreaterThanOrEqual(16.6);
  });
});
