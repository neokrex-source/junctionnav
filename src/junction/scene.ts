/**
 * Builds a renderable junction scene (local metres around the decision point) from
 * the route plus OSM road data. Falls back to a schematic scene built from the router's
 * intersection bearings and lane data when OSM detail is not available.
 */
import {
  LocalFrame,
  angleDiff,
  clamp,
  hashString,
  lerp,
  resampleXY,
  rightNormals,
  smoothstep,
  xyAt,
  xyBearing,
  xyLength,
  type LngLat,
  type XY,
} from '../geo/geo';
import { parseDestinations, splitRefs, type Lane, type Route, type Step } from '../routing/types';
import type { JunctionCandidate, JunctionKind } from './detect';
import type { OsmData, OsmWay } from './osmdata';
import { surroundScene, type SurroundData, type SurroundScene } from './surroundings';
import type { GroundMap } from './groundMap';
import type { TerrainPatch } from './terrain';
import { snapAround, type LocalSnap } from './snap';
import { VerticalModel, wayLevel } from './vertical';

export type RoadClass = 'motorway' | 'trunk' | 'major' | 'minor' | 'link';
export type Role = 'approach' | 'taken' | 'branch' | 'incoming' | 'context';
export type Vertical = 'up' | 'down' | 'level' | null;
type Tags = Record<string, string>;

export interface RoadStrip {
  id: string;
  role: Role;
  cls: RoadClass;
  pts: XY[];
  h: number[];
  /** Carriageway width (lanes × lane width) per point. */
  width: number[];
  lanes: number[];
  laneWidth: number;
  shoulder: number;
  oneway: boolean;
  guardrail: boolean;
  tunnel: boolean[];
  s: number[];
  /** Road name and ref, for labels in the junction view. */
  name?: string;
  ref?: string;
  /**
   * The other carriageway of the road the route is on (traffic the other way, alongside), and its
   * ramps: left out of the junction view so it cannot be taken for one of the ways ahead.
   */
  opposite?: boolean;
}

/**
 * The painted gore at a split or merge (white stripes in the wedge where two roads part): its
 * edges along the main road and along the other, from the nose outwards, at one height per point.
 */
export interface SceneGore {
  main: XY[];
  other: XY[];
  h: number[];
}

export interface SignSpec {
  id: string;
  taken: boolean;
  refs: string[];
  places: string[];
  exitRef?: string;
  arrow: 'left' | 'slight-left' | 'straight' | 'slight-right' | 'right';
  expressway: boolean;
  order: number;
  vertical?: 'up' | 'down';
  /** Lateral offset (m, + = right) of the lane group at the junction, used to place gantry panels. */
  lateral: number;
  laneCount: number;
}

export interface ScenePath {
  pts: XY[];
  h: number[];
  /** Distance relative to the junction: negative before, positive after. */
  s: number[];
}

/** Ground around the junction, in metres relative to the approach road at the split. */
export interface SceneGround {
  /** Ground height where the grid does not reach (or everywhere, without terrain). */
  level: number;
  /** Heights on a square grid centred on the split, when terrain is known. */
  grid?: { half: number; cell: number; n: number; h: Float32Array };
}

/** Ground height at a scene point. */
export function groundAt(g: SceneGround | undefined, x: number, y: number): number {
  if (!g) return 0;
  const gr = g.grid;
  if (!gr) return g.level;
  const fx = (x + gr.half) / gr.cell;
  const fy = (y + gr.half) / gr.cell;
  if (fx < 0 || fy < 0 || fx > gr.n - 1 || fy > gr.n - 1) return g.level;
  const i = Math.min(gr.n - 2, Math.floor(fx));
  const j = Math.min(gr.n - 2, Math.floor(fy));
  const tx = fx - i;
  const ty = fy - j;
  const n = gr.n;
  const a = gr.h[j * n + i] * (1 - tx) + gr.h[j * n + i + 1] * tx;
  const b = gr.h[(j + 1) * n + i] * (1 - tx) + gr.h[(j + 1) * n + i + 1] * tx;
  return a * (1 - ty) + b * ty;
}

export type ProfileKind = 'flyover' | 'ascend' | 'underpass' | 'tunnel' | 'descend' | 'level' | 'uphill' | 'downhill' | 'flat';

/** Height profile of the route through the junction, for the junction view and its height strip. */
export interface VerticalProfile {
  /** Distance along the route in metres, 0 at the split. */
  s: number[];
  /** Road height relative to the approach at the split, ground included. */
  h: number[];
  /** Structure part only (decks and underpasses), relative to the split. */
  structure: number[];
  /** Ground under the route. */
  ground: number[];
  /** The road not taken (or the one we merge into), from where it separates. */
  other?: { s: number[]; h: number[] };
  /** Largest climb or drop of our road relative to the split, and where. */
  peak: { s: number; h: number };
  /** Steepest grade on our road near the split, percent. */
  grade: number;
  kind: ProfileKind;
}

export interface JunctionScene {
  id: string;
  kind: JunctionKind;
  source: 'osm' | 'schematic';
  origin: LngLat;
  drivingSide: 'left' | 'right';
  roads: RoadStrip[];
  /** The painted gores between the roads at the split (or merge). */
  gores?: SceneGore[];
  route: ScenePath;
  /**
   * Half the width of the lanes that lead the route's way at each point of `route` (metres, the
   * route line in their middle): the lanes to be in on the approach, all of the road after the split.
   */
  routeHalf: number[];
  /** The lane width at the split (for the lane arrows painted in the route's lanes). */
  laneWidth: number;
  camera: ScenePath;
  arrowWidth: number;
  approachLanes: number;
  lanes?: Lane[];
  signs: SignSpec[];
  junctionName?: string;
  exitRef?: string;
  vertical: Vertical;
  expressway: boolean;
  seed: number;
  /** Buildings, land use, water and labels around the junction, when fetched. */
  surround?: SurroundScene;
  ground: SceneGround;
  profile: VerticalProfile;
  /** The map around the junction, laid on the ground of the 3D view (see groundMap.ts). */
  groundMap?: GroundMap;
  /**
   * The other roads at the split, as on the map (OSM centre lines from the split outwards, or
   * into it for a merge), for drawing them in their own colours on the navigation map.
   */
  forks?: ForkLine[];
  /**
   * How far past the junction's position on the route the split is as OpenStreetMap has it
   * (metres, negative before): the view is centred on the split, so the app moves the junction
   * there (the router's maneuver point need not be at the split, notably TomTom's).
   */
  shift?: number;
  /**
   * Every split on the route in the view, in order along it: the junction's own and the other
   * roads that leave the route on the way to it and soon after (several forks close together).
   */
  splits?: SceneSplit[];
  /** Where the lanes to be in are worked out to (metres past the split): the last split they lead through. */
  laneHorizon?: number;
}

export interface ForkLine {
  role: 'branch' | 'incoming';
  pts: LngLat[];
}

/**
 * A split on the route in the view: the junction's own (at s = 0), or another road leaving the
 * route before or after it, where the lanes that go off there part from the route's.
 */
export interface SceneSplit {
  /** Distance along the route from the junction's split (metres, negative before it). */
  s: number;
  /** Where the roads part (scene metres) and the road's height there. */
  p: XY;
  h: number;
  /** The side the other road leaves on (both sides: a three-way split with the route in the middle). */
  side: 'left' | 'right' | 'both';
  /** The route turns off here (the junction's split, or the next maneuver), rather than passing a road that leaves. */
  route: boolean;
}

export interface SceneOptions {
  /** Preferred language for OSM name/destination tags ('en' picks destination:en etc.). */
  lang?: string;
  /** Raw surroundings for this junction (buildings, land use, places). */
  surround?: SurroundData | null;
  /** Ground elevation around the junction (hills and valleys), when known. */
  terrain?: TerrainPatch | null;
  /** Top-down map snapshot for the ground of the 3D view. */
  groundMap?: GroundMap | null;
}

/** Minor roads are drawn this far from the split; main roads, bridges and tunnels further. */
const CONTEXT_REACH = 620;
const STRUCTURE_REACH = 900;
const MAIN_ROAD = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;

function reachesFar(t: Tags | undefined): boolean {
  return MAIN_ROAD.test(t?.highway ?? '') || wayLevel(t) !== 0;
}
const BEFORE = 340;
const AFTER = 320;
const RESAMPLE = 4;
const PROFILE_FROM = -250;
const PROFILE_TO = 300;

/* ---------------------------------------------------------------- tag helpers */

export function classOf(t: Tags | undefined): RoadClass {
  const hw = t?.highway ?? '';
  if (hw === 'motorway') return 'motorway';
  if (hw === 'trunk') return t?.motorroad === 'yes' || t?.expressway === 'yes' ? 'motorway' : 'trunk';
  if (hw.endsWith('_link')) return 'link';
  if (hw === 'primary' || hw === 'secondary') return 'major';
  return 'minor';
}

export function onewayDir(t: Tags | undefined): 1 | -1 | 0 {
  const o = t?.oneway;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'no') return 0;
  if (t?.highway === 'motorway' || t?.highway === 'motorway_link') return 1;
  if (t?.junction === 'roundabout' || t?.junction === 'circular') return 1;
  return 0;
}

function int(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Lanes in the direction of travel. */
export function lanesForward(t: Tags | undefined): number {
  const cls = classOf(t);
  const oneway = onewayDir(t) !== 0;
  const total = int(t?.lanes);
  if (oneway) return clamp(total ?? (cls === 'motorway' || cls === 'trunk' ? 2 : cls === 'major' ? 2 : 1), 1, 8);
  const fwd = int(t?.['lanes:forward']);
  if (fwd) return clamp(fwd, 1, 6);
  return clamp(total ? Math.max(1, Math.round(total / 2)) : 1, 1, 6);
}

export function lanesTotal(t: Tags | undefined): number {
  if (onewayDir(t) !== 0) return lanesForward(t);
  return clamp(int(t?.lanes) ?? 2, 1, 10);
}

function laneWidthOf(cls: RoadClass): number {
  return cls === 'motorway' ? 3.6 : cls === 'trunk' || cls === 'link' ? 3.5 : cls === 'major' ? 3.3 : 3.0;
}
function shoulderOf(cls: RoadClass): number {
  return cls === 'motorway' ? 1.8 : cls === 'trunk' || cls === 'link' ? 1.0 : cls === 'major' ? 0.5 : 0.3;
}
function isTunnel(t: Tags | undefined): boolean {
  return (!!t?.tunnel && t.tunnel !== 'no') || t?.covered === 'yes';
}
function localized(t: Tags | undefined, key: string, lang?: string): string | undefined {
  if (!t) return undefined;
  return (lang && t[`${key}:${lang}`]) || t[key];
}
function splitList(v: string | undefined): string[] {
  return (v ?? '')
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean);
}

/* ---------------------------------------------------------------- road graph */

interface GNode {
  id: number;
  p: XY;
  tags?: Tags;
}
interface GEdge {
  a: number;
  b: number;
  way: OsmWay;
  len: number;
  brg: number;
}

class RoadGraph {
  nodes = new Map<number, GNode>();
  out = new Map<number, GEdge[]>();
  inn = new Map<number, GEdge[]>();
  /** Undirected unique segments for context rendering. */
  segs: { a: number; b: number; way: OsmWay; idx: number }[] = [];
  private grid = new Map<string, number[]>();
  private cell = 4;
  private segGrid = new Map<string, number[]>();
  private segCell = 20;

