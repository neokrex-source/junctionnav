/**
 * Several forks close together: a five-lane expressway loses its left lane to a slip road 120 m
 * before the junction's split, splits two and two there (the route keeps right), and the right
 * pair loses its right lane to an exit 100 m on. The junction view finds every split, draws the
 * roads leaving as other ways, and puts the lanes to be in where they lead through all three.
 */
import { describe, expect, it } from 'vitest';
import { LocalFrame, xyBearing, type LngLat, type XY } from '../src/geo/geo';
import { detectJunctions } from '../src/junction/detect';
import type { OsmData, OsmWay } from '../src/junction/osmdata';
import { buildScene, type JunctionScene } from '../src/junction/scene';
import { normalizeOsrm, type OsrmResponse } from '../src/routing/osrm';

const ORIGIN: LngLat = [101.6, 3.1];
const frame = new LocalFrame(ORIGIN);
const ll = (p: XY): LngLat => frame.toLngLat(p[0], p[1]);

/** Points every `step` metres along straight runs between control points (ends included). */
function densify(ctrl: XY[], step = 10): XY[] {
  const out: XY[] = [ctrl[0]];
  for (let i = 1; i < ctrl.length; i++) {
    const [a, b] = [ctrl[i - 1], ctrl[i]];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

function network() {
  const ids = new Map<string, number>();
  let next = 1;
  const id = (p: XY) => {
    const k = `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    if (!ids.has(k)) ids.set(k, next++);
    return ids.get(k)!;
  };
  const ways: OsmWay[] = [];
  const way = (pts: XY[], tags: Record<string, string>) => {
    ways.push({ id: ways.length + 1, nodes: pts.map(id), tags, geometry: pts.map((p) => ({ lon: ll(p)[0], lat: ll(p)[1] })) });
    return pts;
  };
  const mw = (lanes: number, more: Record<string, string> = {}) => ({ highway: 'motorway', oneway: 'yes', lanes: String(lanes), ref: 'E1', ...more });
  const link = (more: Record<string, string> = {}) => ({ highway: 'motorway_link', oneway: 'yes', lanes: '1', ...more });
  const a = way(densify([[0, -700], [0, -120]]), mw(5));
  const b = way(densify([[0, -120], [0, 0]]), mw(4));
  way(densify([[0, -120], [-4, -60], [-15, 0], [-40, 80], [-70, 150]]), link({ destination: 'R&R' }));
  way(densify([[0, 0], [-4, 60], [-15, 140], [-40, 260], [-70, 380]]), mw(2, { destination: 'Ipoh' }));
  const c = way(densify([[0, 0], [4, 60], [8, 100]]), mw(2, { ref: 'E35', destination: 'Kuala Lumpur' }));
  const d = way(densify([[8, 100], [10, 200], [12, 500]]), mw(1, { ref: 'E35' }));
  way(densify([[8, 100], [14, 150], [30, 210], [55, 270]]), link({ destination: 'Kepong' }));
  const osm: OsmData = { ways, nodes: [] };
  const line = [...a, ...b.slice(1), ...c.slice(1), ...d.slice(1)];
  return { osm, line };
}

function routeOver(line: XY[]): OsrmResponse {
  const coords = line.map(ll);
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const iJ = line.findIndex((p) => p[0] === 0 && p[1] === 0);
  const brg = (i: number, j: number) => Math.round(xyBearing(line[j][0] - line[i][0], line[j][1] - line[i][1]));
  const L = (ind: string, valid: boolean) => ({ indications: [ind], valid });
  const step = (i: number, type: string, extra: Record<string, unknown>, dist: number) => ({
    distance: dist,
    duration: dist / 25,
    name: 'Lebuhraya',
    mode: 'driving',
    driving_side: 'left' as const,
    maneuver: { type, location: coords[i], bearing_before: i > 0 ? brg(i - 1, i) : 0, bearing_after: i < line.length - 1 ? brg(i, i + 1) : 0, ...(extra.modifier ? { modifier: extra.modifier } : {}) },
    intersections: [{ location: coords[i], bearings: [brg(i, Math.min(i + 1, line.length - 1))], entry: [true], out: 0, ...(extra.lanes ? { lanes: extra.lanes } : {}), classes: ['motorway'] }],
  });
  const total = cum[cum.length - 1];
  const fork = step(iJ, 'fork', { modifier: 'slight right', lanes: [L('slight left', false), L('slight left', false), L('slight right', true), L('slight right', true)] }, total - cum[iJ]);
  // The fork's intersection: the left road, the way in and the route's road.
  fork.intersections[0] = { location: coords[iJ], bearings: [4, 180, 356], entry: [true, false, true], in: 1, out: 0, lanes: fork.intersections[0].lanes, classes: ['motorway'] } as never;
  return {
    code: 'Ok',
    routes: [
      {
        distance: total,
        duration: total / 25,
        geometry: { type: 'LineString', coordinates: coords },
        legs: [{ steps: [step(0, 'depart', {}, cum[iJ]), fork, step(line.length - 1, 'arrive', {}, 0)], summary: '', distance: total, duration: total / 25 }],
      },
    ],
  } as unknown as OsrmResponse;
}

const { osm, line } = network();
const route = normalizeOsrm(routeOver(line), 'Test')[0];
const cand = detectJunctions(route)[0];
const sc: JunctionScene = buildScene(route, cand, osm);
/** The lanes to be in at a distance along the route: middle (metres east of the line) and width. */
const lanesAt = (s: number) => {
  const i = sc.route.s.findIndex((v) => v >= s);
  return { x: sc.route.pts[i][0], width: sc.routeHalf[i] * 2 };
};

describe("several forks close together", () => {
  it('finds the junction’s split and the other two, in order', () => {
    expect(cand.kind).toBe('fork');
    expect(sc.source).toBe('osm');
    const sp = sc.splits!;
    expect(sp.map((x) => Math.round(x.s / 10) * 10)).toEqual([-120, 0, 100]);
    expect(sp.map((x) => x.side)).toEqual(['left', 'left', 'right']);
    expect(sp.map((x) => x.route)).toEqual([false, true, false]);
    expect(sc.laneHorizon).toBeCloseTo(100, -1);
  });

  it('draws the roads leaving at the other splits as other ways', () => {
    const forks = sc.roads.filter((r) => r.id.startsWith('fork'));
    expect(forks).toHaveLength(2);
    for (const f of forks) expect(f.role).toBe('branch');
    // And as lines on the navigation map too.
    expect(sc.forks!.length).toBe(3);
  });

  it('keeps the lanes to be in on the lanes that lead through all three splits', () => {
    const lw = 3.6;
    // Five lanes, the left one goes off to the slip road: the 4th from the left (lane middles at
    // -7.2, -3.6, 0, 3.6 and 7.2 m across the road).
    expect(lanesAt(-250).width).toBeCloseTo(lw, 0);
    expect(lanesAt(-250).x).toBeCloseTo(lw, 0);
    // Four lanes to the split, two each way, and the right of the route's two goes off at the
    // exit after it: the 3rd from the left.
    expect(lanesAt(-40).width).toBeCloseTo(lw, 0);
    // The lane does not jump at the slip road's split.
    expect(Math.abs(lanesAt(-128).x - lanesAt(-112).x)).toBeLessThan(0.8);
    // On the road taken, its left lane, then the whole road after the exit.
    const t = sc.roads.find((r) => r.role === 'taken')!;
    const tAt = (s: number) => t.pts[t.s.findIndex((v) => v >= s)];
    expect(lanesAt(50).width).toBeCloseTo(lw, 0);
    expect(lanesAt(50).x).toBeLessThan(tAt(50)[0]);
    expect(lanesAt(250).width).toBeCloseTo(t.width[t.s.findIndex((v) => v >= 250)], 0);
  });

  it('puts each split where the roads part', () => {
    const [slip, own, exit] = sc.splits!;
    // The slip road leaves on the left of the five lanes: its split one lane in from the left edge.
    expect(slip.p[0]).toBeCloseTo(-9 + 3.6, 0);
    // The junction's split between the two pairs.
    expect(Math.abs(own.p[0])).toBeLessThan(1.5);
    // The exit's split on the right of the road taken, a lane in from its left edge.
    expect(exit.p[0]).toBeGreaterThan(4);
  });
});
