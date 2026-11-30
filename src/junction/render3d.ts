/**
 * Perspective "junction view" renderer. Draws the junction scene from the driver's view: a camera
 * riding behind the car along the route and looking along the road ahead (framing.ts), with the
 * car on the road and the driving line drawn as a large arrow from under it. Uses unlit materials
 * for an illustration look.
 */
import * as THREE from 'three';
import { clamp, distToPolyline, lerp, LocalFrame, rightNormals, rng, xyAt, type XY } from '../geo/geo';
import type { GroundMap } from './groundMap';
import { cameraPose, groundAt, type JunctionScene, type RoadStrip, type SceneGround, type SceneSplit } from './scene';
import { signCanvas, type SignTheme } from './signs';
import { buildSurroundings, surroundPalette } from './surroundRender';
import { inTheme } from '../theme/tint';
import { motionOk, PULSE_PERIOD, PULSE_SPEED, pulseTexture } from './pulse';
import { driverCamera, type DriverCam } from './framing';
import { themeFor } from '../theme/palette';

export interface JvPalette {
  skyTop: string;
  skyHorizon: string;
  ground: string;
  groundFar: string;
  hills: string;
  /** The roads the route is on (the approach and the road it takes): the clearest. */
  asphaltRoute: string;
  /** The other roads (the other ways at the split, and roads around): set back. */
  asphalt: string;
  asphaltMinor: string;
  deckRoute: string;
  deck: string;
  shoulder: string;
  marking: string;
  /** Lane lines and edges on the other roads: quieter than the route's. */
  markingDim: string;
  edgeDim: string;
  /** The lanes that lead the route's way: in the route's colour, with an edge line either side. */
  lanes: string;
  laneEdge: string;
  /** Every other lane at the split (the rest of the approach, the other ways): bright, in contrast. */
  lanesOther: string;
  arrow: string;
  arrowEdge: string;
  /** The impulses running along the arrow towards its head. */
  pulse: string;
  guardrail: string;
  concrete: string;
  concreteDark: string;
  tunnel: string;
  tree: string;
  treeAlt: string;
  trunk: string;
  gantry: string;
  fog: string;
}

/** Light purple day: a lavender sky over cool grey concrete and asphalt, the route in orange (as on the map near a junction). */
export const DAY: JvPalette = {
  skyTop: '#8f86ea',
  skyHorizon: '#f0ecff',
  ground: '#d9d6e0',
  groundFar: '#e2dfe8',
  hills: '#c3bdd6',
  asphaltRoute: '#45414f',
  asphalt: '#8a8696',
  asphaltMinor: '#9692a1',
  deckRoute: '#5a5565',
  deck: '#a19dab',
  shoulder: '#5d5966',
  marking: '#f8f7fa',
  markingDim: '#d6d3dd',
  edgeDim: '#cfccd7',
  lanes: '#9a3412',
  laneEdge: '#fff7ed',
  lanesOther: '#7486e0',
  arrow: '#ea580c',
  arrowEdge: '#ffffff',
  pulse: '#ffffff',
  guardrail: '#d3cfdb',
  concrete: '#cbc6d4',
  concreteDark: '#9e98aa',
  tunnel: '#110e16',
  tree: '#4f7a5c',
  treeAlt: '#426b4f',
  trunk: '#5e4c3d',
  gantry: '#8e8899',
  fog: '#f0ecff',
};

/** Dark purple night: near-black with a plum glow on the horizon, the route in glowing orange. */
export const NIGHT: JvPalette = {
  skyTop: '#05030a',
  skyHorizon: '#2a1650',
  ground: '#0c0913',
  groundFar: '#100c18',
  hills: '#1a1230',
  asphaltRoute: '#524a6a',
  asphalt: '#312b40',
  asphaltMinor: '#2e283b',
  deckRoute: '#5e5579',
  deck: '#3a3349',
  shoulder: '#221c2d',
  marking: '#f4f1fa',
  markingDim: '#8d84a1',
  edgeDim: '#7b7290',
  lanes: '#c2410c',
  laneEdge: '#fdba74',
  lanesOther: '#8090e0',
  arrow: '#fb923c',
  arrowEdge: '#ffedd5',
  pulse: '#fffbeb',
  guardrail: '#544a66',
  concrete: '#3d3450',
  concreteDark: '#2c253b',
  tunnel: '#000000',
  tree: '#14211b',
  treeAlt: '#101b16',
  trunk: '#221c18',
  gantry: '#463d57',
  fog: '#2a1650',
};

/** The sky, fog and route arrow of the other looks (the rest takes the look's cast, src/theme/tint.ts). */
const DAY_SET: Parameters<typeof inTheme<JvPalette>>[2] = {
  jet: { skyTop: '#86a596', skyHorizon: '#e6ece6', fog: '#e6ece6', arrow: '#d97706', laneEdge: '#fff7ed', lanes: '#92400e' },
  casual: { skyTop: '#7cc4f2', skyHorizon: '#fff3e4', fog: '#fff3e4', arrow: '#f97316', laneEdge: '#fff7ed', lanes: '#9a3412' },
};
const NIGHT_SET: Parameters<typeof inTheme<JvPalette>>[2] = {
  jet: { skyTop: '#010302', skyHorizon: '#0a2a18', fog: '#0a2a18', arrow: '#ffb020', arrowEdge: '#fff1c9', marking: '#c8ffd9', laneEdge: '#ffc857', lanes: '#b45309' },
  casual: { skyTop: '#0a0f20', skyHorizon: '#2a3462', fog: '#2a3462', laneEdge: '#fdba74', lanes: '#c2410c' },
};

/** The junction view's colours in the current look. */
export function jvPalette(night: boolean): JvPalette {
  return night ? inTheme(NIGHT, true, NIGHT_SET) : inTheme(DAY, false, DAY_SET);
}

/** How far before the split the view can start (the approach is drawn a little further). */
export const CAM_FAR = 320;
const GANTRY_S = -8;
const RAD = Math.PI / 180;
/**
 * The car icon on the road: about this share of the view's width, like the car icon on the map
 * (within these sizes, metres across), and how far it floats over the road.
 */
const CAR_SHARE = 0.15;
const CAR_MIN = 2.6;
const CAR_MAX = 6.5;
const CAR_LIFT = 0.45;
/** The angle the car icon is seen at, at least (degrees between the line of sight and its face). */
const CAR_SEEN = 38;

/**
 * Heights are drawn this much taller than they are (as the map mode does, at 1.8), so a 7 m
 * ramp or flyover reads as one on a phone-sized view a couple of hundred metres off.
 */
export const JV_EXAGGERATE = 1.6;

/** The scene with every height (roads, route, camera path, ground) drawn `k` times taller. */
export function exaggerated(jv: JunctionScene, k = JV_EXAGGERATE): JunctionScene {
  if (k === 1) return jv;
  const up = (h: number[]) => h.map((v) => v * k);
  const g = jv.ground;
  return {
    ...jv,
    roads: jv.roads.map((r) => ({ ...r, h: up(r.h) })),
    route: { ...jv.route, h: up(jv.route.h) },
    camera: { ...jv.camera, h: up(jv.camera.h) },
    ground: { level: g.level * k, ...(g.grid ? { grid: { ...g.grid, h: Float32Array.from(g.grid.h, (v) => v * k) } } : {}) },
    ...(jv.splits ? { splits: jv.splits.map((sp) => ({ ...sp, h: sp.h * k })) } : {}),
  };
}

/** The splits of a scene; without road data, the junction's own on the route line. */
export function splitsOf(jv: JunctionScene): SceneSplit[] {
  if (jv.splits?.length) return jv.splits;
  const r = jv.route;
  const i = Math.max(0, r.s.findIndex((v) => v >= 0));
  return r.pts[i] ? [{ s: 0, p: r.pts[i], h: r.h[i] ?? 0, side: 'both', route: true }] : [];
}

type Box = [number, number, number, number];
type PinSpot = 'up' | 'left' | 'right' | 'down';
/**
 * Where a pin's tag goes from its point: above, below or beside it, the stem's length (px) and,
 * above or below, whether the tag leans off to the right (1) or the left (-1) of its stem.
 */
type PinPlace = [PinSpot, number, -1 | 0 | 1];
/** How far a leaning tag reaches back past its stem (px). */
const LEAN_BACK = 10;

/**
 * Where a pin's tag can go, in order: on the side its road leaves to (a road off to the left has
 * its tag on the left, or above or below leaning left), the route's own above or below its point;
 * then the other places, short stems before long ones.
 */
function pinTries(sp: SceneSplit): PinPlace[] {
  const side: 'left' | 'right' | null = sp.route || sp.side === 'both' ? null : sp.side;
  if (!side)
    return [
      ['up', 18, 0],
      ['up', 18, 1],
      ['up', 18, -1],
      ['down', 12, 0],
      ['down', 12, 1],
      ['down', 12, -1],
      ['left', 12, 0],
      ['right', 12, 0],
      ['up', 43, 0],
      ['down', 36, 0],
      ['down', 36, 1],
      ['down', 36, -1],
      ['left', 40, 0],
      ['right', 40, 0],
      ['up', 68, 0],
      ['down', 60, 0],
      ['left', 75, 0],
      ['right', 75, 0],
    ];
  const lean = side === 'left' ? -1 : 1;
  const other = side === 'left' ? 'right' : 'left';
  return [
    [side, 12, 0],
    ['up', 18, lean],
    ['down', 12, lean],
    [side, 40, 0],
    ['up', 18, 0],
    ['down', 12, 0],
    ['up', 43, lean],
    ['down', 36, lean],
    [side, 75, 0],
    [other, 12, 0],
    [other, 40, 0],
    ['up', 68, 0],
    ['down', 60, 0],
    [other, 75, 0],
  ];
}