  constructor(osm: OsmData, frame: LocalFrame, radius: number) {
    const tagged = new Map(osm.nodes.map((n) => [n.id, n.tags]));
    const seen = new Set<string>();
    for (const way of osm.ways) {
      const dir = onewayDir(way.tags);
      const pts = way.geometry.map((g) => frame.toXY([g.lon, g.lat]));
      for (let i = 0; i < way.nodes.length; i++) {
        const id = way.nodes[i];
        if (!this.nodes.has(id)) {
          this.nodes.set(id, { id, p: pts[i], tags: tagged.get(id) });
          const k = this.key(pts[i]);
          const bucket = this.grid.get(k);
          if (bucket) bucket.push(id);
          else this.grid.set(k, [id]);
        }
      }
      for (let i = 0; i < way.nodes.length - 1; i++) {
        const a = way.nodes[i];
        const b = way.nodes[i + 1];
        const pa = pts[i];
        const pb = pts[i + 1];
        if (Math.min(Math.hypot(pa[0], pa[1]), Math.hypot(pb[0], pb[1])) > radius) continue;
        const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        if (len < 0.05) continue;
        const sk = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (!seen.has(sk)) {
          seen.add(sk);
          this.segs.push({ a, b, way, idx: i });
        }
        if (dir >= 0) this.addEdge({ a, b, way, len, brg: xyBearing(pb[0] - pa[0], pb[1] - pa[1]) });
        if (dir <= 0) this.addEdge({ a: b, b: a, way, len, brg: xyBearing(pa[0] - pb[0], pa[1] - pb[1]) });
      }
    }
    // Segment index, for matching sparse route lines (long straight stretches) onto roads.
    this.segs.forEach((sg, k) => {
      const pa = this.nodes.get(sg.a)!.p;
      const pb = this.nodes.get(sg.b)!.p;
      const c = this.segCell;
      for (let x = Math.floor(Math.min(pa[0], pb[0]) / c); x <= Math.floor(Math.max(pa[0], pb[0]) / c); x++)
        for (let y = Math.floor(Math.min(pa[1], pb[1]) / c); y <= Math.floor(Math.max(pa[1], pb[1]) / c); y++) {
          const key = `${x},${y}`;
          const list = this.segGrid.get(key);
          if (list) list.push(k);
          else this.segGrid.set(key, [k]);
        }
    });
  }

  /** Nearest road segment to p running along `brg` (either way), within maxD metres. */
  nearestSeg(p: XY, maxD: number, brg: number): { a: number; b: number; way: OsmWay } | null {
    const c = this.segCell;
    const r = Math.ceil(maxD / c);
    const cx = Math.floor(p[0] / c);
    const cy = Math.floor(p[1] / c);
    let best: (typeof this.segs)[number] | null = null;
    let bestD = maxD;
    const seen = new Set<number>();
    for (let x = cx - r; x <= cx + r; x++)
      for (let y = cy - r; y <= cy + r; y++)
        for (const k of this.segGrid.get(`${x},${y}`) ?? []) {
          if (seen.has(k)) continue;
          seen.add(k);
          const sg = this.segs[k];
          const pa = this.nodes.get(sg.a)!.p;
          const pb = this.nodes.get(sg.b)!.p;
          const dx = pb[0] - pa[0];
          const dy = pb[1] - pa[1];
          const l2 = dx * dx + dy * dy;
          if (l2 < 1e-6) continue;
          const turn = Math.abs(angleDiff(xyBearing(dx, dy), brg));
          if (turn > 35 && turn < 145) continue;
          const t = clamp(((p[0] - pa[0]) * dx + (p[1] - pa[1]) * dy) / l2, 0, 1);
          const d = Math.hypot(pa[0] + dx * t - p[0], pa[1] + dy * t - p[1]);
          if (d <= bestD) {
            bestD = d;
            best = sg;
          }
        }
    return best;
  }

  private key(p: XY): string {
    return `${Math.floor(p[0] / this.cell)},${Math.floor(p[1] / this.cell)}`;
  }

  private addEdge(e: GEdge) {
    (this.out.get(e.a) ?? this.out.set(e.a, []).get(e.a)!).push(e);
    (this.inn.get(e.b) ?? this.inn.set(e.b, []).get(e.b)!).push(e);
  }

  nearest(p: XY, maxD: number): GNode | null {
    const r = Math.ceil(maxD / this.cell);
    const cx = Math.floor(p[0] / this.cell);
    const cy = Math.floor(p[1] / this.cell);
    let best: GNode | null = null;
    let bestD = maxD;
    for (let x = cx - r; x <= cx + r; x++) {
      for (let y = cy - r; y <= cy + r; y++) {
        for (const id of this.grid.get(`${x},${y}`) ?? []) {
          const n = this.nodes.get(id)!;
          const d = Math.hypot(n.p[0] - p[0], n.p[1] - p[1]);
          if (d <= bestD) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    return best;
  }

  degree(id: number): number {
    const nb = new Set<number>();
    for (const e of this.out.get(id) ?? []) nb.add(e.b);
    for (const e of this.inn.get(id) ?? []) nb.add(e.a);
    return nb.size;
  }

  edge(a: number, b: number): GEdge | undefined {
    return this.out.get(a)?.find((e) => e.b === b) ?? this.out.get(b)?.find((e) => e.b === a);
  }

  walk(e0: GEdge, maxLen: number, forward: boolean): GEdge[] {
    const edges = [e0];
    let len = e0.len;
    const seen = new Set([e0.a, e0.b]);
    let cur = e0;
    while (len < maxLen) {
      const cands = forward
        ? (this.out.get(cur.b) ?? []).filter((e) => !seen.has(e.b))
        : (this.inn.get(cur.a) ?? []).filter((e) => !seen.has(e.a));
      let best: GEdge | null = null;
      let bestScore = Infinity;
      for (const e of cands) {
        const turn = Math.abs(angleDiff(cur.brg, e.brg));
        if (turn > 70) continue;
        const score =
          turn + (e.way.id === cur.way.id ? 0 : 12) + (classOf(e.way.tags) === classOf(cur.way.tags) ? 0 : 25);
        if (score < bestScore) {
          best = e;
          bestScore = score;
        }
      }
      if (!best) break;
      edges.push(best);
      seen.add(forward ? best.b : best.a);
      len += best.len;
      cur = best;
    }
    return forward ? edges : edges.reverse();
  }
}

/* ---------------------------------------------------------------- strip building */

interface RawStrip {
  id: string;
  role: Role;
  pts: XY[];
  /** Tags of each segment (pts.length - 1 entries). */
  segTags: (Tags | undefined)[];
  /** s of the first point relative to the junction. */
  s0: number;
  /** Treat as a two-way road even if tags say oneway (context only). */
  forceTwoWay?: boolean;
  defaultTags?: Tags;
}

interface Strip extends RoadStrip {
  segTags: (Tags | undefined)[];
  /** Structure part of the height (decks, underpasses), relative to the split. */
  struct: number[];
}

function toStrip(raw: RawStrip): Strip {
  const r = resampleXY(raw.pts, RESAMPLE);
  // A point twice in a row (where two ways meet) would get two different normals at a corner,
  // and the lane offsets would pull the pair apart: keep one.
  const keep = r.pts.map((p, i) => i === 0 || Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) > 0.05);
  const pts = r.pts.filter((_, i) => keep[i]);
  const src = r.src.filter((_, i) => keep[i]);
  const cum = xyLength(pts);
  const s = cum.map((c) => c + raw.s0);
  const tags = src.map((i) => raw.segTags[i] ?? raw.defaultTags);
  const repr = tags.find(Boolean) ?? raw.defaultTags;
  const cls = classOf(repr);
  const oneway = !raw.forceTwoWay && onewayDir(repr) !== 0;
  const lanesRaw = tags.map((t) => (oneway ? lanesForward(t ?? repr) : lanesTotal(t ?? repr)));
  const lanes = smoothByDistance(lanesRaw, cum, 30);
  const lw = laneWidthOf(cls);
  return {
    id: raw.id,
    role: raw.role,
    cls,
    pts,
    h: pts.map(() => 0),
    width: lanes.map((l) => l * lw),
    lanes,
    laneWidth: lw,
    shoulder: shoulderOf(cls),
    oneway,
    guardrail: oneway && (cls === 'motorway' || cls === 'trunk' || cls === 'link'),
    tunnel: tags.map((t) => isTunnel(t)),
    s,
    name: repr?.name,
    ref: repr?.ref,
    segTags: tags,
    struct: pts.map(() => 0),
  };
}

function smoothByDistance(v: number[], cum: number[], half: number): number[] {
  const out = new Array<number>(v.length);
  for (let i = 0; i < v.length; i++) {
    let acc = 0;
    let wsum = 0;
    for (let j = i; j >= 0 && cum[i] - cum[j] <= half; j--) {
      const w = 1 - (cum[i] - cum[j]) / (half + 1);
      acc += v[j] * w;
      wsum += w;
    }
    for (let j = i + 1; j < v.length && cum[j] - cum[i] <= half; j++) {
      const w = 1 - (cum[j] - cum[i]) / (half + 1);
      acc += v[j] * w;
      wsum += w;
    }
    out[i] = acc / wsum;
  }
  return out;
}

function applyOffset(strip: Strip, off: (i: number) => number) {
  const pts = strip.pts;
  const n = rightNormals(pts);
  const last = pts.length - 1;
  strip.pts = pts.map((p, i) => {
    let o = off(i);
    // How sharply the road bends here: moved towards the inside of a bend further than its
    // radius, the road would fold back on itself.
    const a = pts[Math.max(0, i - 2)];
    const c = pts[Math.min(last, i + 2)];
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]);
    const lc = Math.hypot(c[0] - p[0], c[1] - p[1]);
    if (o !== 0 && la > 0.01 && lc > 0.01) {
      let d = Math.atan2(c[0] - p[0], c[1] - p[1]) - Math.atan2(p[0] - a[0], p[1] - a[1]);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      const k = d / ((la + lc) / 2);
      // Turning right, the inside is on the right (+), and the other way round.
      if (Math.abs(k) > 1e-4 && Math.sign(o) === Math.sign(k)) o = Math.sign(o) * Math.min(Math.abs(o), 0.8 / Math.abs(k));
    }
    return [p[0] + n[i][0] * o, p[1] + n[i][1] * o] as XY;
  });
}

function lateralOf(p: XY, headingDeg: number): number {
  const t = (headingDeg * Math.PI) / 180;
  return p[0] * Math.cos(t) - p[1] * Math.sin(t);
}

function pointAtS(strip: { pts: XY[]; s: number[] }, s: number): XY {
  const cum = strip.s.map((v) => v - strip.s[0]);
  return xyAt(strip.pts, cum, s - strip.s[0]).p;
}

function headingAt(pts: XY[], cum: number[], s: number, span = 25): number {
  const a = xyAt(pts, cum, s).p;
  const b = xyAt(pts, cum, s + span).p;
  return xyBearing(b[0] - a[0], b[1] - a[1]);
}

function arrowFor(delta: number): SignSpec['arrow'] {
  const a = Math.abs(delta);
  if (a < 7) return 'straight';
  if (a < 45) return delta < 0 ? 'slight-left' : 'slight-right';
  return delta < 0 ? 'left' : 'right';
}

/**
 * Branches of a split often leave almost parallel, which would give every sign a
 * straight arrow. Keep the straightest branch's arrow and slant the others toward
 * their side, as real signs at splits do.
 */
function slantArrows(signs: SignSpec[], kind: JunctionKind) {
  if (signs.length < 2) return;
  const sorted = [...signs].sort((a, b) => a.order - b.order);
  const straight = sorted.filter((s) => s.arrow === 'straight');
  if (straight.length === 0) return;
  if (straight.length === sorted.length || kind === 'fork') {
    if (sorted[0].arrow === 'straight') sorted[0].arrow = 'slight-left';
    const last = sorted[sorted.length - 1];
    if (last.arrow === 'straight') last.arrow = 'slight-right';
    return;
  }
  const mainIdx = sorted.findIndex((s) => s.arrow === 'straight');
  sorted.forEach((s, i) => {
    if (i !== mainIdx && s.arrow === 'straight') s.arrow = i < mainIdx ? 'slight-left' : 'slight-right';
  });
}

/* ---------------------------------------------------------------- lane group alignment */

interface Group {
  strip: Strip;
  lanes: number;
  lateral: number;
  span: [number, number];
  offset: number;
  taken: boolean;
}

/**
 * Line up lane groups of the branches that split from (or merge into) a single carriageway.
 * Returns width (in lanes) of the shared carriageway at the junction.
 */
