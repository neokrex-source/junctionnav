/**
 * Junction view audit (dev only): real junctions from an offline pack, rendered by the app's own
 * junction view at the size it has in the car, with numbers on how well each frame shows the
 * split and the ways off it. Driven by scripts/dev/jv-audit.cjs.
 */
import '../styles/app.css';
import * as THREE from 'three';
import { type LngLat, type XY } from '../geo/geo';
import { detectJunctions, type JunctionCandidate } from '../junction/detect';
import * as framing from '../junction/framing';
import { buildScene, type JunctionScene, type RoadStrip } from '../junction/scene';
import { guessTheme, SIGN_THEMES } from '../junction/signs';
import { OfflineGraph } from '../offline/graph';
import { OfflineTerrainProvider, TerrainPackReader } from '../offline/offlineTerrain';
import { junctionData } from '../offline/queries';
import { OfflineRouter } from '../offline/router';
import { normalizeOsrm } from '../routing/osrm';
import type { Route } from '../routing/types';
import { h } from '../ui/dom';
import { JunctionPanel } from '../ui/junctionPanel';

let G: OfflineGraph | null = null;
let router: OfflineRouter | null = null;
let terrain: OfflineTerrainProvider | null = null;
const routes: Route[] = [];
const cands: JunctionCandidate[][] = [];
const scenes = new Map<string, JunctionScene>();

const host = h('div', { class: 'guide', 'data-jv-size': '1:3', style: 'position:relative;inset:auto;width:412px;--jv-h:200px' });
document.getElementById('audit')!.append(host);
const panel = new JunctionPanel(host);

async function load(base: string) {
  const get = async (f: string) => {
    const r = await fetch(base + f);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r;
  };
  G = new OfflineGraph(await (await get('graph.bin')).arrayBuffer());
  router = new OfflineRouter(G);
  const blob = await (await get('terrain.bin')).blob();
  terrain = new OfflineTerrainProvider(new TerrainPackReader({ key: () => 'pack', blob: async () => blob }));
}

/** Routes a trip (lat,lon pairs) and lists its junction views. */
function plan(trip: { from: [number, number]; to: [number, number]; heading?: number }) {
  const coords: LngLat[] = [
    [trip.from[1], trip.from[0]],
    [trip.to[1], trip.to[0]],
  ];
  const res = router!.route({ coords, bearings: [trip.heading ?? null, null] });
  if (res.code !== 'Ok') return { error: res.message ?? res.code };
  const route = normalizeOsrm(res, 'Offline')[0];
  const js = detectJunctions(route);
  routes.push(route);
  cands.push(js);
  const ri = routes.length - 1;
  return {
    ri,
    km: route.distance / 1000,
    junctions: js.map((j, ji) => {
      const st = route.steps[j.stepIndex];
      return { ji, id: j.id, kind: j.kind, s: j.s, lat: j.location[1], lon: j.location[0], step: `${st.type}/${st.modifier ?? ''} ${st.ref ?? ''} ${st.name ?? ''}`.trim(), dest: st.destinations ?? '' };
    }),
  };
}

async function sceneOf(ri: number, ji: number): Promise<JunctionScene> {
  const key = `${ri}:${ji}`;
  let sc = scenes.get(key);
  if (!sc) {
    const route = routes[ri];
    const j = cands[ri][ji];
    const t = await terrain!.fetch(j.location, 950);
    sc = buildScene(route, j, junctionData(G!, [j.location], 450), { lang: 'en', terrain: t });
    scenes.set(key, sc);
  }
  return sc;
}

/** The view's size: the junction view at 1:3 (or 2:3) under the banner on a phone. */
function size(w: number, hgt: number) {
  host.style.width = `${w}px`;
  host.style.setProperty('--jv-h', `${hgt}px`);
  panel.el.dataset.compact = String(hgt < 240);
}

async function show(ri: number, ji: number, d: number) {
  const sc = await sceneOf(ri, ji);
  panel.show(sc, SIGN_THEMES[guessTheme(sc.origin)], { night: false, lang: 'en', units: 'metric', total: 1000 });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  panel.setDistance(d);
  panel.renderNow();
  return measure(sc, d);
}