/** Accumulates triangles per material so the scene is a handful of draw calls. */
class Acc {
  pos: number[] = [];
  tri(a: number[], b: number[], c: number[]) {
    this.pos.push(...a, ...b, ...c);
  }
  quad(a: number[], b: number[], c: number[], d: number[]) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    return g;
  }
}

/** World coordinates: x = east, y = up, z = south. */
const W = (x: number, y: number, h: number) => [x, h, -y];

interface Sample {
  p: XY;
  n: XY;
  h: number;
  w: number;
  lanes: number;
}

class StripSampler {
  cum: number[];
  normals: XY[];
  constructor(readonly st: RoadStrip) {
    this.cum = st.s.map((v) => v - st.s[0]);
    this.normals = rightNormals(st.pts);
  }
  get length() {
    return this.cum[this.cum.length - 1];
  }
  at(d: number): Sample {
    const { p, i, t } = xyAt(this.st.pts, this.cum, d);
    const j = Math.min(i + 1, this.st.pts.length - 1);
    const n0 = this.normals[i];
    const n1 = this.normals[j];
    const nx = lerp(n0[0], n1[0], t);
    const ny = lerp(n0[1], n1[1], t);
    const nl = Math.hypot(nx, ny) || 1;
    return {
      p,
      n: [nx / nl, ny / nl],
      h: lerp(this.st.h[i], this.st.h[j], t),
      w: lerp(this.st.width[i], this.st.width[j], t),
      lanes: lerp(this.st.lanes[i], this.st.lanes[j], t),
    };
  }
}

function offsetPt(s: Sample, off: number, lift: number): number[] {
  return W(s.p[0] + s.n[0] * off, s.p[1] + s.n[1] * off, s.h + lift);
}

/** How far a strip point sits above (+) or below (-) the ground. */
function above(st: RoadStrip, i: number, g: SceneGround | undefined): number {
  return st.h[i] - groundAt(g, st.pts[i][0], st.pts[i][1]);
}

/** Index where a strip disappears into a tunnel portal, or -1. */
function portalIndex(st: RoadStrip, g: SceneGround | undefined): number {
  for (let i = 0; i < st.pts.length; i++) if (st.tunnel[i] && above(st, i, g) < -3.2) return i;
  return -1;
}

function hiddenUnderground(st: RoadStrip, g: SceneGround | undefined): boolean {
  const depth = st.pts.map((_, i) => above(st, i, g));
  return depth.every((d) => d < -3) || (st.role === 'context' && st.tunnel.every(Boolean) && depth.some((d) => d < -1));
}