function alignGroups(groups: Group[], sharedLanes: number, osrmLanes: Lane[] | undefined, lw: number): number {
  groups.sort((a, b) => a.lateral - b.lateral);
  const taken = groups.find((g) => g.taken);
  if (osrmLanes && osrmLanes.length >= 2 && groups.length === 2 && taken) {
    const N = osrmLanes.length;
    const valid = osrmLanes.map((l, i) => (l.valid ? i : -1)).filter((i) => i >= 0);
    const other = groups.find((g) => !g.taken)!;
    if (valid.length && valid.length < N) {
      taken.span = [Math.min(...valid), Math.max(...valid)];
      const rest = osrmLanes.map((l, i) => (!l.valid || l.indications.length > 1 ? i : -1)).filter((i) => i >= 0);
      const otherIdx = rest.filter((i) => !osrmLanes[i].valid || i < taken.span[0] || i > taken.span[1]);
      const shared = osrmLanes.map((l, i) => (l.valid && l.indications.length > 1 ? i : -1)).filter((i) => i >= 0);
      const idx = [...new Set([...otherIdx, ...shared])];
      other.span = idx.length ? [Math.min(...idx), Math.max(...idx)] : taken.span[0] > 0 ? [0, taken.span[0] - 1] : [taken.span[1] + 1, N - 1];
      for (const g of groups) g.offset = ((g.span[0] + g.span[1] + 1) / 2 - N / 2) * lw;
      for (const g of groups) g.lanes = g.span[1] - g.span[0] + 1;
      return N;
    }
  }
  let cum = 0;
  for (const g of groups) {
    g.span = [cum, cum + g.lanes - 1];
    cum += g.lanes;
  }
  const W = Math.max(sharedLanes, cum);
  const pad = (W - cum) / 2;
  for (const g of groups) g.offset = (pad + (g.span[0] + g.span[1] + 1) / 2 - W / 2) * lw;
  return W;
}

/* ---------------------------------------------------------------- the split */

/** The side a maneuver takes ('left', 'right'), or null (straight on, or no side). */
function wantSide(step: Step): 'left' | 'right' | null {
  const m = step.modifier ?? '';
  return m.includes('left') ? 'left' : m.includes('right') ? 'right' : null;
}

/**
 * The split on the route laid on the roads (position on `snap.line`), near the router's
 * maneuver at sM: a node of three or more roads on the line where the route goes on one road and
 * another road goes off forward (comes in, for a merge). The nearest such node wins; one where
 * the other road lies on the side the route takes (a keep left with the other road on the left)
 * is passed over, and service roads beside a main road count for less.
 */
function findSplit(snap: LocalSnap, sM: number, cand: JunctionCandidate, step: Step, osm: OsmData): number | null {
  const line = snap.line;
  const frame = new LocalFrame(line.pointAt(sM));
  const reach = cand.highway ? 110 : 70;
  const g = new RoadGraph(osm, frame, reach + 160);
  const isMerge = cand.kind === 'merge';
  const want = isMerge ? null : wantSide(step);
  const from = Math.max(0, sM - reach);
  const to = Math.min(line.length, sM + reach);
  const ptsXY = line.slice(from, to).map((p) => frame.toXY(p));
  let best: { s: number; score: number } | null = null;
  for (const n of g.nodes.values()) {
    if (Math.hypot(n.p[0], n.p[1]) > reach + 20 || g.degree(n.id) < 3) continue;
    // On the line?
    let near = Infinity;
    for (let i = 0; i + 1 < ptsXY.length; i++) {
      const [ax, ay] = ptsXY[i];
      const [bx, by] = ptsXY[i + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? clamp(((n.p[0] - ax) * dx + (n.p[1] - ay) * dy) / l2, 0, 1) : 0;
      near = Math.min(near, Math.hypot(ax + dx * t - n.p[0], ay + dy * t - n.p[1]));
    }
    if (near > 2) continue;
    const sN = line.project(frame.toLngLat(n.p[0], n.p[1]), from, to).s;
    const approachBrg = line.bearingAt(Math.max(0, sN - 25), 25);
    const takenBrg = line.bearingAt(Math.min(line.length - 1, sN + 1), 25);
    const pick = (edges: GEdge[], brg: number) => edges.reduce<GEdge | null>((b, e) => (Math.abs(angleDiff(e.brg, brg)) < 40 && (!b || Math.abs(angleDiff(e.brg, brg)) < Math.abs(angleDiff(b.brg, brg))) ? e : b), null);
    const eIn = pick(g.inn.get(n.id) ?? [], approachBrg);
    const eOut = pick(g.out.get(n.id) ?? [], takenBrg);
    if (!eIn || !eOut) continue;
    const others = isMerge
      ? (g.inn.get(n.id) ?? []).filter((e) => e !== eIn && e.a !== eOut.b && Math.abs(angleDiff(takenBrg, e.brg)) <= 80)
      : (g.out.get(n.id) ?? []).filter((e) => e !== eOut && e.b !== eIn.a && Math.abs(angleDiff(approachBrg, e.brg)) <= 80);
    if (!others.length) continue;
    let score = Math.abs(sN - sM);
    // Only service roads (car parks, petrol stations) going off a main road: probably not the split.
    const mainRoad = MAIN_ROAD.test(eIn.way.tags.highway ?? '');
    if (mainRoad && others.every((e) => !MAIN_ROAD.test(e.way.tags.highway ?? ''))) score += 45;
    // An exit leaves a main road onto a ramp (and an entry ramp leaves the street): a node where
    // the route comes in on a ramp, or goes on along the main road, is another split.
    const link = (e: GEdge) => /_link$/.test(e.way.tags.highway ?? '');
    if (cand.kind === 'exit' || cand.kind === 'entry') score += (link(eOut) ? 0 : 25) + (link(eIn) ? 25 : 0);
    if (want) {
      // The route and the other road, each 30 m on from the node: on the side the maneuver says?
      const routeAt = frame.toXY(line.pointAt(Math.min(line.length, sN + 30)));
      const routeLat = lateralOf([routeAt[0] - n.p[0], routeAt[1] - n.p[1]], approachBrg);
      const sideOk = others.some((e) => {
        const at = alongChain(g, g.walk(e, 30, true), 30);
        const lat = lateralOf([at[0] - n.p[0], at[1] - n.p[1]], approachBrg);
        return want === 'left' ? routeLat < lat : routeLat > lat;
      });
      // The roads say the route goes the other way: not this node (the line found the wrong road).
      if (!sideOk) continue;
    }
    if (!best || score < best.score) best = { s: sN, score };
  }
  return best && best.score < reach + 60 ? best.s : null;
}

/** The point `d` metres along a chain of edges from its start (its end if shorter). */
function alongChain(g: RoadGraph, edges: GEdge[], d: number): XY {
  let left = d;
  for (const e of edges) {
    const a = g.nodes.get(e.a)!.p;
    const b = g.nodes.get(e.b)!.p;
    if (left <= e.len) return [a[0] + ((b[0] - a[0]) * left) / e.len, a[1] + ((b[1] - a[1]) * left) / e.len];
    left -= e.len;
  }
  return g.nodes.get(edges[edges.length - 1].b)!.p;
}

/** The side the taken lanes are drawn on against the others (null: no others, or between them). */
function drawnSide(groups: Group[], by: 'offset' | 'lateral'): 'left' | 'right' | null {
  const t = groups.find((g) => g.taken);
  const others = groups.filter((g) => !g.taken);
  if (!t || !others.length) return null;
  const v = (g: Group) => (by === 'offset' ? g.offset : g.lateral);
  if (others.every((o) => v(t) < v(o))) return 'left';
  if (others.every((o) => v(t) > v(o))) return 'right';
  return null;
}

/* ---------------------------------------------------------------- main builders */

export function buildScene(
  route: Route,
  cand: JunctionCandidate,
  osm: OsmData | null,
  opts: SceneOptions = {},
): JunctionScene {
  const step = route.steps[cand.stepIndex];
  // With road data: the route through the junction on its roads, centred on the split there.
  let line = route.line;
  let at = cand.s;
  let shift = 0;
  let snapped: LocalSnap | null = null;
  if (osm && osm.ways.length) {
    try {
      snapped = snapAround(route, cand.s, osm);
    } catch (err) {
      console.warn('[junction] could not lay the route on the roads', err);
    }
    if (snapped) {
      const sM = snapped.toLocal(cand.s);
      const sN = findSplit(snapped, sM, cand, step, osm);
      line = snapped.line;
      at = sN ?? sM;
      if (sN != null) shift = snapped.toRoute(sN) - cand.s;
    }
  }
  const origin = line.pointAt(at);
  const frame = new LocalFrame(origin);
  const before = line.slice(at - BEFORE, at).map((p) => frame.toXY(p));
  const after = line.slice(at, at + AFTER).map((p) => frame.toXY(p));
  if (before.length < 2) before.unshift([before[0][0], before[0][1] - 50]);
  if (after.length < 2) after.push([after[0][0], after[0][1] + 50]);
  const seed = hashString(`${origin[0].toFixed(5)},${origin[1].toFixed(5)}`);
  const base = { id: cand.id, kind: cand.kind, origin, drivingSide: step.drivingSide, seed };
  let scene: JunctionScene | null = null;
  if (osm && osm.ways.length) {
    // The route's next maneuvers soon after the split (with their lane data), in scene metres.
    const zero = cand.s + shift;
    const later: LaterStep[] = route.steps
      .slice(cand.stepIndex + 1)
      .filter((st) => st.s - zero > 5 && st.s - zero < LANE_REACH + 40)
      .map((st) => ({ s: st.s - zero, lanes: st.intersections[0]?.lanes }));
    const s = fromOsm(cand, step, frame, before, after, osm, opts, later);
    if (s) scene = { ...base, ...s, source: 'osm', ...(Math.abs(shift) > 0.5 ? { shift } : {}) };
  }
  if (!scene) {
    // No split found in the road data: the sketch, at the router's own point on its own line.
    const o = route.line.pointAt(cand.s);
    const f = new LocalFrame(o);
    const b = route.line.slice(cand.s - BEFORE, cand.s).map((p) => f.toXY(p));
    const a = route.line.slice(cand.s, cand.s + AFTER).map((p) => f.toXY(p));
    if (b.length < 2) b.unshift([b[0][0], b[0][1] - 50]);
    if (a.length < 2) a.push([a[0][0], a[0][1] + 50]);
    scene = { ...base, origin: o, seed: hashString(`${o[0].toFixed(5)},${o[1].toFixed(5)}`), ...schematic(route, cand, step, b, a, f, opts), source: 'schematic' };
  }
  if (opts.groundMap) scene.groundMap = opts.groundMap;
  if (opts.surround) {
    try {
      scene.surround = surroundScene(opts.surround, frame, scene.roads, opts.lang);
      // Place and shop labels float above the ground, wherever the ground is.
      for (const lab of scene.surround.labels)
        if (lab.kind !== 'road') for (const a of lab.anchors) a.h += groundAt(scene.ground, a.p[0], a.p[1]);
    } catch (err) {
      console.warn('[junction] surroundings skipped', err);
    }
  }
  return scene;
}

type Built = Omit<JunctionScene, 'id' | 'kind' | 'origin' | 'drivingSide' | 'seed' | 'source'>;

function matchTags(g: RoadGraph, pts: XY[]): (Tags | undefined)[] {
  const ids = pts.map((p) => g.nearest(p, 2.5)?.id);
  const tags: (Tags | undefined)[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = ids[i];
    const b = ids[i + 1];
    let t = a != null && b != null ? g.edge(a, b)?.way.tags : undefined;
    if (!t) {
      // Route points need not sit on road nodes (simplified or sparse lines): match the segment instead.
      const p = pts[i];
      const q = pts[i + 1];
      const brg = xyBearing(q[0] - p[0], q[1] - p[1]);
      t = g.nearestSeg([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 4, brg)?.way.tags;
    }
    tags.push(t);
  }
  // Fill gaps from neighbours.
  for (let i = 1; i < tags.length; i++) if (!tags[i]) tags[i] = tags[i - 1];
  for (let i = tags.length - 2; i >= 0; i--) if (!tags[i]) tags[i] = tags[i + 1];
  return tags;
}

function chainRaw(g: RoadGraph, edges: GEdge[], id: string, role: Role, s0: number): RawStrip {
  const pts: XY[] = [g.nodes.get(edges[0].a)!.p, ...edges.map((e) => g.nodes.get(e.b)!.p)];
  return { id, role, pts, segTags: edges.map((e) => e.way.tags), s0 };
}


/* ---------------------------------------------------------------- other splits on the route */

/** A road leaving the route at another split than the junction's own (before or after it). */
interface SideFork {
  node: number;
  /** Position along the route (metres from the junction's split). */
  s: number;
  side: -1 | 1;
  edges: GEdge[];
  /** Lanes of the road that leaves, and of the route's road just before and just after the split. */
  out: number;
  before: number;
  after: number;
}

/** A maneuver of the route soon after the junction (scene metres), with its lane data. */
export interface LaterStep {
  s: number;
  lanes?: Lane[];
}

const NOT_A_FORK = /^(service|footway|path|track|cycleway|pedestrian|steps|bridleway|corridor|construction|proposed|platform|busway|raceway)$/;
/** How far ahead of the junction's split other splits count for the lanes to be in. */
const LANE_REACH = 220;
/** How far back before the split other splits are looked for (the approach drawn is a little longer). */
const SPLIT_REACH_BACK = 330;

/** Position and heading on a polyline whose first point is at s0. */
function onLine(pts: XY[], cum: number[], s0: number, p: XY) {
  let best = { d: Infinity, s: 0, brg: 0 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-6) continue;
    const t = clamp(((p[0] - ax) * dx + (p[1] - ay) * dy) / l2, 0, 1);
    const d = Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]);
    if (d < best.d) best = { d, s: s0 + cum[i] + t * Math.sqrt(l2), brg: xyBearing(dx, dy) };
  }
  return best;
}