type R3 = {
  jv: JunctionScene;
  camera: THREE.PerspectiveCamera;
  scene3: THREE.Scene;
  topInset: number;
  bottomInset: number;
  width: number;
  height: number;
  camDist(): number;
};

/** Along a strip from its start: the point `a` metres on. */
function along(pts: XY[], hs: number[], a: number): [number, number, number] | null {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + l >= a) {
      const t = l > 0 ? (a - acc) / l : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t, hs[i - 1] + (hs[i] - hs[i - 1]) * t];
    }
    acc += l;
  }
  return null;
}

/** The route from `s0` on (s relative to the split). */
function routeFrom(jv: JunctionScene, s: number): [number, number, number] | null {
  const r = jv.route;
  for (let i = 1; i < r.pts.length; i++) {
    if (r.s[i] >= s) {
      const t = r.s[i] > r.s[i - 1] ? (s - r.s[i - 1]) / (r.s[i] - r.s[i - 1]) : 0;
      if (t < 0) return null;
      return [r.pts[i - 1][0] + (r.pts[i][0] - r.pts[i - 1][0]) * t, r.pts[i - 1][1] + (r.pts[i][1] - r.pts[i - 1][1]) * t, r.h[i - 1] + (r.h[i] - r.h[i - 1]) * t];
    }
  }
  return null;
}

const v3 = new THREE.Vector3();
let occlusion = false;
const ray = new THREE.Raycaster();

function measure(scRaw: JunctionScene, d: number) {
  const R = (panel as unknown as { renderer: R3 }).renderer;
  const jv = R.jv;
  const W = R.width;
  const H = R.height;
  const top = R.topInset;
  const bottom = H - R.bottomInset;
  const cam = R.camera;
  const proj = (p: [number, number, number]) => {
    v3.set(p[0], p[2], -p[1]).project(cam);
    return { x: ((v3.x + 1) / 2) * W, y: ((1 - v3.y) / 2) * H, front: v3.z < 1 };
  };
  const meshes: THREE.Object3D[] = [];
  R.scene3.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.visible) meshes.push(o);
  });
  /** Hidden behind something more than 3 m in front of it (only with occlusion on: it is slow). */
  const hidden = (p: [number, number, number]) => {
    if (!occlusion) return false;
    const target = new THREE.Vector3(p[0], p[2] + 0.4, -p[1]);
    const dir = target.clone().sub(cam.position);
    const dist = dir.length();
    ray.set(cam.position, dir.normalize());
    ray.far = dist - 3;
    ray.near = 1;
    const hits = ray.intersectObjects(meshes, false).filter((x) => {
      const m = x.object as THREE.Mesh;
      const mat = m.material as THREE.Material & { opacity?: number; transparent?: boolean };
      return !(mat.transparent && (mat.opacity ?? 1) < 0.6) && mat.depthWrite !== false;
    });
    return hits.length > 0;
  };
  const inBand = (q: { x: number; y: number; front: boolean }) => q.front && q.x >= 4 && q.x <= W - 4 && q.y >= top && q.y <= bottom;
  const inView = (q: { x: number; y: number; front: boolean }) => q.front && q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H;

  const split = routeFrom(jv, 0);
  const sp = split ? proj(split) : null;
  // The ways off the junction's own split: the route on, and every road leaving there.
  const own = jv.roads.filter((r) => r.role === 'branch' && Math.abs(r.s[0]) < 25);
  const incoming = jv.roads.filter((r) => r.role === 'incoming');
  const AS = [15, 30, 50, 80, 120];
  const ways: { id: string; pts: ({ x: number; y: number; band: boolean; view: boolean; hid: boolean } | null)[] }[] = [];
  const routePts = AS.map((a) => {
    const p = routeFrom(jv, a);
    if (!p) return null;
    const q = proj(p);
    return { x: q.x, y: q.y, band: inBand(q), view: inView(q), hid: hidden(p) };
  });
  ways.push({ id: 'route', pts: routePts });
  for (const b of own) {
    ways.push({
      id: b.id,
      pts: AS.map((a) => {
        const p = along(b.pts, b.h, a);
        if (!p) return null;
        const q = proj(p);
        return { x: q.x, y: q.y, band: inBand(q), view: inView(q), hid: hidden(p) };
      }),
    });
  }
  for (const b of incoming) {
    const rev = [...b.pts].reverse();
    const hr = [...b.h].reverse();
    ways.push({
      id: `in:${b.id}`,
      pts: AS.map((a) => {
        const p = along(rev, hr, a);
        if (!p) return null;
        const q = proj(p);
        return { x: q.x, y: q.y, band: inBand(q), view: inView(q), hid: hidden(p) };
      }),
    });
  }
  // How far apart the ways are on screen at each distance past the split (pixels, smallest pair).
  const sep = AS.map((_, k) => {
    let best = Infinity;
    for (let i = 0; i < ways.length; i++)
      for (let j = i + 1; j < ways.length; j++) {
        const a = ways[i].pts[k];
        const b = ways[j].pts[k];
        if (a && b) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
      }
    return Number.isFinite(best) ? Math.round(best) : null;
  });
  // The approach before the split, in view.
  const appr = [-60, -30].map((s) => {
    const p = routeFrom(jv, s);
    return p ? inBand(proj(p)) : null;
  });
  const c = cam.position;
  return {
    d,
    camDist: R.camDist(),
    W,
    H,
    top: Math.round(top),
    bottom: Math.round(bottom),
    fov: +cam.fov.toFixed(1),
    hfov: +((2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect) * 180) / Math.PI).toFixed(1),
    cam: [c.x, -c.z, c.y].map((v) => Math.round(v)),
    split: sp ? { x: Math.round(sp.x), y: Math.round(sp.y), band: inBand(sp), hid: split ? hidden(split) : null } : null,
    ways: ways.map((w) => ({ id: w.id, pts: w.pts.map((p) => (p ? { x: Math.round(p.x), y: Math.round(p.y), band: p.band, view: p.view, hid: p.hid } : null)) })),
    sep,
    appr,
    kind: scRaw.kind,
    source: scRaw.source,
    vertical: scRaw.vertical,
    nSplits: scRaw.splits?.length ?? 1,
    nOwn: own.length,
    nIncoming: incoming.length,
  };
}