export class JunctionRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene3 = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.5, 4000);
  private jv: JunctionScene | null = null;
  /** The scene as given (this.jv is it drawn with taller heights). */
  private source: JunctionScene | null = null;
  private palette: JvPalette = DAY;
  private night = false;
  private theme: SignTheme | null = null;
  /** Real distance from the car to the split (metres; negative once past it), as last given. */
  private dist = 300;
  /** The distance as drawn: it glides from one update to the next, as the car icon on the map does. */
  private shown = 300;
  private glide: { from: number; to: number; t0: number; dur: number } | null = null;
  private distAt = 0;
  /** The camera as last placed. */
  private cam: DriverCam | null = null;
  /** The car on the road: the map's car icon, lying in the lanes to be in. */
  private car: THREE.Mesh | null = null;
  private carAxes = { f: new THREE.Vector3(), r: new THREE.Vector3(), u: new THREE.Vector3(), b: new THREE.Vector3() };
  /** The car icon's box on screen (pixels), which the pins keep clear of. */
  private carBox: [number, number, number, number] | null = null;
  private arrowGroup = new THREE.Group();
  private arrowFrom = Infinity;
  private width = 0;
  private height = 0;
  private disposables: { dispose(): void }[] = [];
  private raf = 0;
  private lost = false;
  private arrowMats: THREE.MeshBasicMaterial[] = [];
  private pulseTex: THREE.CanvasTexture | null = null;
  private pulseMat: THREE.MeshBasicMaterial | null = null;
  private loopRaf = 0;
  private loopLast = 0;
  /** HTML labels for nearby roads, places and stops, positioned over the canvas each frame. */
  readonly labelLayer: HTMLDivElement;
  private labelEls: HTMLDivElement[] = [];
  /** Pixels at the top covered by the sign strip; labels stay below it. */
  topInset = 0;
  /**
   * A pin on every split ahead, at the point where the roads part, with the distance to it: the
   * route's own in its colour, the other roads leaving in the other lanes' blue.
   */
  readonly pinLayer: HTMLDivElement;
  private pinEls: HTMLDivElement[] = [];
  /** How a distance to a split is written on its pin (the panel sets it for the units in use). */
  pinLabel: (metres: number) => string = (m) => `${Math.max(10, Math.round(m / 10) * 10)} m`;
  private v3 = new THREE.Vector3();

  constructor(private container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'jv-canvas';
    container.appendChild(this.canvas);
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'jv-labels';
    this.labelLayer.setAttribute('aria-hidden', 'true');
    container.appendChild(this.labelLayer);
    this.pinLayer = document.createElement('div');
    this.pinLayer.className = 'jv-pins';
    this.pinLayer.setAttribute('aria-hidden', 'true');
    container.appendChild(this.pinLayer);
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    } catch (e) {
      console.warn('[junction] WebGL unavailable', e);
      this.renderer = null;
    }
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      if (this.source && this.theme) this.setScene(this.source, this.theme, this.night);
    });
  }

  get available(): boolean {
    return !!this.renderer;
  }

  setScene(jv: JunctionScene, theme: SignTheme, night = false) {
    this.source = jv;
    this.jv = exaggerated(jv);
    this.theme = theme;
    this.night = night;
    this.palette = jvPalette(night);
    this.clear();
    this.build();
    this.arrowFrom = Infinity;
    // A new scene: the next distance places the car straight away, without a glide.
    this.distAt = 0;
    this.glide = null;
    this.requestRender();
    this.startLoop();
  }

  /**
   * Runs while the view is on screen and something moves: the camera gliding along the road
   * between updates, and the impulses along the arrow. Stops by itself when neither does, or when
   * the view is not on screen (closed, or the map mode showing) until it comes back.
   */
  private startLoop() {
    if (this.loopRaf || !this.renderer || !this.jv) return;
    this.loopLast = 0;
    this.loopRaf = requestAnimationFrame(this.loopFrame);
  }

  private loopFrame = (now: number) => {
    this.loopRaf = 0;
    if (!this.jv || this.lost || !this.canvas.isConnected || this.canvas.offsetParent === null) return;
    if (!this.pulseTex && !this.glide) return;
    this.loopRaf = requestAnimationFrame(this.loopFrame);
    // About 30 frames a second while the camera glides (25 for the impulses alone), and nothing
    // while the app is in the background.
    if (document.hidden || now - this.loopLast < (this.glide ? 30 : 40)) return;
    const dt = this.loopLast ? Math.min(0.2, (now - this.loopLast) / 1000) : 0;
    this.loopLast = now;
    if (this.pulseTex) this.pulseTex.offset.y = (this.pulseTex.offset.y - (dt * PULSE_SPEED) / PULSE_PERIOD) % 1;
    this.render();
  };

  /**
   * Real distance from the car to the split in metres (negative once the car is past it). The
   * camera rides along the road with the car: it glides there from where it was over the time
   * since the last update, as the car icon on the map does.
   */
  setDistance(d: number) {
    if (!Number.isFinite(d)) return;
    const now = performance.now();
    const since = now - this.distAt;
    this.distAt = now;
    this.dist = d;
    const from = this.shown;
    if (!motionOk() || since > 3000 || Math.abs(d - from) > 250) {
      this.shown = d;
      this.glide = null;
    } else if (Math.abs(d - from) > 0.05) this.glide = { from, to: d, t0: now, dur: clamp(since * 1.05, 100, 1100) };
    this.requestRender();
    this.startLoop();
  }

  /** Where the car is drawn: metres before the split, within what the scene covers. */
  private carDist(): number {
    return clamp(this.shown, -CAM_FAR, CAM_FAR + 10);
  }

  /** Moves the drawn distance on along its glide. */
  private advance(now: number) {
    const g = this.glide;
    if (!g) return;
    const t = clamp((now - g.t0) / g.dur, 0, 1);
    this.shown = lerp(g.from, g.to, t);
    if (t >= 1) this.glide = null;
  }

  /** Where the camera and the car are, for the checks: the camera's place and aim, the car's distance and its spot in the view. */
  viewState() {
    const cam = this.cam;
    if (!cam) return null;
    const p = W(cam.car.x, cam.car.y, cam.car.h + CAR_LIFT);
    this.v3.set(p[0], p[1], p[2]).project(this.camera);
    return {
      target: Math.round(this.dist * 10) / 10,
      car: Math.round(this.carDist() * 10) / 10,
      back: Math.round(cam.back * 10) / 10,
      height: Math.round(cam.height * 10) / 10,
      yaw: Math.round(cam.yaw * 10) / 10,
      pitch: Math.round(cam.pitch * 10) / 10,
      heading: Math.round(cam.car.heading * 10) / 10,
      hfov: Math.round(cam.hfov * 10) / 10,
      eye: [Math.round(cam.eye.x * 10) / 10, Math.round(cam.eye.y * 10) / 10, Math.round(cam.eye.h * 10) / 10],
      carAt: [Math.round(cam.car.x * 10) / 10, Math.round(cam.car.y * 10) / 10],
      carScreen: [Math.round(((this.v3.x + 1) / 2) * 1000) / 1000, Math.round(((1 - this.v3.y) / 2) * 1000) / 1000],
      gliding: !!this.glide,
    };
  }

  resize() {
    const r = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer?.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  /** Synchronous render, useful for tests and snapshots. */
  render() {
    if (!this.renderer || !this.jv || this.lost) return;
    this.resize();
    this.advance(performance.now());
    this.updateCamera();
    this.renderer.render(this.scene3, this.camera);
    this.updateLabels();
  }

  /** Place labels for nearby roads, places and stops at visible, non-overlapping spots. */
  private updateLabels() {
    const sc = this.jv?.surround;
    let used = 0;
    if (sc) {
      const Wd = this.width;
      const Ht = this.height;
      const placed: [number, number, number, number][] = [];
      const minY = Math.max(this.topInset, Ht * 0.18);
      const camPos = this.camera.position;
      for (const lab of sc.labels) {
        if (used >= 7) break;
        const maxDist = lab.kind === 'place' ? 1300 : lab.kind === 'poi' ? 800 : 650;
        const w = lab.text.length * (lab.kind === 'place' ? 8.6 : 7) + (lab.kind === 'poi' ? 26 : 16);
        const hgt = lab.kind === 'place' ? 22 : 20;
        let best: { x: number; y: number; rect: [number, number, number, number]; score: number } | null = null;
        for (const a of lab.anchors) {
          const wp = W(a.p[0], a.p[1], a.h);
          this.v3.set(wp[0], wp[1], wp[2]);
          if (this.v3.distanceTo(camPos) > maxDist) continue;
          this.v3.project(this.camera);
          if (this.v3.z > 1 || this.v3.z < -1) continue;
          const x = ((this.v3.x + 1) / 2) * Wd;
          const y = ((1 - this.v3.y) / 2) * Ht;
          if (x < w / 2 + 6 || x > Wd - w / 2 - 40 || y < minY + hgt || y > Ht - 44) continue;
          const rect: [number, number, number, number] = [x - w / 2, y - hgt, x + w / 2, y];
          if (placed.some((q) => rect[0] < q[2] + 4 && rect[2] > q[0] - 4 && rect[1] < q[3] + 3 && rect[3] > q[1] - 3)) continue;
          const score = Math.abs(y - Ht * 0.6) + Math.abs(x - Wd * 0.5) * 0.25;
          if (!best || score < best.score) best = { x, y, rect, score };
          if (lab.kind !== 'road') break;
        }
        if (!best) continue;
        let el = this.labelEls[used];
        if (!el) {
          el = document.createElement('div');
          this.labelLayer.appendChild(el);
          this.labelEls.push(el);
        }
        el.className = `jv-label is-${lab.kind}${lab.poi ? ` poi-${lab.poi}` : ''}`;
        el.textContent = lab.text;
        el.style.transform = `translate(${Math.round(best.x)}px, ${Math.round(best.y)}px) translate(-50%, -100%)`;
        el.hidden = false;
        placed.push(best.rect);
        used++;
      }
    }
    for (let i = used; i < this.labelEls.length; i++) this.labelEls[i].hidden = true;
    this.updatePins();
  }

  /** Where each split's tag went last time (by its place along the route), so tags keep their places. */
  private pinSpots = new Map<number, PinPlace>();

  /**
   * The pins over the splits ahead, each with its distance, nearest first: the tags on the side
   * their road leaves to where they can, clear of each other, of the other points and stems, of
   * the car and of the signs. A tag stays where it was while that spot is still clear.
   */
  private updatePins() {
    const jv = this.jv;
    let used = 0;
    if (jv && this.width > 0) {
      const Wd = this.width;
      const Ht = this.height;
      const top = this.topInset;
      const bottom = Ht - Math.max(0, this.bottomInset - 8);
      // Where every split ahead lands in the view first, so no tag covers another split's point.
      const seen: { sp: SceneSplit; ahead: number; x: number; y: number }[] = [];
      for (const sp of splitsOf(jv)) {
        const ahead = sp.s + this.carDist();
        if (ahead < 12 || seen.length >= 5) continue;
        const wp = W(sp.p[0], sp.p[1], sp.h + 0.3);
        this.v3.set(wp[0], wp[1], wp[2]).project(this.camera);
        if (this.v3.z > 1 || this.v3.z < -1) continue;
        const x = ((this.v3.x + 1) / 2) * Wd;
        const y = ((1 - this.v3.y) / 2) * Ht;
        if (x < 10 || x > Wd - 10 || y < top + 14 || y > bottom) continue;
        seen.push({ sp, ahead, x, y });
      }
      const dots: Box[] = seen.map((q) => [q.x - 8, q.y - 8, q.x + 8, q.y + 8]);
      // And nothing over the car.
      if (this.carBox) dots.push(this.carBox);
      // A split within a few metres of the last one with a tag keeps just its point.
      let lastTagged = -Infinity;
      const tagged = seen.map(({ sp }) => {
        const t = sp.s - lastTagged > 28;
        if (t) lastTagged = sp.s;
        return t;
      });
      const compact = (this.container.closest('.jv') as HTMLElement | null)?.dataset.compact === 'true';
      const th = compact ? 18 : 22;
      const hits = (r: Box, q: Box) => r[0] < q[2] + 3 && r[2] > q[0] - 3 && r[1] < q[3] + 2 && r[3] > q[1] - 2;
      const placed: Box[] = [];
      const stems: Box[] = [];
      const spots = new Map<number, PinPlace>();
      for (let k = 0; k < seen.length; k++) {
        if (!tagged[k]) continue;
        const { sp, ahead, x, y } = seen[k];
        const tw = this.pinLabel(ahead).length * (compact ? 6.4 : 7.4) + (compact ? 14 : 18);
        // The tag starts 6 px past the end of its stem, which starts at the point's edge; above or
        // below, it is centred on the stem or leans off to one side of it.
        const rectOf = ([k, st, lean]: PinPlace): Box => {
          const x0 = lean > 0 ? x - LEAN_BACK : lean < 0 ? x + LEAN_BACK - tw : x - tw / 2;
          return k === 'up'
            ? [x0, y - st - 6 - th, x0 + tw, y - st - 6]
            : k === 'down'
              ? [x0, y + st + 6, x0 + tw, y + st + 6 + th]
              : k === 'left'
                ? [x - st - 6 - tw, y - th / 2, x - st - 6, y + th / 2]
                : [x + st + 6, y - th / 2, x + st + 6 + tw, y + th / 2];
        };
        const stemOf = ([k, st]: PinPlace): Box =>
          k === 'up' ? [x - 2, y - st - 6, x + 2, y - 6] : k === 'down' ? [x - 2, y + 6, x + 2, y + st + 6] : k === 'left' ? [x - st - 6, y - 2, x - 6, y + 2] : [x + 6, y - 2, x + st + 6, y + 2];
        // What a spot is in the way of: under the signs or off the view the most, then over another
        // tag, the car, another split's point or another stem.
        const cost = (pl: PinPlace) => {
          const r = rectOf(pl);
          const m = stemOf(pl);
          let c = 0;
          if (r[1] < top) c += 1000 + (top - r[1]) * 10;
          if (r[3] > Ht - 4 || r[0] < 2 || r[2] > Wd - 2) c += 500;
          for (const q of placed) c += (hits(r, q) ? 100 : 0) + (hits(m, q) ? 40 : 0);
          for (const q of stems) if (hits(r, q)) c += 40;
          dots.forEach((q, j) => {
            if (j === k) return;
            const car = j >= seen.length;
            c += (hits(r, q) ? (car ? 80 : 50) : 0) + (hits(m, q) ? (car ? 20 : 40) : 0);
          });
          return c;
        };
        const key = Math.round(sp.s);
        const prev = this.pinSpots.get(key);
        const tries = pinTries(sp);
        let ok: PinPlace = tries[0];
        if (prev && cost(prev) === 0) ok = prev;
        else {
          let best = Infinity;
          for (const t of tries) {
            const c = cost(t);
            if (c < best) [ok, best] = [t, c];
            if (c === 0) break;
          }
        }
        placed.push(rectOf(ok));
        stems.push(stemOf(ok));
        spots.set(key, ok);
      }
      this.pinSpots = spots;
      for (const [k, { sp, ahead, x, y }] of seen.entries()) {
        const [spot, stem, lean] = spots.get(Math.round(sp.s)) ?? pinTries(sp)[0];
        let el = this.pinEls[used];
        if (!el) {
          el = document.createElement('div');
          el.append(document.createElement('span'));
          this.pinLayer.appendChild(el);
          this.pinEls.push(el);
        }
        el.className = `jv-pin ${sp.route ? 'is-route' : 'is-other'} is-${spot}${lean ? (lean > 0 ? ' lean-r' : ' lean-l') : ''}${tagged[k] ? '' : ' is-dot'}`;
        el.dataset.s = String(Math.round(sp.s));
        el.style.setProperty('--pin', sp.route ? this.palette.arrow : this.palette.lanesOther);
        el.style.setProperty('--stem', `${Math.round(stem)}px`);
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        el.firstElementChild!.textContent = tagged[k] ? this.pinLabel(ahead) : '';
        el.hidden = false;
        used++;
      }
    }
    for (let i = used; i < this.pinEls.length; i++) this.pinEls[i].hidden = true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.loopRaf);
    this.loopRaf = 0;
    this.clear();
    this.renderer?.dispose();
    this.canvas.remove();
  }

  /* ------------------------------------------------------------ internals */

  private clear() {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.scene3.clear();
    this.arrowGroup = new THREE.Group();
    this.car = null;
  }

  private mat(color: string, extra: THREE.MeshBasicMaterialParameters = {}) {
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, ...extra });
    this.disposables.push(m);
    return m;
  }

  private addMesh(acc: Acc, material: THREE.Material, order = 0) {
    const g = acc.geometry();
    if (!g) return;
    this.disposables.push(g);
    const mesh = new THREE.Mesh(g, material);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    this.scene3.add(mesh);
  }

  /** Pixels at the bottom covered by the chips (kind, height strip); the junction stays above them. */
  bottomInset = 0;

  /**
   * The driver's view: the camera rides behind the car on the route line and looks along the road
   * ahead (framing.ts), the road ahead between the signs and the chips. The car is drawn where it
   * is, and the arrow starts under it.
   */
  private updateCamera() {
    const jv = this.jv!;
    const d = this.carDist();
    const Ht = Math.max(1, this.height);
    const top = clamp((this.topInset + 4) / Ht, 0.04, 0.55);
    const bottom = clamp(1 - (this.bottomInset + 4) / Ht, top + 0.25, 0.98);
    const cam = driverCamera({ route: jv.route, dist: d, aspect: Math.max(0.3, this.width / Ht), band: [top, bottom] });
    this.cam = cam;
    this.camera.fov = cam.vfov;
    // Nothing right in front of the lens (a flyover's pier by the camera, on a bend): the road at
    // the bottom of the view is further off than this, and so is the car.
    this.camera.near = clamp(cam.back * 0.5, 2, 20);
    this.camera.updateProjectionMatrix();
    this.camera.position.set(...(W(cam.eye.x, cam.eye.y, cam.eye.h) as [number, number, number]));
    this.camera.lookAt(...(W(cam.look.x, cam.look.y, cam.look.h) as [number, number, number]));
    this.placeCar(cam);
    // The haze starts beyond the junction, wherever the camera is.
    const fog = this.scene3.fog as THREE.Fog | null;
    if (fog) {
      fog.near = cam.back + clamp(d, 0, CAM_FAR) + (jv.surround ? 320 : 260);
      fog.far = fog.near + (jv.surround ? 1130 : 890);
    }
    // The arrow starts under the car: rebuilt as the car moves on.
    if (Math.abs(this.arrowFrom - d) > 3) this.buildArrow();
  }

  /**
   * The car icon on the road where the car is, pointing along the road: tipped up towards the
   * camera (front edge raised) as much as it takes to read as well as the car icon on the map
   * from a camera riding low behind it, and the same size on screen however far behind that is.
   */
  private placeCar(cam: DriverCam) {
    const car = this.car;
    if (!car) return;
    const { f, r, u, b } = this.carAxes;
    const hr = cam.car.heading * RAD;
    f.set(Math.sin(hr), cam.car.slope, -Math.cos(hr)).normalize();
    r.set(-f.z, 0, f.x).normalize();
    u.crossVectors(r, f);
    const range = Math.hypot(cam.back, cam.height);
    const size = clamp(CAR_SHARE * 2 * range * Math.tan((cam.hfov * RAD) / 2), CAR_MIN, CAR_MAX);
    const down = Math.atan2(cam.height, cam.back) / RAD;
    const tip = clamp(CAR_SEEN - down, 0, 30) * RAD;
    // Turned about its crosswise axis: the front edge up by `tip`.
    b.copy(f).multiplyScalar(Math.cos(tip)).addScaledVector(u, Math.sin(tip));
    u.multiplyScalar(Math.cos(tip)).addScaledVector(f, -Math.sin(tip));
    f.copy(b);
    b.negate();
    // Raised so its back edge stays on the road.
    const p = W(cam.car.x, cam.car.y, cam.car.h + CAR_LIFT + Math.sin(tip) * size * 0.42);
    car.matrix.makeBasis(r.multiplyScalar(size), u.multiplyScalar(size), b.multiplyScalar(size)).setPosition(p[0], p[1], p[2]);
    car.matrixWorldNeedsUpdate = true;
    // Where it is on screen, so the pins keep clear of it.
    this.v3.set(p[0], p[1], p[2]).project(this.camera);
    const half = (size / (2 * range * Math.tan((cam.hfov * RAD) / 2))) * this.width * 0.5;
    const cx = ((this.v3.x + 1) / 2) * this.width;
    const cy = ((1 - this.v3.y) / 2) * this.height;
    // Seen at about CAR_SEEN degrees, the ring is about 0.6 as tall as it is wide on screen.
    this.carBox = [cx - half * 0.85, cy - half * 0.55, cx + half * 0.85, cy + half * 0.55];
  }

  /** The car: the map's car icon (white ring, the route's colour, the arrow), lying on the road. */
  private addCar() {
    if (typeof document === 'undefined') return;
    const t = themeFor(this.night);
    const tex = new THREE.CanvasTexture(puckCanvas(t.route, t.routeInk));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    // One metre across, scaled as it moves (see placeCar).
    const geo = new THREE.PlaneGeometry(1, 1);
    // Flat on the road, the icon's top pointing ahead (the car's axes are set as it moves).
    geo.rotateX(-Math.PI / 2);
    this.disposables.push(tex, geo);
    const mesh = new THREE.Mesh(
      geo,
      this.mat('#ffffff', { map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16 }),
    );
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 12;
    mesh.frustumCulled = false;
    this.car = mesh;
    this.scene3.add(mesh);
  }

  private build() {
    const jv = this.jv!;
    const P = this.palette;
    const theme = this.theme!;

    // Sky gradient background.
    const sky = document.createElement('canvas');
    sky.width = 2;
    sky.height = 256;
    const sctx = sky.getContext('2d')!;
    const grad = sctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, P.skyTop);
    grad.addColorStop(0.75, P.skyHorizon);
    grad.addColorStop(1, P.skyHorizon);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 2, 256);
    const skyTex = new THREE.CanvasTexture(sky);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(skyTex);
    this.scene3.background = skyTex;
    this.scene3.fog = new THREE.Fog(P.fog, jv.surround ? 320 : 260, jv.surround ? 1450 : 1150);

    // Ground: drawn first and never occludes, so trenches and underpasses stay visible.
    const groundGeo = new THREE.PlaneGeometry(6000, 6000);
    groundGeo.rotateX(-Math.PI / 2);
    this.disposables.push(groundGeo);
    // With the map on the ground, the plain ground beyond it takes the map's land colour.
    const gm = jv.groundMap;
    const groundColor = gm?.land ?? P.ground;
    const ground = new THREE.Mesh(groundGeo, this.mat(groundColor, { depthWrite: false }));
    ground.position.y = jv.ground.level - 0.05;
    ground.renderOrder = -10;
    this.scene3.add(ground);
    if (jv.ground.grid) this.addTerrain(jv.ground, groundColor);
    if (gm) this.addGroundMap(gm, jv);
    this.addHills();

    const asphalt = new Acc();
    const asphaltRoute = new Acc();
    const asphaltMinor = new Acc();
    const marks = new Acc();
    const edges = new Acc();
    const marksDim = new Acc();
    const edgesDim = new Acc();
    const deckRoute = new Acc();
    const rails = new Acc();
    const concrete = new Acc();
    const concreteDark = new Acc();
    const tunnel = new Acc();
    const deck = new Acc();

    const visible = jv.roads.filter((r) => !hiddenUnderground(r, jv.ground));
    // The other carriageway (traffic the other way) is left out: it is not one of the ways ahead.
    const strips = visible.filter((r) => !r.opposite);
    const others = new Acc();
    const merge = jv.kind === 'merge';
    // Flyovers of other roads high over the route, between the camera and the splits, would hide
    // them from where the camera stands: those stretches are drawn see-through.
    const over = overRoute(jv);
    const see = { asphalt: new Acc(), deck: new Acc(), concrete: new Acc(), dark: new Acc(), marks: new Acc(), rails: new Acc() };
    const drawn: RoadStrip[] = [];
    for (const st of strips) {
      if (st.role !== 'context') {
        drawn.push(st);
        continue;
      }
      for (const run of runsBy(st, (i) => over(st.pts[i], st.h[i]))) {
        if (!run.flag) drawn.push(run.strip);
        else if (run.strip.pts.length >= 2) {
          const smp = new StripSampler(run.strip);
          this.ribbonStrip(smp, see.asphalt, (x) => -(x.w / 2 + run.strip.shoulder), (x) => x.w / 2 + run.strip.shoulder, 0);
          this.deckOverlay(smp, see.deck);
          this.markings(smp, see.marks, see.marks);
          if (run.strip.guardrail) this.guardrails(smp, see.rails, []);
          this.structures(smp, see.concrete, see.dark);
        }
      }
    }
    for (const st of drawn) {
      const portal = portalIndex(st, jv.ground);
      const sub = portal >= 0 ? truncate(st, portal + 1) : st;
      if (sub.pts.length < 2) continue;
      const smp = new StripSampler(sub);
      // The route's roads stand out; the roads around are set back.
      const onRoute = st.role === 'approach' || st.role === 'taken';
      const atSplit = st.role !== 'context';
      const target = onRoute ? asphaltRoute : st.cls === 'minor' ? asphaltMinor : asphalt;
      this.ribbonStrip(smp, target, (s) => -(s.w / 2 + sub.shoulder), (s) => s.w / 2 + sub.shoulder, 0);
      if (sub.h.some((_, i) => above(sub, i, jv.ground) > 2)) this.deckOverlay(smp, onRoute ? deckRoute : deck);
      // Every lane at the split in a bright colour (the route's own lanes go over it in theirs):
      // the rest of the approach and the other ways; the road taken is all the route's own,
      // except at a merge, where it is the road joined. On a two-way road, our side only.
      // With more splits soon after, the road taken is the route's own only in the lanes that go
      // on along it: the rest of it is bright too, up to the last of those splits.
      const horizon = jv.laneHorizon ?? 0;
      const own = jv.drivingSide === 'left' ? -1 : 1;
      const lo = (x: Sample) => (st.oneway ? -x.w / 2 : own < 0 ? -x.w / 2 : 0);
      const hi = (x: Sample) => (st.oneway ? x.w / 2 : own < 0 ? 0 : x.w / 2);
      if (atSplit && (st.role !== 'taken' || merge)) this.ribbonStrip(smp, others, lo, hi, 0.008);
      else if (st.role === 'taken' && horizon > 0) this.ribbonStrip(smp, others, lo, hi, 0.008, 0, Math.min(smp.length, horizon - sub.s[0] + 25));
      this.markings(smp, atSplit ? marks : marksDim, atSplit ? edges : edgesDim);
      if (st.guardrail) this.guardrails(smp, rails, strips.filter((o) => o !== st && o.id !== st.id));
      this.structures(smp, concrete, concreteDark);
      if (portal >= 0) this.portal(st, portal, tunnel, concrete);
    }

    this.addMesh(asphaltMinor, this.mat(P.asphaltMinor, { polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 0 }), 0);
    this.addMesh(asphalt, this.mat(P.asphalt, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), 1);
    this.addMesh(asphaltRoute, this.mat(P.asphaltRoute, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 2);
    this.addMesh(deck, this.mat(P.deck, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), 2);
    this.addMesh(deckRoute, this.mat(P.deckRoute, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), 2);
    this.addMesh(others, this.mat(P.lanesOther, { polygonOffset: true, polygonOffsetFactor: -3.2, polygonOffsetUnits: -6.4 }), 2);
    this.yourLanes(strips);
    this.addMesh(marksDim, this.mat(P.markingDim, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 3);
    this.addMesh(edgesDim, this.mat(P.edgeDim, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 3);
    this.addMesh(marks, this.mat(P.marking, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 3);
    this.addMesh(edges, this.mat(theme.edgeLine, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 3);
    this.addMesh(rails, this.mat(P.guardrail), 4);
    this.addMesh(concrete, this.mat(P.concrete), 4);
    this.addMesh(concreteDark, this.mat(P.concreteDark), 4);
    this.addMesh(tunnel, this.mat(P.tunnel), 4);
    // The see-through flyovers last, over everything they would hide.
    const ghost = (color: string, opacity: number) => this.mat(color, { transparent: true, opacity, depthWrite: false });
    this.addMesh(see.asphalt, ghost(P.asphalt, 0.22), 10);
    this.addMesh(see.deck, ghost(P.deck, 0.18), 10);
    this.addMesh(see.concrete, ghost(P.concrete, 0.2), 10);
    this.addMesh(see.dark, ghost(P.concreteDark, 0.2), 10);
    this.addMesh(see.rails, ghost(P.guardrail, 0.25), 10);
    this.addMesh(see.marks, ghost(P.markingDim, 0.25), 11);

    let blocked: ((p: XY) => boolean) | undefined;
    if (jv.surround) {
      const pose = cameraPose(jv, CAM_FAR);
      const built = buildSurroundings(jv.surround, surroundPalette(this.night), jv.seed, { pos: pose.pos, heading: pose.heading }, (x, y) => groundAt(jv.ground, x, y), {
        flat: !gm,
      });
      for (const o of built.objects) this.scene3.add(o);
      this.disposables.push(...built.disposables);
      blocked = built.blocked;
    }
    if (gm) {
      // Trees only where the map is green (parks, woods, grass), not on streets and buildings.
      const c = this.mapOffset(gm, jv);
      const notGreen = (p: XY) => !gm.green([p[0] - c[0], p[1] - c[1]]);
      const before = blocked;
      blocked = before ? (p: XY) => before(p) || notGreen(p) : notGreen;
    }
    this.addTrees(visible, blocked);
    this.addGantry();
    const arrowMat = (color: string, opacity: number) =>
      this.mat(color, {
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -12,
      });
    this.arrowMats = [arrowMat(P.arrowEdge, 0.95), arrowMat(P.arrow, 0.94)];
    // The impulses: a streak pattern scrolled along the arrow's body.
    this.pulseTex = motionOk() ? pulseTexture() : null;
    if (this.pulseTex) {
      this.disposables.push(this.pulseTex);
      this.pulseMat = this.mat(P.pulse, {
        map: this.pulseTex,
        transparent: true,
        vertexColors: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -7,
        polygonOffsetUnits: -14,
      });
    } else this.pulseMat = null;
    this.scene3.add(this.arrowGroup);
    this.addCar();
  }

  private ribbonStrip(
    smp: StripSampler,
    acc: Acc,
    left: (s: Sample) => number,
    right: (s: Sample) => number,
    lift: number,
    from = 0,
    to = smp.length,
    step = 2,
  ) {
    let prev: Sample | null = null;
    for (let d = from; d <= to + 1e-6; d = d >= to ? to + 1 : Math.min(to, d + step)) {
      const s = smp.at(d);
      if (prev) {
        acc.quad(offsetPt(prev, left(prev), lift), offsetPt(prev, right(prev), lift), offsetPt(s, right(s), lift), offsetPt(s, left(s), lift));
      }
      prev = s;
    }
  }

  /** Slightly lighter surface on raised decks so the ramp separates from the road below. */
  private deckOverlay(smp: StripSampler, acc: Acc) {
    const st = smp.st;
    let prev: Sample | null = null;
    const up = (x: Sample) => x.h - this.ground(x.p[0], x.p[1]);
    for (let d = 0; d <= smp.length + 0.01; d += 2) {
      const s = smp.at(Math.min(d, smp.length));
      if (prev && (up(prev) > 1.5 || up(s) > 1.5)) {
        const l = (x: Sample) => -(x.w / 2 + st.shoulder);
        const r = (x: Sample) => x.w / 2 + st.shoulder;
        acc.quad(offsetPt(prev, l(prev), 0.01), offsetPt(prev, r(prev), 0.01), offsetPt(s, r(s), 0.01), offsetPt(s, l(s), 0.01));
      }
      prev = s;
    }
  }

  private markings(smp: StripSampler, marks: Acc, edges: Acc) {
    const st = smp.st;
    const highway = st.cls === 'motorway' || st.cls === 'trunk' || st.cls === 'link';
    const lineW = highway ? 0.2 : 0.15;
    const [dash, gap] = highway ? [8, 12] : st.cls === 'major' ? [4, 6] : [3, 5];
    const L = smp.length;
    const lift = 0.03;
    // Edge lines.
    for (const sgn of [-1, 1]) {
      this.ribbonStrip(smp, edges, (s) => sgn * (s.w / 2) - lineW / 2, (s) => sgn * (s.w / 2) + lineW / 2, lift);
    }
    if (!st.oneway) {
      // Centre line of a two-way road.
      this.ribbonStrip(smp, marks, () => -0.08, () => 0.08, lift);
      return;
    }
    const maxLanes = Math.ceil(Math.max(...st.lanes) - 0.05);
    for (let k = 1; k < maxLanes; k++) {
      const off = (s: Sample) => -s.w / 2 + k * st.laneWidth;
      const period = dash + gap;
      for (let d0 = ((-st.s[0] % period) + period) % period; d0 < L; d0 += period) {
        const d1 = Math.min(L, d0 + dash);
        const mid = smp.at((d0 + d1) / 2);
        if (k >= mid.lanes - 0.15) continue; // lane does not exist here yet
        this.ribbonStrip(smp, marks, (s) => off(s) - 0.075, (s) => off(s) + 0.075, lift, d0, d1, 4);
      }
    }
  }

  private guardrails(smp: StripSampler, rails: Acc, others: RoadStrip[]) {
    const st = smp.st;
    const near = others.filter((o) => o.cls !== 'minor').map((o) => ({ o, box: bbox(o, Math.max(...o.width) / 2 + o.shoulder + 0.2) }));
    for (const sgn of [-1, 1]) {
      let prev: number[][] | null = null;
      for (let d = 0; d <= smp.length; d += 3) {
        const s = smp.at(d);
        const off = sgn * (s.w / 2 + st.shoulder + 0.3);
        const p: XY = [s.p[0] + s.n[0] * off, s.p[1] + s.n[1] * off];
        const blocked = near.some(({ o, box }) => {
          if (p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3]) return false;
          if (o.h.every((v) => Math.abs(v - s.h) > 3)) return false;
          return distToPolyline(p, o.pts) < box[4];
        });
        if (blocked) {
          prev = null;
          continue;
        }
        const bot = W(p[0], p[1], s.h + 0.45);
        const top = W(p[0], p[1], s.h + 0.85);
        if (prev) rails.quad(prev[0], prev[1], top, bot);
        prev = [bot, top];
      }
    }
  }

  /**
   * Raised roads: walled embankment while low, then a viaduct deck on pillars.
   * Sunken roads: retaining walls up to ground level.
   */
  private structures(smp: StripSampler, concrete: Acc, dark: Acc) {
    const st = smp.st;
    const VIADUCT = 4.6;
    const g = (p: XY) => this.ground(p[0], p[1]);
    // With terrain, roads in a shallow cut or on low fill read as on the ground: no walls.
    const hilly = !!this.jv?.ground.grid;
    const RAISED = hilly ? 1.2 : 0.25;
    const SUNKEN = hilly ? -1.2 : -0.6;
    let lastPillar = -Infinity;
    let prev: Sample | null = null;
    for (let d = 0; d <= smp.length + 0.01; d += 2) {
      const s = smp.at(Math.min(d, smp.length));
      if (prev) {
        for (const sgn of [-1, 1]) {
          const offA = sgn * (prev.w / 2 + st.shoulder);
          const offB = sgn * (s.w / 2 + st.shoulder);
          const pA = addN(prev, offA);
          const pB = addN(s, offB);
          const gA = g(pA);
          const gB = g(pB);
          const hi = Math.max(prev.h - gA, s.h - gB);
          if (hi > RAISED) {
            if (hi <= VIADUCT) {
              // Embankment wall from the ground up to the parapet.
              concrete.quad(W(pA[0], pA[1], gA), W(pB[0], pB[1], gB), W(pB[0], pB[1], s.h + 0.9), W(pA[0], pA[1], prev.h + 0.9));
            } else {
              dark.quad(W(pA[0], pA[1], prev.h - 1.4), W(pB[0], pB[1], s.h - 1.4), W(pB[0], pB[1], s.h), W(pA[0], pA[1], prev.h));
              concrete.quad(W(pA[0], pA[1], prev.h), W(pB[0], pB[1], s.h), W(pB[0], pB[1], s.h + 0.9), W(pA[0], pA[1], prev.h + 0.9));
            }
          }
          if (s.h - gB < SUNKEN || prev.h - gA < SUNKEN) {
            // Retaining wall from the road up to just above the ground.
            concrete.quad(W(pA[0], pA[1], prev.h), W(pB[0], pB[1], s.h), W(pB[0], pB[1], gB + 0.35), W(pA[0], pA[1], gA + 0.35));
          }
        }
      }
      if (s.h - g(s.p) > VIADUCT && d - lastPillar > 24) {
        lastPillar = d;
        const offs = s.w > 12 ? [-s.w / 4, s.w / 4] : [0];
        for (const o of offs) this.pillar(s, o, Math.min(2.6, s.w * 0.35), dark, concrete);
      }
      prev = s;
    }
  }

  private pillar(s: Sample, off: number, width: number, dark: Acc, light: Acc) {
    const c: XY = [s.p[0] + s.n[0] * off, s.p[1] + s.n[1] * off];
    const t: XY = [-s.n[1], s.n[0]]; // along road
    const hw = width / 2;
    const hd = 0.6;
    const corners: XY[] = [
      [c[0] - s.n[0] * hw - t[0] * hd, c[1] - s.n[1] * hw - t[1] * hd],
      [c[0] + s.n[0] * hw - t[0] * hd, c[1] + s.n[1] * hw - t[1] * hd],
      [c[0] + s.n[0] * hw + t[0] * hd, c[1] + s.n[1] * hw + t[1] * hd],
      [c[0] - s.n[0] * hw + t[0] * hd, c[1] - s.n[1] * hw + t[1] * hd],
    ];
    const top = s.h - 1.3;
    const foot = this.ground(c[0], c[1]) - 0.3;
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      (i % 2 ? dark : light).quad(W(a[0], a[1], foot), W(b[0], b[1], foot), W(b[0], b[1], top), W(a[0], a[1], top));
    }
  }

  private portal(st: RoadStrip, idx: number, tunnel: Acc, concrete: Acc) {
    const n = rightNormals(st.pts)[idx];
    const p = st.pts[idx];
    const h = st.h[idx];
    const half = st.width[idx] / 2 + st.shoulder + 0.4;
    const clear = 5.2;
    const L: XY = [p[0] - n[0] * half, p[1] - n[1] * half];
    const R: XY = [p[0] + n[0] * half, p[1] + n[1] * half];
    tunnel.quad(W(L[0], L[1], h), W(R[0], R[1], h), W(R[0], R[1], h + clear), W(L[0], L[1], h + clear));
    // Headwall above the opening up to ground level and a bit beyond the sides.
    const top = Math.max(h + clear + 0.6, this.ground(p[0], p[1]) + 0.9);
    const L2: XY = [p[0] - n[0] * (half + 2), p[1] - n[1] * (half + 2)];
    const R2: XY = [p[0] + n[0] * (half + 2), p[1] + n[1] * (half + 2)];
    concrete.quad(W(L2[0], L2[1], h + clear), W(R2[0], R2[1], h + clear), W(R2[0], R2[1], top), W(L2[0], L2[1], top));
    concrete.quad(W(L2[0], L2[1], h), W(L[0], L[1], h), W(L[0], L[1], h + clear), W(L2[0], L2[1], h + clear));
    concrete.quad(W(R[0], R[1], h), W(R2[0], R2[1], h), W(R2[0], R2[1], h + clear), W(R[0], R[1], h + clear));
  }

  /** Ground height at a scene point. */
  private ground(x: number, y: number): number {
    return groundAt(this.jv?.ground, x, y);
  }

  /** Terrain around the junction: a grid lit from the north-west so slopes read without lighting. */
  private addTerrain(g: SceneGround, color: string) {
    const gr = g.grid!;
    const n = gr.n;
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    const base = new THREE.Color(color);
    const c = new THREE.Color();
    const at = (i: number, j: number) => gr.h[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = -gr.half + i * gr.cell;
        const y = -gr.half + j * gr.cell;
        const w = W(x, y, at(i, j) - 0.08);
        pos.set(w, (j * n + i) * 3);
        const dhdx = (at(i + 1, j) - at(i - 1, j)) / (2 * gr.cell);
        const dhdy = (at(i, j + 1) - at(i, j - 1)) / (2 * gr.cell);
        const shade = clamp(1 + 2.2 * (dhdx - dhdy), 0.72, 1.18);
        c.copy(base).multiplyScalar(shade);
        col.set([c.r, c.g, c.b], (j * n + i) * 3);
      }
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    this.disposables.push(geo);
    const mesh = new THREE.Mesh(geo, this.mat('#ffffff', { vertexColors: true, depthWrite: false }));
    mesh.renderOrder = -9.5;
    mesh.frustumCulled = false;
    this.scene3.add(mesh);
  }

  /** Where the map image's centre sits in the scene's local metres. */
  private mapOffset(gm: GroundMap, jv: JunctionScene): XY {
    return new LocalFrame(jv.origin).toXY(gm.center);
  }

  /**
   * The map snapshot draped over the ground (and the terrain, shaded like it), under the roads:
   * streets, land use, water and building footprints around the junction, as on the map.
   */
  private addGroundMap(gm: GroundMap, jv: JunctionScene) {
    const c = this.mapOffset(gm, jv);
    const g = jv.ground;
    const half = gm.half;
    const n = g.grid ? Math.min(121, Math.ceil((2 * half) / Math.max(10, g.grid.cell)) + 1) : 2;
    const pos = new Float32Array(n * n * 3);
    const uv = new Float32Array(n * n * 2);
    const col = new Float32Array(n * n * 3);
    const step = (2 * half) / (n - 1);
    const hAt = (x: number, y: number) => groundAt(g, x, y);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = c[0] - half + i * step;
        const y = c[1] - half + j * step;
        const k = j * n + i;
        pos.set(W(x, y, hAt(x, y) - 0.06), k * 3);
        uv.set([i / (n - 1), j / (n - 1)], k * 2);
        let shade = 1;
        if (g.grid) {
          const e = 8;
          const dhdx = (hAt(x + e, y) - hAt(x - e, y)) / (2 * e);
          const dhdy = (hAt(x, y + e) - hAt(x, y - e)) / (2 * e);
          shade = clamp(1 + 2.2 * (dhdx - dhdy), 0.72, 1.18);
        }
        col.set([shade, shade, shade], k * 3);
      }
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    const tex = new THREE.CanvasTexture(this.mapUnderRoads(gm, jv, c));
    tex.colorSpace = THREE.SRGBColorSpace;
    // The camera looks along the ground at a low angle: without anisotropic filtering the map
    // turns to mush a hundred metres out.
    tex.anisotropy = this.renderer?.capabilities.getMaxAnisotropy() ?? 1;
    this.disposables.push(geo, tex);
    const mesh = new THREE.Mesh(geo, this.mat('#ffffff', { map: tex, vertexColors: true, transparent: true, depthWrite: false }));
    mesh.renderOrder = -9.45;
    mesh.frustumCulled = false;
    this.scene3.add(mesh);
  }

  /**
   * The map image with its own drawing of the scene's roads painted over in the land colour: the
   * 3D roads lie on top, and a map road a little wider or a few metres off would peek out beside
   * them like a second road.
   */
  private mapUnderRoads(gm: GroundMap, jv: JunctionScene, c: XY): HTMLCanvasElement {
    const out = document.createElement('canvas');
    out.width = gm.image.width;
    out.height = gm.image.height;
    const ctx = out.getContext('2d');
    if (!ctx) return gm.image;
    ctx.drawImage(gm.image, 0, 0);
    const k = out.width / (2 * gm.half);
    const px = (p: XY): XY => [(p[0] - c[0] + gm.half) * k, (gm.half - (p[1] - c[1])) * k];
    // Only where the image is drawn, so the faded edges stay faded.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.strokeStyle = gm.land;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of jv.roads) {
      if (hiddenUnderground(st, jv.ground)) continue;
      let w = -1;
      for (let i = 0; i < st.pts.length - 1; i++) {
        const wi = Math.round(((st.width[i] + st.width[i + 1]) / 2 + 2 * st.shoulder + 7) * k);
        if (wi !== w) {
          if (w > 0) ctx.stroke();
          w = wi;
          ctx.lineWidth = wi;
          ctx.beginPath();
          ctx.moveTo(...px(st.pts[i]));
        }
        ctx.lineTo(...px(st.pts[i + 1]));
      }
      if (w > 0) ctx.stroke();
    }
    return out;
  }

  private addHills() {
    const P = this.palette;
    const r = rng(this.jv!.seed ^ 0x9e3779b9);
    const acc = new Acc();
    const R = 1700;
    const seg = 96;
    const heights: number[] = [];
    for (let i = 0; i <= seg; i++) heights.push(i === seg ? heights[0] : 25 + r() * 70 + Math.sin(i * 0.5) * 20);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0 = [Math.sin(a0) * R, Math.cos(a0) * R];
      const p1 = [Math.sin(a1) * R, Math.cos(a1) * R];
      const base = this.jv!.ground.level;
      acc.quad(W(p0[0], p0[1], base - 2), W(p1[0], p1[1], base - 2), W(p1[0], p1[1], base + heights[i + 1]), W(p0[0], p0[1], base + heights[i]));
    }
    const g = acc.geometry()!;
    this.disposables.push(g);
    const m = this.mat(P.hills, { fog: false, depthWrite: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = -9;
    mesh.frustumCulled = false;
    this.scene3.add(mesh);
  }

  private addTrees(strips: RoadStrip[], blocked?: (p: XY) => boolean) {
    const P = this.palette;
    const jv = this.jv!;
    const r = rng(jv.seed);
    const pose = cameraPose(jv, CAM_FAR);
    const hr = (pose.heading * Math.PI) / 180;
    const fwd: XY = [Math.sin(hr), Math.cos(hr)];
    const right: XY = [Math.cos(hr), -Math.sin(hr)];
    const spots: { p: XY; s: number }[] = [];
    const boxes = strips.map((st) => ({ st, box: bbox(st, Math.max(...st.width) / 2 + st.shoulder + 7) }));
    let tries = 0;
    const target = blocked ? 90 : 170;
    while (spots.length < target && tries < 3000) {
      tries++;
      const f = 40 + r() * 760;
      const l = (r() - 0.5) * (120 + f * 1.6);
      const p: XY = [pose.pos[0] + fwd[0] * f + right[0] * l, pose.pos[1] + fwd[1] * f + right[1] * l];
      const clear = boxes.every(
        ({ st, box }) =>
          p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3] || distToPolyline(p, st.pts) > box[4],
      );
      if (clear && !blocked?.(p)) spots.push({ p, s: 0.7 + r() * 0.7 });
    }
    if (!spots.length) return;
    const cone = new THREE.ConeGeometry(2.4, 7, 6);
    cone.translate(0, 5.2, 0);
    const trunk = new THREE.CylinderGeometry(0.35, 0.45, 2.2, 5);
    trunk.translate(0, 1.1, 0);
    this.disposables.push(cone, trunk);
    const crowns = new THREE.InstancedMesh(cone, this.mat('#ffffff'), spots.length);
    const trunks = new THREE.InstancedMesh(trunk, this.mat(P.trunk), spots.length);
    const m = new THREE.Matrix4();
    const c1 = new THREE.Color(P.tree);
    const c2 = new THREE.Color(P.treeAlt);
    spots.forEach((sp, i) => {
      m.makeScale(sp.s, sp.s * (0.85 + r() * 0.4), sp.s);
      const w = W(sp.p[0], sp.p[1], this.ground(sp.p[0], sp.p[1]));
      m.setPosition(w[0], w[1], w[2]);
      crowns.setMatrixAt(i, m);
      trunks.setMatrixAt(i, m);
      crowns.setColorAt(i, r() > 0.5 ? c1 : c2);
    });
    crowns.frustumCulled = false;
    trunks.frustumCulled = false;
    this.scene3.add(crowns, trunks);
  }

  private addGantry() {
    const jv = this.jv!;
    const theme = this.theme!;
    if (!jv.signs.length || jv.kind === 'merge') return;
    const approach = jv.roads.find((r) => r.role === 'approach');
    if (!approach) return;
    const smp = new StripSampler(approach);
    const d = smp.length + GANTRY_S;
    if (d < 0) return;
    const s = smp.at(d);
    const P = this.palette;
    const acc = new Acc();
    const half = s.w / 2 + approach.shoulder + 1.2;
    const beamH = 7.4;
    const post = (off: number) => {
      const c: XY = [s.p[0] + s.n[0] * off, s.p[1] + s.n[1] * off];
      const t: XY = [-s.n[1], s.n[0]];
      const q = 0.25;
      const a: XY = [c[0] - s.n[0] * q - t[0] * q, c[1] - s.n[1] * q - t[1] * q];
      const b: XY = [c[0] + s.n[0] * q - t[0] * q, c[1] + s.n[1] * q - t[1] * q];
      acc.quad(W(a[0], a[1], s.h), W(b[0], b[1], s.h), W(b[0], b[1], s.h + beamH + 0.5), W(a[0], a[1], s.h + beamH + 0.5));
    };
    post(-half);
    post(half);
    const L = offsetPt(s, -half, beamH);
    const R = offsetPt(s, half, beamH);
    acc.quad(L, R, offsetPt(s, half, beamH + 0.45), offsetPt(s, -half, beamH + 0.45));
    this.addMesh(acc, this.mat(P.gantry), 5);

    const lw = approach.laneWidth;
    const signs = [...jv.signs].sort((a, b) => a.order - b.order);
    for (const sign of signs) {
      const panelW = clamp(sign.laneCount * lw * 0.95, 4.6, 9.5);
      const cnv = signCanvas(sign, theme, 512, 1, { arrowLeft: sign.order === 0 && signs.length > 1 ? true : undefined });
      const aspect = cnv.height / cnv.width;
      const panelH = panelW * aspect;
      const tex = new THREE.CanvasTexture(cnv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.disposables.push(tex);
      const geo = new THREE.PlaneGeometry(panelW, panelH);
      this.disposables.push(geo);
      const mesh = new THREE.Mesh(geo, this.mat('#ffffff', { map: tex, side: THREE.FrontSide }));
      const lat = clamp(sign.lateral, -half + panelW / 2, half - panelW / 2);
      const c = offsetPt(s, lat, beamH + 0.45 - panelH / 2 + 0.2);
      mesh.position.set(c[0], c[1] + 0.0, c[2]);
      // Face the oncoming camera.
      const hr = Math.atan2(-s.n[1], s.n[0]);
      mesh.rotation.y = -hr;
      mesh.renderOrder = 6;
      this.scene3.add(mesh);
    }
  }

  /**
   * The lanes that lead the route's way: tinted from well before the split to past it, with an
   * edge line in the route's colour either side, so the lanes to be in stand apart from the ones
   * that go elsewhere (day and night).
   */
  private yourLanes(strips: RoadStrip[]) {
    const jv = this.jv!;
    const P = this.palette;
    const r = jv.route;
    const half = jv.routeHalf;
    if (!half || half.length !== r.pts.length || r.pts.length < 2) return;
    const lane: RoadStrip = {
      id: 'lanes',
      role: 'taken',
      cls: 'link',
      pts: r.pts,
      h: r.h,
      width: half.map((x) => x * 2),
      lanes: half.map(() => 1),
      laneWidth: jv.laneWidth,
      shoulder: 0,
      oneway: true,
      guardrail: false,
      tunnel: r.pts.map(() => false),
      s: r.s,
    };
    const smp = new StripSampler(lane);
    const sOf = (rel: number) => clamp(rel - r.s[0], 0, smp.length);
    // As far as the arrow goes: not into a tunnel the road takes.
    const takenRoad = strips.find((x) => x.role === 'taken');
    const portal = takenRoad ? portalIndex(takenRoad, jv.ground) : -1;
    let endRel = jv.kind === 'merge' ? 150 : Math.max(140, (jv.laneHorizon ?? 0) + 60);
    if (jv.vertical === 'up') endRel = clamp(jv.profile.peak.s + 30, endRel, 265);
    if (portal >= 0 && takenRoad) endRel = Math.min(endRel, takenRoad.s[portal] + 3);
    const from = sOf(-CAM_FAR - 30);
    const to = sOf(endRel);
    if (to - from < 20) return;
    const fill = new Acc();
    const edge = new Acc();
    const inset = 0.12;
    this.ribbonStrip(smp, fill, (x) => -x.w / 2 + inset, (x) => x.w / 2 - inset, 0.012, from, to, 2);
    const ew = 0.3;
    for (const sgn of [-1, 1]) this.ribbonStrip(smp, edge, (x) => sgn * (x.w / 2 - inset) - ew / 2, (x) => sgn * (x.w / 2 - inset) + ew / 2, 0.04, from, to, 2);
    const opts = (f: number) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: f * 2 });
    this.addMesh(fill, this.mat(P.lanes, opts(-3.5)), 2);
    this.addMesh(edge, this.mat(P.laneEdge, opts(-5)), 3);
  }

  private buildArrow() {
    const jv = this.jv!;
    for (const c of [...this.arrowGroup.children]) {
      const m = c as THREE.Mesh;
      m.geometry.dispose();
      this.arrowGroup.remove(c);
    }
    this.arrowFrom = this.carDist();
    const r = jv.route;
    const strip: RoadStrip = {
      id: 'arrow',
      role: 'taken',
      cls: 'link',
      pts: r.pts,
      h: r.h,
      width: r.pts.map(() => jv.arrowWidth),
      lanes: r.pts.map(() => 1),
      laneWidth: jv.arrowWidth,
      shoulder: 0,
      oneway: true,
      guardrail: false,
      tunnel: r.pts.map(() => false),
      s: r.s,
    };
    const smp = new StripSampler(strip);
    const sOf = (rel: number) => clamp(rel - r.s[0], 0, smp.length);
    // From just behind the car, so the arrow runs on from under it.
    const start = sOf(-this.arrowFrom - 12);
    const takenRoad = jv.roads.find((x) => x.role === 'taken');
    const portal = takenRoad ? portalIndex(takenRoad, jv.ground) : -1;
    let endRel = jv.kind === 'merge' ? 150 : Math.max(135, (jv.laneHorizon ?? 0) + 50);
    // Up a ramp: on to the top of the climb, so the arrow is seen going up.
    if (jv.vertical === 'up') endRel = clamp(jv.profile.peak.s + 25, endRel, 260);
    if (portal >= 0 && takenRoad) endRel = Math.min(endRel, takenRoad.s[portal] + 3);
    const end = sOf(endRel);
    if (end - start < 20) return;
    const headLen = Math.max(9, jv.arrowWidth * 2.4);
    const bodyEnd = end - headLen;
    const aw = jv.arrowWidth;
    const lift = 0.35;
    const body = new Acc();
    const outline = new Acc();
    this.ribbonStrip(smp, body, () => -aw / 2, () => aw / 2, lift, start, bodyEnd, 2);
    this.ribbonStrip(smp, outline, () => -aw / 2 - 0.45, () => aw / 2 + 0.45, lift - 0.04, start - 0.6, bodyEnd, 2);
    const base = smp.at(bodyEnd);
    const tip = smp.at(end);
    const hw = aw * 1.15;
    body.tri(offsetPt(base, -hw, lift), offsetPt(base, hw, lift), offsetPt(tip, 0, lift));
    const ohw = hw + 0.9;
    const tipOut = smp.at(Math.min(smp.length, end + 1.2));
    const baseOut = smp.at(Math.max(0, bodyEnd - 0.6));
    outline.tri(offsetPt(baseOut, -ohw, lift - 0.04), offsetPt(baseOut, ohw, lift - 0.04), offsetPt(tipOut, 0, lift - 0.04));
    const mk = (acc: Acc, mat: THREE.Material, order: number) => {
      const g = acc.geometry();
      if (!g) return;
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = order;
      m.frustumCulled = false;
      this.arrowGroup.add(m);
    };
    mk(outline, this.arrowMats[0], 7);
    mk(body, this.arrowMats[1], 8);
    if (this.pulseMat) {
      const g = pulseRibbon(smp, start, bodyEnd, aw * 0.28, lift + 0.03);
      if (g) {
        const m = new THREE.Mesh(g, this.pulseMat);
        m.renderOrder = 9;
        m.frustumCulled = false;
        this.arrowGroup.add(m);
      }
    }
  }
}

