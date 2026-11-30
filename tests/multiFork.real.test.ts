/**
 * Junction views where several forks come close together, on the real Peninsular Malaysia pack
 * (PACK_DIR, as on GitHub Actions): every junction view of 16 Klang Valley trips with the other
 * splits around the junction's own (slip roads before it, exits soon after it), and what the view
 * makes of them. Prints a table and fails where the lanes to be in jump sideways, leave the road,
 * or the splits are out of order.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LngLat } from '../src/geo/geo';
import { detectJunctions } from '../src/junction/detect';
import { buildScene } from '../src/junction/scene';
import { OfflineGraph } from '../src/offline/graph';
import { junctionData } from '../src/offline/queries';
import { OfflineRouter } from '../src/offline/router';
import { normalizeOsrm } from '../src/routing/osrm';

const dir = process.env.PACK_DIR;
const ab = (f: string) => {
  const b = readFileSync(join(dir!, f));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const TRIPS: [string, LngLat, LngLat][] = [
  ['KLCC to KLIA', [101.7119, 3.1578], [101.7099, 2.7456]],
  ['Mid Valley to Sunway', [101.6772, 3.1181], [101.607, 3.0731]],
  ['Bangsar South to Wangsa Maju', [101.6656, 3.111], [101.7316, 3.205]],
  ['Putrajaya to Cyberjaya', [101.6939, 2.9264], [101.655, 2.9213]],
  ['Ampang to Cheras', [101.7576, 3.1593], [101.736, 3.09]],
  ['Damansara to Kepong', [101.6195, 3.1365], [101.638, 3.214]],
  ['Shah Alam to Klang', [101.5183, 3.0733], [101.4455, 3.0449]],
  ['Jalan Duta to Sungai Buloh', [101.67, 3.172], [101.565, 3.205]],
  ['DASH to Penchala', [101.59416, 3.15696], [101.6462, 3.16528]],
  ['MEX to Tun Razak', [101.71169, 3.11065], [101.72285, 3.15033]],
  ['DUKE to Wangsa Maju', [101.7186, 3.18325], [101.73602, 3.2016]],
  ['Sungai Besi to SUKE', [101.71294, 3.02373], [101.7059, 3.06608]],
  ['Klang to KLCC', [101.4455, 3.0449], [101.7119, 3.1578]],
  ['Subang to Petaling Jaya', [101.5497, 3.1306], [101.6424, 3.1073]],
  ['KL Sentral to Bukit Jalil', [101.6869, 3.1342], [101.6913, 3.0585]],
  ['Mont Kiara to KLCC', [101.6505, 3.1665], [101.7119, 3.1578]],
];

describe.skipIf(!dir)('several forks close together, on real roads', () => {
  it('finds the other splits around each junction and keeps the lanes to be in on the road', () => {
    const G = new OfflineGraph(ab('graph.bin'));
    const router = new OfflineRouter(G);
    const lines: string[] = ['SEVERAL FORKS CLOSE TOGETHER'];
    const bad: string[] = [];
    let views = 0;
    let multi = 0;
    let narrowed = 0;
    for (const [name, a, b] of TRIPS) {
      const res = router.route({ coords: [a, b], bearings: [null, null] });
      if (res.code !== 'Ok') continue;
      const route = normalizeOsrm(res, 'Offline')[0];
      for (const j of detectJunctions(route)) {
        const sc = buildScene(route, j, junctionData(G, [j.location], 450));
        if (sc.source !== 'osm') continue;
        views++;
        const sp = sc.splits ?? [];
        const where = `${name} ${(j.s / 1000).toFixed(2)} km ${j.kind} @${j.location[1].toFixed(5)},${j.location[0].toFixed(5)}`;
        if (!sp.some((x) => Math.abs(x.s) < 0.5 && x.route)) bad.push(`${where}: no split of its own`);
        if (sp.some((x, i) => i > 0 && x.s < sp[i - 1].s)) bad.push(`${where}: splits out of order`);
        // The lanes to be in: across their road, moving over smoothly (no jump sideways), on the
        // road, at least half a lane wide; and the roads themselves never fold back.
        const r = sc.route;
        const road = (s: number) => sc.roads.find((x) => x.role === (s <= 0 ? 'approach' : 'taken'))!;
        const across = (i: number) => {
          const st = road(r.s[i]);
          const k = Math.max(0, st.s.findIndex((v) => v >= r.s[i] - 0.01));
          const a = st.pts[Math.max(0, k - 1)];
          const b = st.pts[Math.min(st.pts.length - 1, k + 1)];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return ((r.pts[i][0] - st.pts[k][0]) * (b[1] - a[1]) - (r.pts[i][1] - st.pts[k][1]) * (b[0] - a[0])) / len;
        };
        for (let i = 1; i < r.pts.length; i++) {
          if (r.s[i] < -330 || r.s[i] > 250 || (r.s[i - 1] <= 0) !== (r.s[i] <= 0)) continue;
          const step = Math.abs(across(i) - across(i - 1));
          if (step > 1.5) {
            bad.push(`${where}: the lanes jump ${step.toFixed(1)} m sideways at ${Math.round(r.s[i])} m`);
            break;
          }
        }
        // (City streets turn sharp corners of 90° and a little more; a road folding back turns
        // much further.)
        for (const st of sc.roads.filter((x) => x.role !== 'context')) {
          for (let i = 2; i < st.pts.length; i++) {
            const [p0, p1, p2] = [st.pts[i - 2], st.pts[i - 1], st.pts[i]];
            const [ax, ay, bx, by] = [p1[0] - p0[0], p1[1] - p0[1], p2[0] - p1[0], p2[1] - p1[1]];
            if (ax * bx + ay * by < -0.5 * Math.hypot(ax, ay) * Math.hypot(bx, by)) {
              bad.push(`${where}: ${st.id} folds back at ${Math.round(st.s[i])} m`);
              break;
            }
          }
        }
        for (let i = 0; i < r.pts.length; i += 5) {
          const st = road(r.s[i]);
          const k = st.s.findIndex((v) => v >= r.s[i]);
          const w = st.width[Math.max(0, k)] ?? 0;
          if (sc.routeHalf[i] > w / 2 + 0.6 || sc.routeHalf[i] < 0.25 * sc.laneWidth) {
            bad.push(`${where}: the lanes to be in are ${(sc.routeHalf[i] * 2).toFixed(1)} m wide on a ${w.toFixed(1)} m road at ${Math.round(r.s[i])} m`);
            break;
          }
        }
        const others = sp.filter((x) => Math.abs(x.s) >= 0.5);
        if (!others.length) continue;
        multi++;
        const halfAt = (s: number) => sc.routeHalf[Math.max(0, r.s.findIndex((v) => v >= s))];
        const thinner = (sc.laneHorizon ?? 0) > 0 && halfAt(sc.laneHorizon! - 5) < halfAt(sc.laneHorizon! + 40) - 0.5;
        if (thinner) narrowed++;
        lines.push(`  ${where}: splits ${sp.map((x) => `${Math.round(x.s)}${x.side[0]}${x.route ? '*' : ''}`).join(' ')}${thinner ? ', lanes narrowed for the next split' : ''}`);
      }
    }
    lines.push('', `  ${views} views from the road data, ${multi} with other splits close by, ${narrowed} with the lanes to be in narrowed for a split after the junction's`);
    if (bad.length) lines.push('', '  PROBLEMS:', ...bad.map((x) => `    ${x}`));
    console.log(lines.join('\n'));
    expect(views).toBeGreaterThan(40);
    expect(multi).toBeGreaterThan(15);
    expect(bad).toEqual([]);
  }, 600_000);
});