/**
 * The camera from `from` to `to` metres before the split every `step` metres, without drawing:
 * where it stands, where it looks and how wide, for checking that it glides.
 */
async function sweep(ri: number, ji: number, from: number, to: number, step: number) {
  const sc = await sceneOf(ri, ji);
  panel.show(sc, SIGN_THEMES[guessTheme(sc.origin)], { night: false, lang: 'en', units: 'metric', total: 1000 });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const R = (panel as unknown as { renderer: R3 & { setDistance(d: number): void; updateCamera(): void } }).renderer;
  const out: { d: number; pos: number[]; dir: number[]; fov: number }[] = [];
  const dir = new THREE.Vector3();
  for (let d = from; d >= to; d -= step) {
    R.setDistance(d);
    R.updateCamera();
    R.camera.getWorldDirection(dir);
    out.push({ d, pos: R.camera.position.toArray().map((v) => +v.toFixed(2)), dir: dir.toArray().map((v) => +v.toFixed(4)), fov: +R.camera.fov.toFixed(2) });
  }
  return out;
}

/** Roads of the scene as plain data, for looking at the geometry. */
function strips(ri: number, ji: number) {
  const sc = scenes.get(`${ri}:${ji}`);
  return sc?.roads.map((r: RoadStrip) => ({ id: r.id, role: r.role, cls: r.cls, s0: r.s[0], s1: r.s[r.s.length - 1], n: r.pts.length }));
}

(window as unknown as { __audit: unknown }).__audit = { load, plan, show, sweep, size, strips, panel, routes, cands, scenes, occlude: (on: boolean) => (occlusion = on), tune: (t: Record<string, number>) => Object.assign((framing as unknown as { JV_CAMERA?: Record<string, number> }).JV_CAMERA ?? {}, t) };