/**
 * The map's car icon (PUCK_SVG in mapView.ts) drawn for the 3D view, on a faint shadow: a white
 * ring, a disc in the route's colour and the arrow, pointing up (ahead).
 */
function puckCanvas(core: string, ink: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  if (!g) return c;
  g.scale(160 / 40, 160 / 40);
  const disc = (r: number, fill: string) => {
    g.beginPath();
    g.arc(20, 20, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  disc(19.6, 'rgba(0, 0, 0, 0.16)');
  disc(18.4, 'rgba(0, 0, 0, 0.18)');
  disc(17, '#ffffff');
  disc(14, core);
  g.beginPath();
  g.moveTo(20, 8);
  g.lineTo(28.5, 28);
  g.lineTo(20, 23.5);
  g.lineTo(11.5, 28);
  g.closePath();
  g.fillStyle = ink;
  g.fill();
  return c;
}

/**
 * The ribbon the impulses run on: along the arrow's body between `from` and `to` (metres along
 * the route path), `half` wide each side, with the pattern laid by distance along the route (so a
 * rebuilt arrow does not make it jump) and faded in and out at the ends.
 */
function pulseRibbon(smp: StripSampler, from: number, to: number, half: number, lift: number): THREE.BufferGeometry | null {
  if (to - from < 8) return null;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const s0 = smp.st.s[0];
  let i = 0;
  for (let d = from; d <= to + 1e-6; d = d >= to ? to + 1 : Math.min(to, d + 2)) {
    const s = smp.at(d);
    const a = clamp((d - from) / 18, 0, 1) * clamp((to - d) / 10, 0, 1);
    const v = (s0 + d) / PULSE_PERIOD;
    pos.push(...offsetPt(s, -half, lift), ...offsetPt(s, half, lift));
    uv.push(0, v, 1, v);
    col.push(1, 1, 1, a, 1, 1, 1, a);
    if (i > 0) {
      const b = (i - 1) * 2;
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    i++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}

/**
 * Whether a point of another road is high over the route where the camera looks along it: within
 * 35 m of the route from where the camera starts to past the splits, and well above it.
 */
function overRoute(jv: JunctionScene): (p: XY, h: number) => boolean {
  const r = jv.route;
  const end = Math.max(150, (jv.laneHorizon ?? 0) + 90);
  const samples: { p: XY; h: number }[] = [];
  let last = -Infinity;
  for (let i = 0; i < r.pts.length; i++) {
    if (r.s[i] < -CAM_FAR - 20 || r.s[i] > end || r.s[i] - last < 6) continue;
    last = r.s[i];
    samples.push({ p: r.pts[i], h: r.h[i] });
  }
  const R2 = 35 * 35;
  return (p, h) => {
    for (const q of samples) {
      const dx = q.p[0] - p[0];
      const dy = q.p[1] - p[1];
      if (dx * dx + dy * dy < R2 && h - q.h > 6) return true;
    }
    return false;
  };
}

/** A road cut into runs of points that do (or do not) meet a test; runs share their end points. */
function runsBy(st: RoadStrip, test: (i: number) => boolean): { strip: RoadStrip; flag: boolean }[] {
  const out: { strip: RoadStrip; flag: boolean }[] = [];
  let start = 0;
  let flag = st.pts.length ? test(0) : false;
  const cut = (a: number, b: number): RoadStrip => ({
    ...st,
    pts: st.pts.slice(a, b + 1),
    h: st.h.slice(a, b + 1),
    width: st.width.slice(a, b + 1),
    lanes: st.lanes.slice(a, b + 1),
    tunnel: st.tunnel.slice(a, b + 1),
    s: st.s.slice(a, b + 1),
  });
  for (let i = 1; i < st.pts.length; i++) {
    const f = test(i);
    if (f === flag) continue;
    out.push({ strip: cut(start, i), flag });
    start = i;
    flag = f;
  }
  if (st.pts.length) out.push({ strip: cut(start, st.pts.length - 1), flag });
  return out.length === 1 ? [{ strip: st, flag: out[0].flag }] : out;
}

/** Bounding box [minX, minY, maxX, maxY, pad] expanded by pad. */
function bbox(st: RoadStrip, pad: number): [number, number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of st.pts) {
    x0 = Math.min(x0, p[0]);
    y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]);
    y1 = Math.max(y1, p[1]);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad, pad];
}

function addN(s: Sample, off: number): XY {
  return [s.p[0] + s.n[0] * off, s.p[1] + s.n[1] * off];
}

function truncate(st: RoadStrip, n: number): RoadStrip {
  return {
    ...st,
    pts: st.pts.slice(0, n),
    h: st.h.slice(0, n),
    width: st.width.slice(0, n),
    lanes: st.lanes.slice(0, n),
    tunnel: st.tunnel.slice(0, n),
    s: st.s.slice(0, n),
  };
}
