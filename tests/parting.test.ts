import { describe, expect, it } from 'vitest';
import { buildDemo } from '../src/demo/network';
import { detectJunctions } from '../src/junction/detect';
import { buildScene, partingGap, type RoadStrip } from '../src/junction/scene';
import { normalizeOsrm } from '../src/routing/osrm';

const demo = buildDemo();
const route = normalizeOsrm(structuredClone(demo.osrm), 'Demo')[0];
const js = detectJunctions(route);

/** Centre point and width of a strip `d` metres from the split along it (sgn -1: before it). */
function at(st: RoadStrip, d: number, sgn: number) {
  const target = sgn * d;
  for (let i = 0; i + 1 < st.s.length; i++) {
    const lo = Math.min(st.s[i], st.s[i + 1]);
    const hi = Math.max(st.s[i], st.s[i + 1]);
    if (target < lo || target > hi) continue;
    const t = (target - st.s[i]) / (st.s[i + 1] - st.s[i] || 1);
    return { x: st.pts[i][0] + (st.pts[i + 1][0] - st.pts[i][0]) * t, y: st.pts[i][1] + (st.pts[i + 1][1] - st.pts[i][1]) * t, w: st.width[i] + (st.width[i + 1] - st.width[i]) * t, h: st.h[i] };
  }
  return null;
}
/** Edge to edge distance between two roads d metres from the split (negative: they overlap). */
function gapAt(a: RoadStrip, b: RoadStrip, d: number, sgn: number) {
  const p = at(a, d, sgn);
  const q = at(b, d, sgn);
  if (!p || !q) return null;
  return Math.hypot(p.x - q.x, p.y - q.y) - (p.w + q.w) / 2;
}

describe('roads parting and joining in the junction view', () => {
  for (const j of js) {
    it(`${j.kind}: the roads at the split part at an angle, not alongside as one wide road`, () => {
      const sc = buildScene(route, j, demo.osm);
      const merge = j.kind === 'merge';
      const sgn = merge ? -1 : 1;
      const mine = sc.roads.find((r) => r.role === (merge ? 'approach' : 'taken'))!;
      const others = sc.roads.filter((r) => r.role === (merge ? 'incoming' : 'branch') && Math.abs(r.s[merge ? r.s.length - 1 : 0]) < 1);
      expect(others.length, 'other roads at the split').toBeGreaterThan(0);
      for (const o of others) {
        // At the nose they meet; from there they come apart, a lane's width or so by 70 m, where level.
        const g0 = gapAt(mine, o, 2, sgn)!;
        expect(g0).toBeLessThan(1.5);
        for (const d of [40, 60, 80, 120]) {
          const g = gapAt(mine, o, d, sgn);
          const pa = at(mine, d, sgn);
          const pb = at(o, d, sgn);
          if (g == null || !pa || !pb || Math.abs(pa.h - pb.h) > 1) continue;
          expect(g, `${j.kind} gap at ${d} m`).toBeGreaterThan(partingGap(d, mine.laneWidth) * 0.6);
        }
      }
    });
  }

  it('paints the gore at the nose: from where the edges meet, opening outwards', () => {
    let seen = 0;
    for (const j of js) {
      const sc = buildScene(route, j, demo.osm);
      for (const g of sc.gores ?? []) {
        seen++;
        expect(g.main.length).toBe(g.other.length);
        expect(g.h.length).toBe(g.main.length);
        const w = (i: number) => Math.hypot(g.main[i][0] - g.other[i][0], g.main[i][1] - g.other[i][1]);
        expect(w(0)).toBeLessThan(1);
        expect(w(g.main.length - 1)).toBeGreaterThan(w(0) + 1);
        // At a split on the route (the junction's or one just before or after it), not somewhere else.
        const near = Math.min(...sc.route.pts.map((p) => Math.hypot(p[0] - g.main[0][0], p[1] - g.main[0][1])));
        expect(near).toBeLessThan(12);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3);
  });

  it('opens the gap from nothing at the split to over a lane by 70 m', () => {
    expect(partingGap(0, 3.5)).toBe(0);
    expect(partingGap(35, 3.5)).toBeGreaterThan(0.5);
    expect(partingGap(70, 3.5)).toBeGreaterThan(3.5);
    expect(partingGap(200, 3.5)).toBeCloseTo(partingGap(70, 3.5), 5);
  });
});