/**
 * The other splits on the route laid on the roads: nodes on the line before the junction's split
 * (within SPLIT_REACH_BACK) and after it (within LANE_REACH) where a road leaves forward that is
 * not the route's own: a ramp or a one-way road, or a main road at a shallow angle (not side
 * streets, service roads or paths).
 */
function findSideForks(g: RoadGraph, jId: number, before: XY[], after: XY[], taken: Set<string>): SideFork[] {
  const lenB = xyLength(before);
  const line = [...before, ...after.slice(1)];
  const cum = xyLength(line);
  const s0 = -lenB[lenB.length - 1];
  const end = s0 + cum[cum.length - 1];
  const key = (e: GEdge) => (e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`);
  // Nodes on the line.
  const cands = new Set<number>();
  for (let s = Math.max(s0, -SPLIT_REACH_BACK); s <= Math.min(end - 30, LANE_REACH); s += 3) {
    const n = g.nearest(xyAt(line, cum, s - s0).p, 2.5);
    if (n && n.id !== jId) cands.add(n.id);
  }
  const offLine = (p: XY) => onLine(line, cum, s0, p).d;
  const out: SideFork[] = [];
  for (const id of cands) {
    const node = g.nodes.get(id)!;
    const at = onLine(line, cum, s0, node.p);
    if (at.d > 2.5 || Math.abs(at.s) < 6) continue;
    const hdg = xyBearing(...(((): [number, number] => {
      const a = xyAt(line, cum, clamp(at.s - 12 - s0, 0, cum[cum.length - 1])).p;
      const b = xyAt(line, cum, clamp(at.s + 12 - s0, 0, cum[cum.length - 1])).p;
      return [b[0] - a[0], b[1] - a[1]];
    })()));
    const outs = g.out.get(id) ?? [];
    // The route's own way on, and the way in.
    const cont = outs
      .filter((e) => Math.abs(angleDiff(hdg, e.brg)) < 60 && offLine(alongChain(g, g.walk(e, 20, true), 20)) < 3)
      .sort((x, y) => Math.abs(angleDiff(hdg, x.brg)) - Math.abs(angleDiff(hdg, y.brg)))[0];
    if (!cont) continue;
    const inn = (g.inn.get(id) ?? []).filter((e) => Math.abs(angleDiff(hdg, e.brg)) < 60).sort((x, y) => Math.abs(angleDiff(hdg, x.brg)) - Math.abs(angleDiff(hdg, y.brg)))[0];
    const mainRoad = MAIN_ROAD.test(cont.way.tags.highway ?? '') && !/_link$/.test(cont.way.tags.highway ?? '');
    for (const e of outs) {
      if (e === cont || taken.has(key(e))) continue;
      const turn = Math.abs(angleDiff(hdg, e.brg));
      if (turn > 70) continue;
      const hw = e.way.tags.highway ?? '';
      if (NOT_A_FORK.test(hw)) continue;
      const oneway = onewayDir(e.way.tags) !== 0;
      const isLink = /_link$/.test(hw);
      // Side streets leave a main road at a corner, not as a fork.
      if (!oneway && !isLink && (turn > 45 || !MAIN_ROAD.test(hw))) continue;
      if (mainRoad && !oneway && !isLink && classOf(e.way.tags) === 'minor') continue;
      const edges = g.walk(e, 260, true);
      const len = edges.reduce((a, x) => a + x.len, 0);
      if (len < 40) continue;
      const p30 = alongChain(g, edges, 30);
      // Still beside the route 90 m on: the same road drawn twice, not a fork (a slip road
      // parts by a few degrees, so it is a few metres off only by then).
      if (offLine(alongChain(g, edges, Math.min(90, len))) < 3.5) continue;
      const lat = lateralOf([p30[0] - node.p[0], p30[1] - node.p[1]], hdg);
      const side: -1 | 1 = lat < 0 ? -1 : 1;
      if (out.some((f) => f.side === side && Math.abs(f.s - at.s) < 6)) continue;
      out.push({
        node: id,
        s: at.s,
        side,
        edges,
        out: lanesForward(e.way.tags),
        before: inn ? lanesForward(inn.way.tags) : lanesForward(cont.way.tags),
        after: lanesForward(cont.way.tags),
      });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/**
 * Lines a road that leaves the route at another split up with the lanes it takes: it starts on
 * that side of the route's road, as wide as its lanes, and the route's road narrows from that side
 * only (its far edge goes straight on), easing back onto its own line further on.
 */
function alignSideFork(f: SideFork, road: Strip, branch: Strip, lw: number, nodeP: XY) {
  const wb = f.before * lw;
  const wa = f.after * lw;
  const wo = f.out * branch.laneWidth;
  const lost = wb - wa;
  if (lost > 0.5) {
    // Before the junction's split the road is back on its line by the split, where the lane
    // groups there take over.
    const end = f.s < 0 ? Math.min(f.s + 190, -10) : f.s + 190;
    const start = Math.max(f.s + 5, Math.min(f.s + 40, end - 25));
    const k = (s: number) => smoothstep(f.s - 30, f.s + 30, s) * (1 - smoothstep(start, end, s));
    applyOffset(road, (i) => (f.side * -lost * k(road.s[i])) / 2);
  }
  // Where the route's road lies at the split now, against the node it leaves from.
  const roadAt = pointAtS(road, f.s);
  const hdg = headingAt(road.pts, road.s.map((v) => v - road.s[0]), f.s - road.s[0], 20);
  const base = lateralOf([roadAt[0] - nodeP[0], roadAt[1] - nodeP[1]], hdg);
  // Its lanes are the outer ones of the road before the split (or beside the road, when the
  // road does not lose any).
  const lat0 = lost > 0.5 ? (f.side * (wb - wo)) / 2 : (f.side * (wa + wo)) / 2 - f.side * 0.2;
  const cum = branch.s.map((v) => v - branch.s[0]);
  // Across the route's road there, whichever way the branch turns off.
  const t = (hdg * Math.PI) / 180;
  displace(branch, [Math.cos(t), -Math.sin(t)], (i) => (base + lat0) * (1 - smoothstep(0, 75, cum[i])));
}

/** How far apart (m, edge to edge) two roads that part are, d metres from the split. */
export function partingGap(d: number, lw: number): number {
  return lw * 1.1 * smoothstep(0, 70, d);
}

/**
 * Moves a road off the main road it parts from (or joins): where it runs within `partingGap` of
 * it, edge to edge, in the first 320 m from the split (at s0 along the scene), it is pushed out on
 * its side (`side`, + = right of the main road), smoothly. A road that crosses the main road (over
 * or under it) is left where it is.
 */
function separate(b: Strip, m: Strip, side: number, lw: number, s0 = 0) {
  const n = b.pts.length;
  if (n < 2 || m.pts.length < 2) return;
  // From the split outwards (an incoming road ends at it).
  const order = b.pts.map((_, i) => i).sort((x, y) => Math.abs(b.s[x] - s0) - Math.abs(b.s[y] - s0));
  const need = new Array<number>(n).fill(0);
  for (const i of order) {
    const d = Math.abs(b.s[i] - s0);
    if (d > 320) break;
    if (d < 1) continue;
    const p = b.pts[i];
    let best = Infinity;
    let lat = 0;
    let k0 = 0;
    for (let k = 0; k + 1 < m.pts.length; k++) {
      const a = m.pts[k];
      const c = m.pts[k + 1];
      const dx = c[0] - a[0];
      const dy = c[1] - a[1];
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-6) continue;
      const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1);
      const x = a[0] + dx * t;
      const y = a[1] + dy * t;
      const dist = Math.hypot(p[0] - x, p[1] - y);
      if (dist < best) {
        best = dist;
        const l = Math.sqrt(l2);
        lat = (p[0] - x) * (dy / l) + (p[1] - y) * (-dx / l);
        k0 = k;
      }
    }
    if (best > 45) break;
    const cur = lat * side;
    // Well over on the other side: it crosses the main road (over or under it) from here on.
    if (cur < -2) break;
    const want = b.width[i] / 2 + m.width[k0] / 2 + (b.shoulder + m.shoulder) * smoothstep(0, 70, d) + partingGap(d, lw);
    need[i] = clamp(want - cur, 0, 10);
  }
  if (need.every((v) => v === 0)) return;
  // Smoothly along the road (a bell over about 25 m each way), across the road's own direction.
  const sm = need.map((_, i) => {
    let sum = 0;
    let wsum = 0;
    for (let j = Math.max(0, i - 7); j <= Math.min(n - 1, i + 7); j++) {
      const w = Math.exp(-((j - i) ** 2) / 18);
      sum += need[j] * w;
      wsum += w;
    }
    return Math.abs(b.s[i] - s0) < 1 ? 0 : sum / wsum;
  });
  b.pts = offsetLine(b.pts, sm, side);
}

/**
 * A line moved sideways, each point by its own amount (`side`: + = to its right). It is moved
 * across its direction over about 10 m each way rather than at each point, so a sharp corner in
 * the map's line does not swing the move round all at once. Where a bend toward the side it moves
 * to is still tighter than the move (the moved line would turn back on itself), the move is eased
 * there: a road pushed 10 m to the inside of a tight bend would otherwise fold back.
 */
export function offsetLine(pts: XY[], by: number[], side: number): XY[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => [p[0], p[1]] as XY);
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const nb = pts.map((_, i) => {
    let a = i;
    while (a > 0 && cum[i] - cum[a] < 10) a--;
    let b = i;
    while (b < n - 1 && cum[b] - cum[i] < 10) b++;
    const dx = pts[b][0] - pts[a][0];
    const dy = pts[b][1] - pts[a][1];
    const l = Math.hypot(dx, dy) || 1;
    return [dy / l, -dx / l] as XY;
  });
  const k = by.slice();
  const move = () => pts.map((p, i) => [p[0] + nb[i][0] * side * k[i], p[1] + nb[i][1] * side * k[i]] as XY);
  let out = move();
  for (let pass = 0; pass < 40; pass++) {
    let eased = false;
    for (let i = 1; i < n; i++) {
      const ox = pts[i][0] - pts[i - 1][0];
      const oy = pts[i][1] - pts[i - 1][1];
      const mx = out[i][0] - out[i - 1][0];
      const my = out[i][1] - out[i - 1][1];
      // Turned more than 60° away from the line's own way here.
      if (ox * mx + oy * my >= 0.5 * Math.hypot(ox, oy) * Math.hypot(mx, my)) continue;
      eased = true;
      for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 3); j++) k[j] *= 0.85;
    }
    if (!eased) break;
    out = move();
  }
  return out;
}

/** A point of a strip `d` metres from the split along it (sgn: -1 before it, +1 after), with its width, height and right normal. */
function stripPointAt(st: Strip, d: number, sgn: number, base = 0): { p: XY; n: XY; w: number; h: number } | null {
  const target = base + sgn * d;
  const s = st.s;
  for (let i = 0; i + 1 < s.length; i++) {
    const lo = Math.min(s[i], s[i + 1]);
    const hi = Math.max(s[i], s[i + 1]);
    if (target < lo - 1e-6 || target > hi + 1e-6) continue;
    const t = hi - lo > 1e-6 ? (target - s[i]) / (s[i + 1] - s[i]) : 0;
    const a = st.pts[i];
    const b = st.pts[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return { p: [lerp(a[0], b[0], t), lerp(a[1], b[1], t)], n: [dy / l, -dx / l], w: lerp(st.width[i], st.width[i + 1], t), h: lerp(st.h[i], st.h[i + 1], t) };
  }
  return null;
}

/**
 * The gore between a road and the main road it parts from (sgn +1) or joins (sgn -1) at `base`
 * along the scene: from the nose, where their edges meet, out to where they lie apart, while the
 * two are level (a ramp already up on its own deck has none).
 */
function goreOf(b: Strip, m: Strip, side: number, sgn: number, lw: number, base = 0): SceneGore | null {
  const main: XY[] = [];
  const other: XY[] = [];
  const h: number[] = [];
  const far = partingGap(70, lw) + 1.5;
  for (let d = 0; d <= 90; d += 2) {
    const pb = stripPointAt(b, d, sgn, base);
    const pm = stripPointAt(m, d, sgn, base);
    if (!pb || !pm) break;
    if (Math.abs(pb.h - pm.h) > 0.8) break;
    const eb: XY = [pb.p[0] - side * pb.n[0] * (pb.w / 2), pb.p[1] - side * pb.n[1] * (pb.w / 2)];
    const em: XY = [pm.p[0] + side * pm.n[0] * (pm.w / 2), pm.p[1] + side * pm.n[1] * (pm.w / 2)];
    const gap = Math.hypot(eb[0] - em[0], eb[1] - em[1]);
    main.push(em);
    other.push(eb);
    h.push((pb.h + pm.h) / 2);
    if (gap > far || d > 6 && gap < 0.05) break;
  }
  return main.length >= 4 ? { main, other, h } : null;
}

/** Moves a road's points along one direction, by an amount for each point. */
function displace(strip: Strip, dir: XY, by: (i: number) => number) {
  strip.pts = strip.pts.map((p, i) => {
    const k = by(i);
    return [p[0] + dir[0] * k, p[1] + dir[1] * k] as XY;
  });
}

/** The lanes to be in, across one stretch of road: measured from one of its edges (metres). */
interface Band {
  /** The edge it is measured from: -1 left, 1 right. */
  ref: -1 | 1;
  a: number;
  b: number;
}

function flipBand(x: Band, w: number): Band {
  return { ref: x.ref === -1 ? 1 : -1, a: Math.max(0, w - x.b), b: Math.max(0, w - x.a) };
}
function bandFrom(x: Band | null, ref: -1 | 1, w: number): Band {
  if (!x) return { ref, a: 0, b: w };
  return x.ref === ref ? x : flipBand(x, w);
}

/**
 * Where the lanes to be in lie along the driving line, through every split on the way: at the
 * junction's split the lanes the route keeps (its lane group); on the road taken, only the lanes
 * that go on along the route at the next splits soon after (the others go off there); and back
 * along the approach through the splits before it, where lanes that leave are not the route's.
 * Each stretch is measured from the edge that runs straight through the split ahead of it, so
 * the band carries over without a jump. Returns the line in the middle of the band and its half
 * widths, one per point (approach points, then the road taken from its second point).
 */
function routeBand(
  approach: Strip,
  taken: Strip,
  group: { offset: number; lanes: number },
  W: number,
  sigma: number,
  lw: number,
  forks: SideFork[],
  later: LaterStep[],
): { line: ScenePath; half: number[]; horizon: number } {
  const ahead = forks.filter((f) => f.s > 0 && f.s <= LANE_REACH && f.s < taken.s[taken.s.length - 1] - 30);
  const back = forks.filter((f) => f.s < 0).sort((a, b) => b.s - a.s);
  // The road taken: stretches between the splits after the junction's, from the last one back.
  const bands: (Band | null)[] = new Array(ahead.length + 1).fill(null);
  for (let k = ahead.length - 1; k >= 0; k--) {
    const f = ahead[k];
    const far = (-f.side) as -1 | 1;
    let x = bandFrom(bands[k + 1], far, f.after * lw);
    x = { ref: far, a: Math.min(x.a, f.after * lw), b: Math.min(x.b, f.after * lw) };
    // The router's lanes at a maneuver there say which lanes go the route's way.
    const st = later.find((l) => Math.abs(l.s - f.s) < 25 && l.lanes && l.lanes.length >= 2 && l.lanes.length === Math.round(f.before));
    if (st?.lanes) {
      const v = st.lanes.map((l, i) => (l.valid ? i : -1)).filter((i) => i >= 0);
      if (v.length && v.length < st.lanes.length) {
        const o: Band = { ref: -1, a: Math.min(...v) * lw, b: (Math.max(...v) + 1) * lw };
        const xl = bandFrom(x, -1, f.before * lw);
        const a = Math.max(o.a, xl.a);
        const b = Math.min(o.b, xl.b);
        x = b - a > 0.5 * lw ? { ref: -1, a, b } : o;
      }
    }
    bands[k] = x;
  }
  // At the junction's split: the taken road's band within the route's lane group, measured from
  // the edge the widening before the split leaves straight.
  const wT = Math.max(lw * 0.8, taken.width[0]);
  const t0 = bandFrom(bands[0], -1, wT);
  const scale = (group.lanes * lw) / wT;
  // In the approach as drawn at the split (it can be wider than the lane groups, when the
  // router's lanes are fewer than the road's).
  const wJ = Math.max(W * lw * 0.5, approach.width[approach.width.length - 1]);
  const left = wJ / 2 + group.offset - (group.lanes * lw) / 2;
  const atJ: Band = { ref: -1, a: left + t0.a * scale, b: left + t0.b * scale };
  const straight = (sigma >= 0 ? -1 : 1) as -1 | 1;
  // Back along the approach: stretches between the splits before the junction's.
  const backBands: Band[] = [bandFrom(atJ, straight, wJ)];
  for (let k = 0; k < back.length; k++) {
    const f = back[k];
    const far = (-f.side) as -1 | 1;
    const wAfter = f.after * lw;
    backBands.push(bandFrom(backBands[k], far, wAfter));
  }
  const local = (x: Band | null, w: number): [number, number] => {
    if (!x) return [-w / 2, w / 2];
    const a = clamp(x.a, 0, w);
    const b = clamp(x.b, a, w);
    return x.ref === -1 ? [-w / 2 + a, -w / 2 + b] : [w / 2 - b, w / 2 - a];
  };
  const pts: XY[] = [];
  const nrm: XY[] = [];
  const h: number[] = [];
  const s: number[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  const which: number[] = [];
  const roads: [Strip, number][] = [
    [approach, 0],
    [taken, 1],
  ];
  for (const [st, from] of roads) {
    // Each road's own normals: the road taken starts beside the approach's end, not on it.
    const own = rightNormals(st.pts);
    for (let i = from; i < st.pts.length; i++) {
      const si = st.s[i];
      const w = st.width[i];
      let x: Band | null;
      if (st === approach) {
        let k = 0;
        while (k < back.length && si < back[k].s) k++;
        x = backBands[k];
      } else {
        let k = 0;
        while (k < ahead.length && si > ahead[k].s) k++;
        x = bands[k];
      }
      const [l, r] = local(x, w);
      lo.push(l);
      hi.push(r);
      pts.push(st.pts[i]);
      nrm.push(own[i]);
      which.push(from);
      h.push(st.h[i]);
      s.push(si);
    }
  }
  // Smooth the band's edges along each road, so its stretches join without a kink (across the
  // split the two roads' bands meet already, each measured from its own centre line).
  const sm = (v: number[]) => v.map((_, i) => {
    let acc = 0;
    let n = 0;
    for (let j = i - 1; j >= 0 && s[i] - s[j] <= 10 && which[j] === which[i]; j--) (acc += v[j]), n++;
    for (let j = i; j < v.length && s[j] - s[i] <= 10 && which[j] === which[i]; j++) (acc += v[j]), n++;
    return acc / n;
  });
  const L = sm(lo);
  const R = sm(hi);
  const n = nrm;
  const line: ScenePath = { pts: [], h, s };
  const half: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    let l = L[i];
    let r = R[i];
    if (r - l < 0.6 * lw) {
      const m = (l + r) / 2;
      l = m - 0.3 * lw;
      r = m + 0.3 * lw;
    }
    const m = (l + r) / 2;
    line.pts.push([pts[i][0] + n[i][0] * m, pts[i][1] + n[i][1] * m]);
    half.push((r - l) / 2);
  }
  const horizon = ahead.length ? ahead[ahead.length - 1].s : 0;
  return { line, half, horizon };
}

function fromOsm(
  cand: JunctionCandidate,
  step: Step,
  frame: LocalFrame,
  before: XY[],
  after: XY[],
  osm: OsmData,
  opts: SceneOptions,
  later: LaterStep[] = [],
): Built | null {
  const g = new RoadGraph(osm, frame, STRUCTURE_REACH + 50);
  const J = g.nearest([0, 0], 8);
  if (!J || g.degree(J.id) < 3) return null;

  const beforeTags = matchTags(g, before);
  const afterTags = matchTags(g, after);
  if (!beforeTags.some(Boolean) || !afterTags.some(Boolean)) return null;

  const cumB = xyLength(before);
  const lenB = cumB[cumB.length - 1];
  const cumA = xyLength(after);
  const approachBrg = headingAt(before, cumB, lenB - 30, 30);
  const takenBrg = headingAt(after, cumA, 0, 30);

  // Route edges at J.
  const eIn = (g.inn.get(J.id) ?? []).reduce<GEdge | null>(
    (best, e) =>
      !best || Math.abs(angleDiff(e.brg, approachBrg)) < Math.abs(angleDiff(best.brg, approachBrg)) ? e : best,
    null,
  );
  const eOut = (g.out.get(J.id) ?? []).reduce<GEdge | null>(
    (best, e) => (!best || Math.abs(angleDiff(e.brg, takenBrg)) < Math.abs(angleDiff(best.brg, takenBrg)) ? e : best),
    null,
  );
  if (!eIn || !eOut) return null;

  const isMerge = cand.kind === 'merge';
  const used = new Set<string>();
  const markUsed = (edges: GEdge[]) => edges.forEach((e) => used.add(e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`));
  // Mark the route's own segments as used (sampled along the line, so sparse lines work too).
  const markRoute = (pts: XY[]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const brg = xyBearing(q[0] - p[0], q[1] - p[1]);
      const n = Math.min(400, Math.max(1, Math.ceil(len / 3)));
      for (let k = 0; k <= n; k++) {
        const sg = g.nearestSeg([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n], 2.5, brg);
        if (sg) used.add(sg.a < sg.b ? `${sg.a}-${sg.b}` : `${sg.b}-${sg.a}`);
      }
    }
  };
  markRoute(before);
  markRoute(after);

  const approach = toStrip({ id: 'approach', role: 'approach', pts: before, segTags: beforeTags, s0: -lenB });
  const taken = toStrip({ id: 'taken', role: 'taken', pts: after, segTags: afterTags, s0: 0 });

  // Other branches leaving (diverge) or joining (merge) at J.
  const others: Strip[] = [];
  const jEdges = new Set<string>();
  const markJ = (edges: GEdge[]) => edges.forEach((e) => jEdges.add(e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`));
  if (!isMerge) {
    for (const e of g.out.get(J.id) ?? []) {
      if (e === eOut || e.b === eIn.a) continue;
      if (Math.abs(angleDiff(approachBrg, e.brg)) > 80) continue;
      const edges = g.walk(e, AFTER, true);
      markUsed(edges);
      markJ(edges);
      others.push(toStrip(chainRaw(g, edges, `branch${others.length}`, 'branch', 0)));
    }
  } else {
    for (const e of g.inn.get(J.id) ?? []) {
      if (e === eIn || e.a === eOut.b) continue;
      if (Math.abs(angleDiff(takenBrg, e.brg)) > 80) continue;
      const edges = g.walk(e, BEFORE, false);
      markUsed(edges);
      markJ(edges);
      const raw = chainRaw(g, edges, `incoming${others.length}`, 'incoming', 0);
      const len = xyLength(raw.pts);
      raw.s0 = -len[len.length - 1];
      others.push(toStrip(raw));
    }
  }

  // The other splits on the route, before the junction's and soon after it: the roads leaving
  // there are other ways too (several forks close together).
  const sideForks = findSideForks(g, J.id, before, after, jEdges);
  for (const f of sideForks) markUsed(f.edges);
  const forkStrips = sideForks.map((f, k) => toStrip(chainRaw(g, f.edges, `fork${k}`, 'branch', f.s)));

  // The other roads as they lie on the map, before the lanes are lined up for the 3D view.
  const forks: ForkLine[] = [...others, ...forkStrips].map((st) => ({ role: st.role === 'incoming' ? 'incoming' : 'branch', pts: st.pts.map((p) => frame.toLngLat(p[0], p[1])) }));

  // Lane alignment at the junction.
  const shared = isMerge ? taken : approach;
  const sharedIdx = isMerge ? 0 : shared.pts.length - 1;
  const lw = shared.laneWidth;
  const osrmLanes = isMerge ? undefined : step.intersections[0]?.lanes;
  const branchStrips = isMerge ? [approach, ...others] : [taken, ...others];
  const probe = isMerge ? -60 : 60;
  const groups: Group[] = branchStrips.map((st) => {
    const p = pointAtS(st, probe);
    return {
      strip: st,
      lanes: Math.max(1, Math.round(isMerge ? st.lanes[st.lanes.length - 1] : st.lanes[0])),
      lateral: lateralOf(p, isMerge ? takenBrg : approachBrg),
      span: [0, 0],
      offset: 0,
      taken: st === (isMerge ? approach : taken),
    };
  });
  const sharedLanesAtJ = Math.round(shared.lanes[sharedIdx]);
  let W = shared.oneway ? alignGroups(groups, sharedLanesAtJ, osrmLanes, lw) : sharedLanesAtJ;
  // Lane data that puts the route's lanes on the other side from where its road goes off (and
  // from the maneuver): lane data for another place; the roads decide.
  const want = isMerge ? null : wantSide(step);
  if (shared.oneway && osrmLanes && want && drawnSide(groups, 'offset') !== want && drawnSide(groups, 'lateral') === want) {
    for (const gr of groups) gr.lanes = Math.max(1, Math.round(gr.strip.lanes[0]));
    W = alignGroups(groups, sharedLanesAtJ, undefined, lw);
  }
  const farIdx = isMerge ? shared.pts.length - 1 : 0;
  const lanesFar = Math.round(shared.lanes[farIdx]);
  const lanesOwnJ = shared.lanes[sharedIdx] ?? lanesFar;
  // Side where lanes are added: away from the main (widest) group.
  const main = [...groups].sort((a, b) => b.lanes - a.lanes)[0];
  const minor = groups.find((gr) => gr !== main);
  const sigma = minor ? Math.sign(minor.lateral - main.lateral) || 1 : 1;
  // How far the widening before the split moves the lane groups over (see below).
  const groupShift = (sigma * (W - Math.min(W, lanesOwnJ)) * lw) / 2;
  if (shared.oneway) {
    // Widen the shared carriageway near the junction (taper) and keep the far edge straight.
    const near = (s: number) => (isMerge ? 1 - smoothstep(20, 180, s) : smoothstep(-180, -20, s));
    const own = shared.lanes.slice();
    for (let i = 0; i < shared.lanes.length; i++) {
      const t = near(shared.s[i]);
      shared.lanes[i] = lerp(shared.lanes[i], Math.max(W, shared.lanes[i]), t);
      shared.width[i] = shared.lanes[i] * lw;
    }
    // Only the lanes added by the widening move the road over (lanes the road gains or loses
    // elsewhere, at other splits, are lined up there).
    const c = (i: number) => (sigma * (shared.lanes[i] - own[i]) * lw) / 2;
    const c0 = groupShift;
    // Across the shared road at the split: the way each lane group is moved over, whichever way
    // its own road turns off there.
    const across = rightNormals(shared.pts)[sharedIdx];
    applyOffset(shared, c);
    // Each branch starts on its lane group and eases back onto its own line further on.
    for (const gr of groups) displace(gr.strip, across, (i) => (c0 + gr.offset) * (1 - smoothstep(80, 220, Math.abs(gr.strip.s[i]))));
    for (const gr of groups) {
      // Branch width at the junction equals its lane group.
      const st = gr.strip;
      for (let i = 0; i < st.lanes.length; i++) {
        const dist = Math.abs(st.s[i]);
        const t = smoothstep(0, 60, dist);
        st.lanes[i] = lerp(gr.lanes, st.lanes[i], t);
        st.width[i] = st.lanes[i] * st.laneWidth;
      }
    }
  }

  // The roads part (or come together) at an angle, not side by side as one wide road: each lane
  // group moves clear of the widest one (the main road) from the split, the painted gore between.
  for (const gr of groups) if (gr !== main) separate(gr.strip, main.strip, Math.sign(gr.offset - main.offset) || Math.sign(gr.lateral - main.lateral) || 1, lw);

  // The roads leaving at the other splits start on the lanes they take.
  sideForks.forEach((f, k) => {
    const road = f.s < 0 ? approach : taken;
    if (road.oneway) alignSideFork(f, road, forkStrips[k], lw, g.nodes.get(f.node)!.p);
    // ... and part from the route's road at an angle (not alongside it, as if the same road).
    separate(forkStrips[k], road, f.side, lw, f.s);
  });

  // Context: every other road segment near the junction, joined into runs.
  const context = contextStrips(g, used);
  markOpposite(context, [approach, taken, ...others, ...forkStrips]);

  // Heights: ground plus structures, relative to the approach at the split.
  const groundFn = terrainFn(opts.terrain, frame);
  const model = new VerticalModel(osm, frame, { radius: STRUCTURE_REACH + 50, ground: groundFn });
  const jTagsRoad = approach.segTags[approach.segTags.length - 1];
  const datum = model.heightAt(J.p, jTagsRoad);
  const structJ = model.structureAt(J.p, jTagsRoad);
  for (const st of [approach, taken, ...others, ...forkStrips, ...context]) {
    const hs = st.pts.map((p, i) => model.at(p, st.segTags[i]));
    st.h = hs.map((x) => x.height - datum);
    st.struct = hs.map((x) => x.structure - structJ);
  }
  // Without terrain the ground is flat at the base of the structures.
  const ground = sceneGround(opts.terrain, frame, datum, -datum);

  const roads: RoadStrip[] = [...context, ...others, ...forkStrips, approach, taken].filter((r) => r.pts.length >= 2);
  // The painted gore at the nose, between each road and the main one, where they lie level.
  const gores: SceneGore[] = [];
  for (const gr of groups) {
    if (gr === main) continue;
    const gore = goreOf(gr.strip, main.strip, Math.sign(gr.offset - main.offset) || Math.sign(gr.lateral - main.lateral) || 1, isMerge ? -1 : 1, lw);
    if (gore) gores.push(gore);
  }
  sideForks.forEach((f, k) => {
    const gore = goreOf(forkStrips[k], f.s < 0 ? approach : taken, f.side, 1, lw, f.s);
    if (gore) gores.push(gore);
  });

  // Driving line for the arrow, in the lanes to be in: through every split on the way (the lanes
  // that go off at one are not the route's), or offset into our lane group at a merge.
  const tg = groups.find((gr) => gr.taken)!;
  let route_ = drivingLine(approach, taken, isMerge, tg.offset, tg.lanes, sigma, lw);
  let routeHalf = routeLaneHalf(approach, taken, isMerge, tg.lanes, lw);
  let laneHorizon = 0;
  if (!isMerge && shared.oneway) {
    const band = routeBand(approach, taken, tg, W, sigma, lw, sideForks, later);
    route_ = band.line;
    routeHalf = band.half;
    laneHorizon = band.horizon;
  }
  const splits = splitsOf(approach, taken, route_, routeHalf, groups, sideForks, later, isMerge, lw);
  const camera: ScenePath = {
    pts: approach.pts.map((p) => [p[0], p[1]] as XY),
    h: approach.h.slice(),
    s: approach.s.slice(),
  };

  // Signs.
  const lang = opts.lang;
  const jTags = J.tags?.highway === 'motorway_junction' ? J.tags : findJunctionNode(osm, frame)?.tags;
  const exitRef = step.exits?.split(';')[0] || jTags?.ref || afterTags.find((t) => t?.['junction:ref'])?.['junction:ref'];
  const approachExpressway = approach.cls === 'motorway';
  const stepDest = parseDestinations(step.destinations);
  const signs: SignSpec[] = groups.map((gr, order) => {
    const st = gr.strip;
    const tagsList = st.segTags.filter(Boolean) as Tags[];
    const firstTags = tagsList.find((t) => t.destination || t['destination:ref']) ?? tagsList[0];
    let refs = splitList(firstTags?.['destination:ref']);
    let places = splitList(localized(firstTags, 'destination', lang));
    if (gr.taken && !isMerge) {
      if (!places.length) places = stepDest.places;
      if (!refs.length) refs = stepDest.refs.length ? stepDest.refs : splitRefs(step.ref);
    }
    if (!refs.length) refs = splitRefs(firstTags?.ref);
    if (!places.length) {
      const nm = localized(firstTags, 'name', lang);
      if (nm) places = [nm];
    }
    const cum = st.s.map((v) => v - st.s[0]);
    const probeS = isMerge ? cum[cum.length - 1] - 90 : 90;
    const hb = isMerge ? headingAt(st.pts, cum, probeS, 40) : headingAt(st.pts, cum, Math.min(probeS, cum[cum.length - 1] - 20), 40);
    const delta = angleDiff(isMerge ? takenBrg : approachBrg, hb);
    // Signed biggest change of structure level on this branch within 250 m of the split.
    let hAt = 0;
    if (!isMerge) for (let i = 0; i < st.s.length && st.s[i] <= 250; i++) if (Math.abs(st.struct[i]) > Math.abs(hAt)) hAt = st.struct[i];
    const expresswayBranch = classOf(firstTags) === 'motorway' || refs.some((r) => /^E\d/i.test(r));
    return {
      id: st.id,
      taken: gr.taken,
      refs: refs.slice(0, 3),
      places: places.slice(0, 3),
      exitRef: gr.taken && cand.kind === 'exit' ? exitRef : undefined,
      arrow: arrowFor(delta),
      expressway: approachExpressway || expresswayBranch || (gr.taken && cand.kind === 'entry'),
      order,
      vertical: hAt > 3 ? 'up' : hAt < -3 ? 'down' : undefined,
      lateral: gr.offset + (shared.oneway ? groupShift : 0),
      laneCount: gr.lanes,
    };
  });
  if (isMerge) {
    const tTags = taken.segTags.find(Boolean);
    signs.splice(0, signs.length, {
      id: 'taken',
      taken: true,
      refs: splitRefs(step.ref || tTags?.ref).slice(0, 3),
      places: [localized(tTags, 'name', lang) || step.name].filter(Boolean),
      arrow: 'straight',
      expressway: taken.cls === 'motorway',
      order: 0,
      lateral: 0,
      laneCount: Math.round(taken.lanes[0]),
    });
  }

  slantArrows(signs, cand.kind);
  const tunnelAhead = (isMerge ? approach : taken).tunnel.some(Boolean);
  const profile = profileOf(approach, taken, others, isMerge, structJ, tunnelAhead, (p) => (groundFn ? groundFn(p) - datum : ground.level));
  return {
    roads,
    ...(gores.length ? { gores } : {}),
    route: route_,
    routeHalf,
    laneWidth: lw,
    camera,
    arrowWidth: clamp(tg.lanes * lw * 0.55, 2.2, 6.5),
    approachLanes: Math.round(approach.lanes[approach.lanes.length - 1]),
    lanes: step.intersections[0]?.lanes,
    signs,
    junctionName: localized(jTags, 'name', lang),
    exitRef: cand.kind === 'exit' ? exitRef : undefined,
    vertical: verticalOf(profile.kind),
    expressway: approachExpressway,
    ground,
    profile,
    forks,
    splits,
    ...(laneHorizon > 0 ? { laneHorizon } : {}),
  };
}

/**
 * Where each split on the route lies in the scene: the junction's own where the route's lanes
 * part from the other ways (on the edge of the lanes to be in that faces them), and the others
 * where the lanes leaving part from the lanes going on.
 */
function splitsOf(
  approach: Strip,
  taken: Strip,
  route: ScenePath,
  half: number[],
  groups: Group[],
  forks: SideFork[],
  later: LaterStep[],
  isMerge: boolean,
  lw: number,
): SceneSplit[] {
  const out: SceneSplit[] = [];
  const iJ = Math.max(0, approach.pts.length - 1);
  const tg = groups.find((g) => g.taken);
  const ot = groups.filter((g) => !g.taken);
  let side: SceneSplit['side'] = 'both';
  if (tg && ot.length) {
    if (ot.every((o) => o.offset > tg.offset)) side = 'right';
    else if (ot.every((o) => o.offset < tg.offset)) side = 'left';
  }
  if (route.pts[iJ]) {
    const n = rightNormals(route.pts)[iJ];
    const off = isMerge || side === 'both' ? 0 : (side === 'right' ? 1 : -1) * (half[iJ] ?? 0);
    out.push({ s: 0, p: [route.pts[iJ][0] + n[0] * off, route.pts[iJ][1] + n[1] * off], h: route.h[iJ] ?? 0, side, route: true });
  }
  for (const f of forks) {
    const road = f.s < 0 ? approach : taken;
    const cum = road.s.map((v) => v - road.s[0]);
    const at = xyAt(road.pts, cum, clamp(f.s - road.s[0], 0, cum[cum.length - 1]));
    const j = Math.min(at.i + 1, road.pts.length - 1);
    const nrm = rightNormals(road.pts)[at.i];
    const w = lerp(road.width[at.i], road.width[j], at.t);
    // From the edge that goes straight on, across the lanes that stay on the road.
    const far = -f.side * (w / 2);
    const keep = Math.min(w, Math.max(0.5 * lw, f.after * lw));
    const lat = far + f.side * keep;
    out.push({
      s: f.s,
      p: [at.p[0] + nrm[0] * lat, at.p[1] + nrm[1] * lat],
      h: lerp(road.h[at.i], road.h[j], at.t),
      side: f.side < 0 ? 'left' : 'right',
      route: f.s > 0 && later.some((l) => Math.abs(l.s - f.s) < 25),
    });
  }
  return out.sort((a, b) => a.s - b.s);
}

function findJunctionNode(osm: OsmData, frame: LocalFrame) {
  let best: (typeof osm.nodes)[number] | undefined;
  let bestD = 250;
  for (const n of osm.nodes) {
    if (n.tags?.highway !== 'motorway_junction') continue;
    const p = frame.toXY([n.lon, n.lat]);
    const d = Math.hypot(p[0], p[1]);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

function verticalOf(kind: ProfileKind): Vertical {
  if (kind === 'flyover' || kind === 'ascend') return 'up';
  if (kind === 'underpass' || kind === 'tunnel' || kind === 'descend') return 'down';
  return kind === 'level' ? 'level' : null;
}

/** Ground function in scene coordinates from a terrain patch. */
function terrainFn(terrain: TerrainPatch | null | undefined, frame: LocalFrame): ((p: XY) => number) | undefined {
  if (!terrain) return undefined;
  const at0 = terrain.at(frame.toLngLat(0, 0));
  if (at0 == null) return undefined;
  return (p: XY) => terrain.at(frame.toLngLat(p[0], p[1])) ?? at0;
}

/** Ground grid for rendering, relative to the approach at the split. */
function sceneGround(terrain: TerrainPatch | null | undefined, frame: LocalFrame, datum: number, flatLevel: number): SceneGround {
  const fn = terrainFn(terrain, frame);
  if (!fn) return { level: flatLevel };
  const half = 900;
  const cell = 30;
  const n = Math.round((2 * half) / cell) + 1;
  const h = new Float32Array(n * n);
  let edge = 0;
  let edgeN = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const v = fn([-half + i * cell, -half + j * cell]) - datum;
      h[j * n + i] = v;
      if (i === 0 || j === 0 || i === n - 1 || j === n - 1) {
        edge += v;
        edgeN++;
      }
    }
  return { level: edge / edgeN, grid: { half, cell, n, h } };
}

/** Value of a strip array at distance s (linear between points), or null outside the strip. */
function stripAt(st: Strip, arr: number[], s: number): number | null {
  const ss = st.s;
  if (s < ss[0] - 0.01 || s > ss[ss.length - 1] + 0.01) return null;
  let lo = 0;
  let hi = ss.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ss[m] <= s) lo = m;
    else hi = m;
  }
  const t = ss[hi] > ss[lo] ? clamp((s - ss[lo]) / (ss[hi] - ss[lo]), 0, 1) : 0;
  return lerp(arr[lo], arr[hi], t);
}

/**
 * Height profile of the route through the junction and what it means for the driver: up onto a
 * flyover, down into an underpass or tunnel, down or up to street level, staying level while
 * the other road climbs or dips, or just the lie of the land.
 */
function profileOf(
  approach: Strip,
  taken: Strip,
  others: Strip[],
  isMerge: boolean,
  structJ: number,
  tunnelAhead: boolean,
  groundRel: (p: XY) => number,
): VerticalProfile {
  const s: number[] = [];
  const h: number[] = [];
  const structure: number[] = [];
  const ground: number[] = [];
  for (let d = PROFILE_FROM; d <= PROFILE_TO; d += 5) {
    const st = d <= 0 ? approach : taken;
    const hv = stripAt(st, st.h, d) ?? stripAt(d <= 0 ? taken : approach, (d <= 0 ? taken : approach).h, d);
    if (hv == null) continue;
    const sv = stripAt(st, st.struct, d) ?? 0;
    const p = pointAtS(st, clamp(d, st.s[0], st.s[st.s.length - 1]));
    s.push(d);
    h.push(hv);
    structure.push(sv);
    ground.push(groundRel(p));
  }
  // The other road, from the split on (or up to the merge).
  const main = [...others].sort((a, b) => Math.max(...b.lanes) - Math.max(...a.lanes))[0];
  let other: VerticalProfile['other'];
  if (main) {
    const os: number[] = [];
    const oh: number[] = [];
    const from = isMerge ? PROFILE_FROM : 0;
    const to = isMerge ? 0 : PROFILE_TO;
    for (let d = from; d <= to; d += 5) {
      const v = stripAt(main, main.h, d);
      if (v == null) continue;
      os.push(d);
      oh.push(v);
    }
    if (os.length > 1) other = { s: os, h: oh };
  }
  // Our road's biggest change of structure level on the side of the split that matters.
  let peak = { s: 0, h: 0 };
  for (let i = 0; i < s.length; i++) {
    if (isMerge ? s[i] > 0 : s[i] < 0) continue;
    if (Math.abs(structure[i]) > Math.abs(peak.h)) peak = { s: s[i], h: structure[i] };
  }
  let otherPeak = 0;
  if (main)
    for (let i = 0; i < main.s.length; i++) {
      const d = main.s[i];
      if ((isMerge ? d > 0 || d < PROFILE_FROM : d < 0 || d > PROFILE_TO) || Math.abs(main.struct[i]) <= Math.abs(otherPeak)) continue;
      otherPeak = main.struct[i];
    }
  // Steepest grade over 20 m stretches (what a driver feels), from 150 m before the split on.
  let grade = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] < -150) continue;
    let j = i;
    while (j < s.length - 1 && s[j] - s[i] < 20) j++;
    if (s[j] - s[i] >= 19) grade = Math.max(grade, Math.abs(h[j] - h[i]) / (s[j] - s[i]));
  }
  // Merging: what matters is how we arrive, so a ramp coming up from below is a climb.
  const change = isMerge ? -peak.h : peak.h;
  let kind: ProfileKind;
  if (change > 3) kind = (isMerge ? structJ > 3 : structJ >= -3) ? 'flyover' : 'ascend';
  else if (change < -3) kind = (isMerge ? structJ < -3 : structJ <= 3) ? (tunnelAhead ? 'tunnel' : 'underpass') : 'descend';
  else if (Math.abs(otherPeak) > 3) kind = 'level';
  else {
    const first = h[0] ?? 0;
    const last = h[h.length - 1] ?? 0;
    kind = last - first > 8 ? 'uphill' : last - first < -8 ? 'downhill' : 'flat';
  }
  return { s, h, structure, ground, other, peak, grade: Math.round(grade * 1000) / 10, kind };
}

/**
 * How wide the route's lanes are along the driving line (half widths, one per point of the line
 * drivingLine makes): on the approach the lane group it keeps to (no wider than the road), after
 * the split the whole road it takes; at a merge the ramp, then one lane.
 */
export function routeLaneHalf(approach: { width: number[] }, taken: { width: number[] }, isMerge: boolean, lanes: number, lw: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < approach.width.length; i++) out.push(isMerge ? approach.width[i] / 2 : Math.min(lanes * lw, approach.width[i]) / 2);
  for (let i = 1; i < taken.width.length; i++) out.push(isMerge ? Math.min(lw, taken.width[i]) / 2 : taken.width[i] / 2);
  return out;
}

function drivingLine(
  approach: Strip,
  taken: Strip,
  isMerge: boolean,
  offset: number,
  lanes: number,
  sigma: number,
  lw: number,
): ScenePath {
  const pts: XY[] = [];
  const h: number[] = [];
  const s: number[] = [];
  if (!isMerge) {
    // Approach centreline shifted into our lane group (clamped to the paved width).
    const n = rightNormals(approach.pts);
    for (let i = 0; i < approach.pts.length; i++) {
      const half = Math.max(0, approach.width[i] / 2 - (lanes * lw) / 2);
      const o = clamp(offset, -half, half);
      pts.push([approach.pts[i][0] + n[i][0] * o, approach.pts[i][1] + n[i][1] * o]);
      h.push(approach.h[i]);
      s.push(approach.s[i]);
    }
    for (let i = 1; i < taken.pts.length; i++) {
      pts.push(taken.pts[i]);
      h.push(taken.h[i]);
      s.push(taken.s[i]);
    }
  } else {
    for (let i = 0; i < approach.pts.length; i++) {
      pts.push(approach.pts[i]);
      h.push(approach.h[i]);
      s.push(approach.s[i]);
    }
    // After merging, drift one lane inward from the acceleration lane.
    const n = rightNormals(taken.pts);
    for (let i = 1; i < taken.pts.length; i++) {
      const target = offset - sigma * lw;
      const o = lerp(offset, target, smoothstep(20, 160, taken.s[i]));
      pts.push([taken.pts[i][0] + n[i][0] * o, taken.pts[i][1] + n[i][1] * o]);
      h.push(taken.h[i]);
      s.push(taken.s[i]);
    }
  }
  return { pts, h, s };
}

/**
 * The other carriageway: one-way roads running alongside the route's roads (within 45 m) the
 * other way, for most of their length near the junction; then one-way roads joined to it that run
 * the other way too (its own ramps).
 */
export function markOpposite(context: RoadStrip[], ours: RoadStrip[]) {
  const NEAR = 45;
  const refs = ours.filter((r) => r.pts.length >= 2);
  /** The nearest of our roads to p: distance and its heading there. */
  const nearest = (p: XY) => {
    let best = { d: Infinity, brg: 0, h: 0 };
    for (const r of refs) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i];
        const b = r.pts[i + 1];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1) : 0;
        const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
        if (d < best.d) best = { d, brg: xyBearing(dx, dy), h: lerp(r.h[i] ?? 0, r.h[i + 1] ?? 0, t) };
      }
    }
    return best;
  };
  const against = (st: RoadStrip) => {
    let near = 0;
    let anti = 0;
    let turned = 0;
    for (let i = 0; i < st.pts.length - 1; i++) {
      const p = st.pts[i];
      const brg = xyBearing(st.pts[i + 1][0] - p[0], st.pts[i + 1][1] - p[1]);
      const n = nearest(p);
      const diff = Math.abs(angleDiff(n.brg, brg));
      turned += diff;
      if (n.d > NEAR) continue;
      near++;
      if (diff > 140 && Math.abs((st.h[i] ?? 0) - n.h) < 5) anti++;
    }
    return { near, anti, mean: turned / Math.max(1, st.pts.length - 1) };
  };
  const opp: RoadStrip[] = [];
  for (const st of context) {
    if (!st.oneway || st.pts.length < 3) continue;
    const a = against(st);
    if (a.near >= 3 && a.anti >= a.near * 0.6) {
      st.opposite = true;
      opp.push(st);
    }
  }
  // Its ramps: one-way roads that start or end on it and run the other way from ours.
  const touches = (st: RoadStrip) => {
    const ends = [st.pts[0], st.pts[st.pts.length - 1]];
    return opp.some((o) => ends.some((e) => o.pts.some((q) => Math.hypot(q[0] - e[0], q[1] - e[1]) < 4)));
  };
  for (const st of context) {
    if (st.opposite || !st.oneway || st.pts.length < 2) continue;
    if (touches(st) && against(st).mean > 110) st.opposite = true;
  }
}

function contextStrips(g: RoadGraph, used: Set<string>): Strip[] {
  // Build runs of consecutive unused segments per way.
  type Run = { nodes: number[]; tags: Tags[]; oneway: boolean };
  const runs: Run[] = [];
  const byWay = new Map<number, { a: number; b: number; idx: number; way: OsmWay }[]>();
  for (const sg of g.segs) {
    const k = sg.a < sg.b ? `${sg.a}-${sg.b}` : `${sg.b}-${sg.a}`;
    if (used.has(k)) continue;
    const pa = g.nodes.get(sg.a)!.p;
    const pb = g.nodes.get(sg.b)!.p;
    const d = Math.min(Math.hypot(pa[0], pa[1]), Math.hypot(pb[0], pb[1]));
    // Every road near the junction; main roads, flyovers, bridges and tunnels further out, so the
    // structures around the junction (and in the distance ahead) stand up in 3D as they do outside.
    if (d > CONTEXT_REACH && (d > STRUCTURE_REACH || !reachesFar(sg.way.tags))) continue;
    (byWay.get(sg.way.id) ?? byWay.set(sg.way.id, []).get(sg.way.id)!).push(sg);
  }
  for (const segs of byWay.values()) {
    segs.sort((x, y) => x.idx - y.idx);
    let cur: Run | null = null;
    let lastIdx = -2;
    for (const sg of segs) {
      const dir = onewayDir(sg.way.tags);
      const [a, b] = dir === -1 ? [sg.b, sg.a] : [sg.a, sg.b];
      if (cur && sg.idx === lastIdx + 1 && dir !== -1) {
        cur.nodes.push(b);
        cur.tags.push(sg.way.tags);
      } else {
        cur = { nodes: [a, b], tags: [sg.way.tags], oneway: dir !== 0 };
        runs.push(cur);
      }
      lastIdx = sg.idx;
    }
  }
  // Join runs end-to-start where exactly two meet (keeps bridge ramps continuous).
  let merged = true;
  while (merged) {
    merged = false;
    const ends = new Map<number, number[]>();
    runs.forEach((r, i) => {
      for (const n of [r.nodes[0], r.nodes[r.nodes.length - 1]]) (ends.get(n) ?? ends.set(n, []).get(n)!).push(i);
    });
    for (const [node, list] of ends) {
      if (list.length !== 2 || g.degree(node) !== 2) continue;
      const [i, j] = list;
      if (i === j) continue;
      let A = runs[i];
      let B = runs[j];
      if (A.oneway !== B.oneway) continue;
      if (A.nodes[A.nodes.length - 1] !== node) {
        if (A.oneway) [A, B] = [B, A];
        else A = { ...A, nodes: [...A.nodes].reverse(), tags: [...A.tags].reverse() };
      }
      if (A.nodes[A.nodes.length - 1] !== node) continue;
      if (B.nodes[0] !== node) {
        if (B.oneway) continue;
        B = { ...B, nodes: [...B.nodes].reverse(), tags: [...B.tags].reverse() };
      }
      const joined: Run = { nodes: [...A.nodes, ...B.nodes.slice(1)], tags: [...A.tags, ...B.tags], oneway: A.oneway };
      const keep = runs.filter((_, k) => k !== i && k !== j);
      keep.push(joined);
      runs.splice(0, runs.length, ...keep);
      merged = true;
      break;
    }
  }
  return runs.map((r, i) =>
    toStrip({
      id: `ctx${i}`,
      role: 'context',
      pts: r.nodes.map((id) => g.nodes.get(id)!.p),
      segTags: r.tags,
      s0: 0,
    }),
  );
}

/* ---------------------------------------------------------------- schematic fallback */

function schematic(
  route: Route,
  cand: JunctionCandidate,
  step: Step,
  before: XY[],
  after: XY[],
  frame: LocalFrame,
  opts: SceneOptions,
): Built {
  const prev = route.steps[cand.stepIndex - 1];
  const highway = cand.highway;
  const isMerge = cand.kind === 'merge';
  const lanesInfo = step.intersections[0]?.lanes;
  const N = lanesInfo?.length || (highway ? 3 : 2);
  const validN = lanesInfo?.filter((l) => l.valid).length || (cand.kind === 'exit' || cand.kind === 'entry' ? 1 : Math.ceil(N / 2));
  const mainTags: Tags = { highway: highway ? 'motorway' : 'primary', oneway: 'yes', lanes: String(N) };
  const takenTags: Tags = {
    highway: cand.kind === 'exit' || cand.kind === 'entry' ? (highway ? 'motorway_link' : 'primary_link') : mainTags.highway,
    oneway: 'yes',
    lanes: String(isMerge ? N + 1 : validN),
  };
  const cumB = xyLength(before);
  const lenB = cumB[cumB.length - 1];
  const approach = toStrip({
    id: 'approach',
    role: 'approach',
    pts: before,
    segTags: before.slice(1).map(() => (isMerge ? { ...takenTags, highway: highway ? 'motorway_link' : 'primary_link', lanes: '1' } : mainTags)),
    s0: -lenB,
  });
  const taken = toStrip({ id: 'taken', role: 'taken', pts: after, segTags: after.slice(1).map(() => takenTags), s0: 0 });

  const ix = step.intersections[0];
  const others: Strip[] = [];
  if (ix) {
    ix.bearings.forEach((b, i) => {
      if (i === ix.out || i === ix.in) return;
      if (!isMerge && ix.entry[i] && Math.abs(angleDiff(step.bearingBefore, b)) < 80) {
        const delta = angleDiff(step.bearingAfter, b);
        const pts: XY[] = [];
        let p: XY = [0, 0];
        for (let s = 0; s <= 300; s += 10) {
          pts.push(p);
          const hdg = ((b + Math.sign(delta) * Math.min(18, s * 0.05)) * Math.PI) / 180;
          p = [p[0] + Math.sin(hdg) * 10, p[1] + Math.cos(hdg) * 10];
        }
        const lanes = Math.max(1, N - validN);
        others.push(
          toStrip({
            id: `branch${others.length}`,
            role: 'branch',
            pts,
            segTags: pts.slice(1).map(() => ({ ...mainTags, lanes: String(lanes) })),
            s0: 0,
          }),
        );
      } else if (isMerge && !ix.entry[i] && Math.abs(angleDiff(step.bearingAfter + 180, b)) < 80) {
        const pts: XY[] = [];
        for (let s = 300; s >= 0; s -= 10) {
          const r = (b * Math.PI) / 180;
          pts.push([Math.sin(r) * s, Math.cos(r) * s]);
        }
        others.push(
          toStrip({
            id: `incoming${others.length}`,
            role: 'incoming',
            pts,
            segTags: pts.slice(1).map(() => mainTags),
            s0: -300,
          }),
        );
      }
    });
  }

  const shared = isMerge ? taken : approach;
  const lw = shared.laneWidth;
  const branchStrips = isMerge ? [approach, ...others] : [taken, ...others];
  const approachBrg = step.bearingBefore;
  // Without road data the drawn line decides little (the router's line may run to the side): the
  // route's lanes go on the side its maneuver says.
  const side = isMerge ? null : wantSide(step);
  const groups: Group[] = branchStrips.map((st) => {
    const isTaken = st === (isMerge ? approach : taken);
    const lateral = lateralOf(pointAtS(st, isMerge ? -60 : 60), isMerge ? step.bearingAfter : approachBrg);
    return {
      strip: st,
      lanes: Math.max(1, Math.round(isMerge ? st.lanes[st.lanes.length - 1] : st.lanes[0])),
      lateral: isTaken && side ? (side === 'left' ? -1e6 : 1e6) : lateral,
      span: [0, 0],
      offset: 0,
      taken: isTaken,
    };
  });
  const W = alignGroups(groups, Math.round(shared.lanes[isMerge ? 0 : shared.lanes.length - 1]), isMerge ? undefined : lanesInfo, lw);
  for (let i = 0; i < shared.lanes.length; i++) {
    shared.lanes[i] = W;
    shared.width[i] = W * lw;
  }
  for (const gr of groups) applyOffset(gr.strip, () => gr.offset);
  for (const gr of groups) {
    const st = gr.strip;
    for (let i = 0; i < st.lanes.length; i++) {
      st.lanes[i] = gr.lanes;
      st.width[i] = gr.lanes * st.laneWidth;
    }
  }

  const tg = groups.find((g) => g.taken)!;
  const dest = parseDestinations(step.destinations);
  const prevLabel = splitRefs(prev?.ref)[0];
  const signs: SignSpec[] = groups.map((gr, order) => {
    const st = gr.strip;
    const cum = st.s.map((v) => v - st.s[0]);
    const hb = isMerge ? headingAt(st.pts, cum, cum[cum.length - 1] - 90, 40) : headingAt(st.pts, cum, 90, 40);
    const delta = angleDiff(isMerge ? step.bearingAfter : approachBrg, hb);
    return {
      id: st.id,
      taken: gr.taken,
      refs: gr.taken ? (dest.refs.length ? dest.refs : splitRefs(step.ref)).slice(0, 3) : prevLabel ? [prevLabel] : [],
      places: gr.taken ? (dest.places.length ? dest.places : [step.name].filter(Boolean)).slice(0, 3) : [prev?.name].filter(Boolean) as string[],
      exitRef: gr.taken && cand.kind === 'exit' ? step.exits?.split(';')[0] : undefined,
      arrow: arrowFor(delta),
      expressway: highway,
      order,
      lateral: gr.offset,
      laneCount: gr.lanes,
    };
  });

  slantArrows(signs, cand.kind);
  // No road data: heights follow the terrain only, when it is known.
  const groundFn = terrainFn(opts.terrain, frame);
  const datum = groundFn ? groundFn([0, 0]) : 0;
  if (groundFn) for (const st of [approach, taken, ...others]) st.h = st.pts.map((p) => groundFn(p) - datum);
  const ground = sceneGround(opts.terrain, frame, datum, 0);
  const profile = profileOf(approach, taken, others, isMerge, 0, false, (p) => (groundFn ? groundFn(p) - datum : 0));
  return {
    roads: [...others, approach, taken],
    route: drivingLine(approach, taken, isMerge, tg.offset, tg.lanes, 1, lw),
    routeHalf: routeLaneHalf(approach, taken, isMerge, tg.lanes, lw),
    laneWidth: lw,
    camera: { pts: approach.pts.slice(), h: approach.h.slice(), s: approach.s.slice() },
    arrowWidth: clamp(tg.lanes * lw * 0.55, 2.2, 6.5),
    approachLanes: W,
    lanes: lanesInfo,
    signs,
    exitRef: cand.kind === 'exit' ? step.exits?.split(';')[0] : undefined,
    vertical: null,
    expressway: highway,
    ground,
    profile,
  };
}

/** Camera pose along the approach, `dist` metres before the junction. */
export function cameraPose(scene: JunctionScene, dist: number) {
  const c = scene.camera;
  const cum = c.s.map((v) => v - c.s[0]);
  const total = cum[cum.length - 1];
  const at = clamp(total - dist, 0, total);
  const { p, i, t } = xyAt(c.pts, cum, at);
  const ahead = xyAt(c.pts, cum, Math.min(total, at + 35)).p;
  const back = xyAt(c.pts, cum, Math.max(0, at - 5)).p;
  let heading = xyBearing(ahead[0] - back[0], ahead[1] - back[1]);
  if (!Number.isFinite(heading)) heading = 0;
  const h = lerp(c.h[i] ?? 0, c.h[Math.min(i + 1, c.h.length - 1)] ?? 0, t);
  return { pos: p, heading, h };
}
