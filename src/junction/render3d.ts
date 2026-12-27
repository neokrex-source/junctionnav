/**
 * Perspective "junction view" renderer. Draws the junction scene from a camera
 * placed on the approach road, looking ahead at the split, with the driving
 * line drawn as a large arrow. Uses unlit materials for an illustration look.
 */
import * as THREE from 'three';
import { clamp, distToPolyline, lerp, LocalFrame, rightNormals, rng, xyAt, type XY } from '../geo/geo';
import type { GroundMap } from './groundMap';
import { cameraPose, groundAt, type JunctionScene, type RoadStrip, type SceneGore, type SceneGround, type SceneSplit } from './scene';
import { signCanvas, signHasText, type SignTheme } from './signs';
import { buildSurroundings, surroundPalette } from './surroundRender';
import { inTheme } from '../theme/tint';
import { motionOk, PULSE_PERIOD, PULSE_SPEED, pulseTexture } from './pulse';
import { aheadWeight, cameraHeight, forkWindow, frameFocus, splitWeight, zoomFor, type FocusPoint } from './framing';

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
  casual: { skyTop: '#7cc4f2', skyHorizon: '#fff3e4', fog: '#fff3e4', arrow: '#f97316', laneEdge: '#fff7ed', lanes: '#9a3412' },
};
const NIGHT_SET: Parameters<typeof inTheme<JvPalette>>[2] = {
  casual: { skyTop: '#0a0f20', skyHorizon: '#2a3462', fog: '#2a3462', laneEdge: '#fdba74', lanes: '#c2410c' },
};

/** The junction view's colours in the current look. */
export function jvPalette(night: boolean): JvPalette {
  return night ? inTheme(NIGHT, true, NIGHT_SET) : inTheme(DAY, false, DAY_SET);
}

/**
 * The camera follows the car: it stands over the car's real position on the approach, from 300 m
 * out (when the view comes up) to this close to the split (metres), and no closer. From here to
 * the split the view holds still on the fork as seen from 100 m (only the distances count down),
 * so it never zooms in so close that the fork itself fills the view.
 */
export const CAM_NEAR = 100;
/** The furthest the camera stands back (the approach is drawn a little further). */
export const CAM_FAR = 320;
/**
 * The gantry stands this far before the split (metres): far enough that, from the camera over the
 * car, its signs sit below the split in the view rather than in front of the ways parting there.
 */
const GANTRY_S = -50;

/**
 * How the camera looks at a scene. Where the route climbs (onto a flyover, or a ramp up to an
 * elevated expressway) it stands lower over the car and the view takes in the whole climb, so
 * the ramp is seen rising ahead instead of lying flat seen from above.
 */
export function climbView(jv: Pick<JunctionScene, 'vertical' | 'profile' | 'kind'>, d = 150): { height: number; to: number } {
  const up = jv.vertical === 'up';
  return { height: cameraHeight(d, up), to: up ? clamp(jv.profile.peak.s + 20, 70, 200) : 70 };
}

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
  /** Real distance from the car to the split (metres). */
  private dist = 300;
  /** What the view frames: the route through the splits and the other ways off it. */
  private focus: (FocusPoint & { s: number; split: number })[] = [];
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
  private pulseRaf = 0;
  private pulseLast = 0;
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
    this.buildFocus();
    this.arrowFrom = Infinity;
    this.requestRender();
    this.startPulse();
  }

  /** Runs the impulses along the arrow while the view is on screen (stops by itself when it is not). */
  private startPulse() {
    if (this.pulseRaf || !this.pulseTex || !this.renderer || !motionOk()) return;
    this.pulseLast = 0;
    this.pulseRaf = requestAnimationFrame(this.pulseFrame);
  }

  private pulseFrame = (now: number) => {
    this.pulseRaf = 0;
    // Not on screen (the view closed, or the map mode showing): stop until the view comes back.
    if (!this.jv || !this.pulseTex || this.lost || !this.canvas.isConnected || this.canvas.offsetParent === null) return;
    this.pulseRaf = requestAnimationFrame(this.pulseFrame);
    // About 25 frames a second, and nothing while the app is in the background.
    if (document.hidden || now - this.pulseLast < 40) return;
    const dt = this.pulseLast ? Math.min(0.2, (now - this.pulseLast) / 1000) : 0;
    this.pulseLast = now;
    this.pulseTex.offset.y = (this.pulseTex.offset.y - (dt * PULSE_SPEED) / PULSE_PERIOD) % 1;
    this.render();
  };

  /** Real distance from the car to the split in metres: the camera stands over the car. */
  setDistance(d: number) {
    const nd = Math.max(0, d);
    this.startPulse();
    if (Math.abs(nd - this.dist) < 0.25 && this.arrowFrom !== Infinity) return;
    this.dist = nd;
    this.requestRender();
  }

  /** Where the camera stands: the car's distance before the split, within what the scene covers. */
  private camDist(): number {
    const c = this.jv?.camera;
    const len = c ? c.s[c.s.length - 1] - c.s[0] : CAM_FAR;
    return clamp(this.dist, CAM_NEAR, Math.max(CAM_NEAR, Math.min(CAM_FAR, len - 5)));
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

  /** The pins over the splits ahead, nearest first, lifted clear of each other and of the signs. */
  private updatePins() {
    const jv = this.jv;
    let used = 0;
    if (jv && this.width > 0) {
      const Wd = this.width;
      const Ht = this.height;
      const top = this.topInset;
      const bottom = Ht - Math.max(0, this.bottomInset - 8);
      const placed: [number, number, number, number][] = [];
      let lastTagged = -Infinity;
      // Where every split ahead lands in the view first, so no tag covers another split's point.
      const seen: { sp: SceneSplit; ahead: number; x: number; y: number }[] = [];
      for (const sp of splitsOf(jv)) {
        const ahead = sp.s + this.dist;
        if (ahead < 12 || seen.length >= 5) continue;
        const wp = W(sp.p[0], sp.p[1], sp.h + 0.3);
        this.v3.set(wp[0], wp[1], wp[2]).project(this.camera);
        if (this.v3.z > 1 || this.v3.z < -1) continue;
        const x = ((this.v3.x + 1) / 2) * Wd;
        const y = ((1 - this.v3.y) / 2) * Ht;
        if (x < 10 || x > Wd - 10 || y < top + 14 || y > bottom) continue;
        seen.push({ sp, ahead, x, y });
      }
      const dots: [number, number, number, number][] = seen.map((q) => [q.x - 8, q.y - 8, q.x + 8, q.y + 8]);
      for (const [k, { sp, ahead, x, y }] of seen.entries()) {
        // A split within a few metres of the last one tagged keeps just its point.
        const tagged = sp.s - lastTagged > 28;
        const label = tagged ? this.pinLabel(ahead) : '';
        const compact = (this.container.closest('.jv') as HTMLElement | null)?.dataset.compact === 'true';
        const tw = label.length * (compact ? 6.4 : 7.4) + (compact ? 14 : 18);
        const th = compact ? 18 : 22;
        // Above the point, beside it, higher or below it: wherever the tag is clear of the others
        // and of the signs. The junction's own split keeps its tag beside it first: above it the
        // ways are parting, which is what the view is for.
        type Spot = 'up' | 'left' | 'right' | 'down';
        let stem = 18;
        let spot: Spot = 'up';
        if (tagged) {
          const routeSide: Spot = sp.side === 'left' ? 'right' : 'left';
          const tries: [Spot, number][] =
            sp.s === 0
              ? [
                  [routeSide, 12],
                  [routeSide === 'left' ? 'right' : 'left', 12],
                  ['down', 16],
                  ['up', 18],
                  ['up', 43],
                  ['down', 41],
                  ['up', 68],
                ]
              : [
                  ['up', 18],
                  ['left', 12],
                  ['right', 12],
                  ['up', 43],
                  ['down', 16],
                  ['down', 41],
                  ['up', 68],
                ];
          const rectOf = (k: Spot, st: number): [number, number, number, number] =>
            k === 'up'
              ? [x - tw / 2, y - st - th, x + tw / 2, y - st]
              : k === 'down'
                ? [x - tw / 2, y + st, x + tw / 2, y + st + th]
                : k === 'left'
                  ? [x - st - tw, y - th / 2, x - st, y + th / 2]
                  : [x + st, y - th / 2, x + st + tw, y + th / 2];
          const hits = (r: [number, number, number, number], q: [number, number, number, number]) => r[0] < q[2] + 3 && r[2] > q[0] - 3 && r[1] < q[3] + 2 && r[3] > q[1] - 2;
          const fits = (r: [number, number, number, number]) =>
            r[1] >= top && r[3] <= Ht - 4 && r[0] >= 2 && r[2] <= Wd - 2 && !placed.some((q) => hits(r, q)) && !dots.some((q, j) => j !== k && hits(r, q));
          const ok = tries.find(([k, st]) => fits(rectOf(k, st))) ?? (['up', 18] as [Spot, number]);
          [spot, stem] = ok;
          placed.push(rectOf(spot, stem));
          lastTagged = sp.s;
        }
        let el = this.pinEls[used];
        if (!el) {
          el = document.createElement('div');
          el.append(document.createElement('span'));
          this.pinLayer.appendChild(el);
          this.pinEls.push(el);
        }
        el.className = `jv-pin ${sp.route ? 'is-route' : 'is-other'} is-${spot}${tagged ? '' : ' is-dot'}`;
        el.dataset.s = String(Math.round(sp.s));
        el.style.setProperty('--pin', sp.route ? this.palette.arrow : this.palette.lanesOther);
        el.style.setProperty('--stem', `${Math.round(stem)}px`);
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        el.firstElementChild!.textContent = label;
        el.hidden = false;
        used++;
      }
    }
    for (let i = used; i < this.pinEls.length; i++) this.pinEls[i].hidden = true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.pulseRaf);
    this.pulseRaf = 0;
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
   * The camera stands over the car, at its real distance before the split, raised above the road,
   * and frames the ways off the split (see framing.ts): the split low in the band between the
   * signs and the chips, the ways rising from it and spreading across the view.
   */
  private updateCamera() {
    const jv = this.jv!;
    const d = this.camDist();
    const pose = cameraPose(jv, d);
    // Over the lanes to be in, so the route runs up the middle of the view.
    const rc = jv.route.s.map((v) => v - jv.route.s[0]);
    const routeAt = xyAt(jv.route.pts, rc, clamp(-d - jv.route.s[0], 0, rc[rc.length - 1])).p;
    const cx = lerp(pose.pos[0], routeAt[0], 0.6);
    const cy = lerp(pose.pos[1], routeAt[1], 0.6);
    const v = climbView(jv, d);
    const ch = pose.h + v.height;
    const Ht = Math.max(1, this.height);
    const top = clamp((this.topInset + 6) / Ht, 0.08, 0.45);
    const bottom = clamp(1 - (this.bottomInset + 6) / Ht, top + 0.25, 0.95);
    const f = frameFocus({
      x: cx,
      y: cy,
      h: ch,
      heading: pose.heading,
      points: this.focus.map((p) => ({
        x: p.x,
        y: p.y,
        h: p.h,
        w: p.w * aheadWeight(p.s + d) * splitWeight(p.split + d, p.split === 0),
        v: p.split === 0 && p.v !== false,
      })),
      aspect: Math.max(0.3, this.width / Ht),
      band: [top, bottom],
      hfovMin: 9,
      hfovMax: 72,
      hfov: zoomFor(d),
      aim: this.splitPoint(),
    });
    this.camera.fov = f.vfov;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(...(W(cx, cy, ch) as [number, number, number]));
    const yr = (f.yaw * Math.PI) / 180;
    const pr = (f.pitch * Math.PI) / 180;
    const look = 100;
    this.camera.lookAt(...(W(cx + Math.sin(yr) * Math.cos(pr) * look, cy + Math.cos(yr) * Math.cos(pr) * look, ch - Math.sin(pr) * look) as [number, number, number]));
    // The haze starts beyond the junction, wherever the camera is.
    const fog = this.scene3.fog as THREE.Fog | null;
    if (fog) {
      fog.near = d + (jv.surround ? 320 : 260);
      fog.far = d + (jv.surround ? 1450 : 1150);
    }
    // Rebuild the arrow when the camera has moved enough.
    if (Math.abs(this.arrowFrom - d) > 4) this.buildArrow();
  }

  /**
   * What the view frames: the route through the split at the edges of the lanes to be in, from a
   * little before it to where the ways off it have clearly parted (up a climb, to its top; on to
   * a split soon after it), every way off it as far, the other splits'
   * ways for their first stretch, and the gantry. Each point carries its distance along the
   * route, so points the car has reached drop out of the frame.
   */
  private buildFocus() {
    const jv = this.jv!;
    const out: (FocusPoint & { s: number; split: number })[] = [];
    const r = jv.route;
    const half = jv.routeHalf;
    // Up a climb, to its top; otherwise until the ways off the split have clearly parted.
    const win = forkWindow(jv);
    const to = Math.max(climbView(jv).to, win);
    const splits = splitsOf(jv).filter((sp) => sp.s <= Math.max(0, jv.laneHorizon ?? 0) + 1);
    // A split soon after the junction's own (an exit off the road taken): the frame runs on along
    // the route to it, so the run of forks shows together (the camera stops 100 m before the
    // junction's own split, so this never makes the view zoom out at the end).
    const next = splits.filter((sp) => sp.s > 20 && sp.s <= 200).sort((a, b) => a.s - b.s)[0];
    const runTo = next ? Math.max(to, next.s + 35) : to;
    // Around every split: from a little before it to past it (up a climb, to its top). Each point
    // counts as much as its split does.
    const owner = (s: number): number | null => {
      if (s >= -40 && s <= runTo) return 0;
      let best: number | null = null;
      for (const sp of splits) if (s >= sp.s - 40 && s <= sp.s + 70 && (best == null || Math.abs(s - sp.s) < Math.abs(s - best))) best = sp.s;
      return best;
    };
    for (let i = 0; i < r.pts.length; i++) {
      const s = r.s[i];
      const split = owner(s);
      if (split == null || (i % 3 !== 0 && i !== r.pts.length - 1)) continue;
      const n = i + 1 < r.pts.length ? [r.pts[i + 1][1] - r.pts[i][1], -(r.pts[i + 1][0] - r.pts[i][0])] : [r.pts[i][1] - r.pts[i - 1][1], -(r.pts[i][0] - r.pts[i - 1][0])];
      const nl = Math.hypot(n[0], n[1]) || 1;
      const hw = (half?.[i] ?? jv.arrowWidth) + 1;
      // Before the split only its last stretch needs to fit up and down: the rest of the road the
      // car is on may run under the chips.
      const v = split !== 0 || s >= -15;
      for (const sg of [-1, 1]) out.push({ x: r.pts[i][0] + (sg * hw * n[0]) / nl, y: r.pts[i][1] + (sg * hw * n[1]) / nl, h: r.h[i], w: 1, s, split, v });
    }
    // The split itself, wherever the points above fall either side of it.
    {
      const rc = r.s.map((v) => v - r.s[0]);
      const at = xyAt(r.pts, rc, clamp(-r.s[0], 0, rc[rc.length - 1]));
      const j = Math.min(at.i + 1, r.pts.length - 1);
      const dx = r.pts[j][0] - r.pts[at.i][0];
      const dy = r.pts[j][1] - r.pts[at.i][1];
      const nl = Math.hypot(dx, dy) || 1;
      const hw = (half?.[at.i] ?? jv.arrowWidth) + 1;
      const hh = lerp(r.h[at.i] ?? 0, r.h[j] ?? 0, at.t);
      for (const sg of [-1, 1]) out.push({ x: at.p[0] + (sg * hw * dy) / nl, y: at.p[1] - (sg * hw * dx) / nl, h: hh, w: 1, s: 0, split: 0 });
    }
    // The other ways, as far as the route's (their s is along the route from the split): the
    // junction's own up to the window, the rest of the splits' for their first stretch.
    for (const st of jv.roads) {
      if (st.role !== 'branch' && st.role !== 'incoming') continue;
      const s0 = st.s[0];
      const ownSplit = st.role === 'incoming' || Math.abs(s0) < 25;
      const reach = ownSplit ? (st.role === 'incoming' ? 70 : win) : 70;
      const sm = new StripSampler(st);
      for (let i = 0; i < st.pts.length; i += 3) {
        const along = st.role === 'incoming' ? st.s[st.s.length - 1] - st.s[i] : st.s[i] - s0;
        if (along > reach) continue;
        // Both edges of the road, so its width is in the frame too. A road coming in counts up and
        // down for its last stretch only: further back it runs beside the car, under the view.
        const at = sm.at(sm.cum[i]);
        const hw = at.w / 2 + 1;
        const v = st.role !== 'incoming' || along <= 30;
        for (const sg of [-1, 1]) out.push({ x: at.p[0] + sg * hw * at.n[0], y: at.p[1] + sg * hw * at.n[1], h: st.h[i], w: 1, s: st.s[i], split: st.role === 'incoming' ? 0 : s0, v });
      }
    }
    // The gantry over the approach, before the split: in the view across, but it need not fit up
    // and down (the signs show over the view).
    const approach = jv.roads.find((x) => x.role === 'approach');
    if (approach && jv.signs.some(signHasText) && jv.kind !== 'merge') {
      const smp = new StripSampler(approach);
      if (smp.length + GANTRY_S >= 0) {
        const sm = smp.at(smp.length + GANTRY_S);
        out.push({ x: sm.p[0], y: sm.p[1], h: sm.h + 8.5, w: 1, s: GANTRY_S, split: 0, v: false });
      }
    }
    this.focus = out;
  }

  /** The junction's own split on the route: whatever else is in the frame, it stays in it. */
  private splitPoint(): { x: number; y: number; h: number } {
    const r = this.jv!.route;
    const rc = r.s.map((v) => v - r.s[0]);
    const at = xyAt(r.pts, rc, clamp(-r.s[0], 0, rc[rc.length - 1]));
    const j = Math.min(at.i + 1, r.pts.length - 1);
    return { x: at.p[0], y: at.p[1], h: lerp(r.h[at.i] ?? 0, r.h[j] ?? 0, at.t) };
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
      // the rest of the approach and the other ways; the road taken is all the route's own.
      // On a two-way road, our side only.
      // With more splits soon after, the road taken is the route's own only in the lanes that go
      // on along it: the rest of it is bright too, up to the last of those splits.
      const horizon = jv.laneHorizon ?? 0;
      const own = jv.drivingSide === 'left' ? -1 : 1;
      const lo = (x: Sample) => (st.oneway ? -x.w / 2 : own < 0 ? -x.w / 2 : 0);
      const hi = (x: Sample) => (st.oneway ? x.w / 2 : own < 0 ? 0 : x.w / 2);
      // At a merge there is no way to choose: the road joined (and the traffic coming in on it)
      // keeps its plain surface, so the ramp in the route's colour is seen joining another road
      // rather than as lanes of one wide road. Roads leaving before it are still ways off.
      if (merge && st.role !== 'branch') {
        // (plain)
      } else if (atSplit && st.role !== 'taken') this.ribbonStrip(smp, others, lo, hi, 0.008);
      else if (st.role === 'taken' && horizon > 0) this.ribbonStrip(smp, others, lo, hi, 0.008, 0, Math.min(smp.length, horizon - sub.s[0] + 25));
      this.markings(smp, atSplit ? marks : marksDim, atSplit ? edges : edgesDim);
      if (st.guardrail) this.guardrails(smp, rails, strips.filter((o) => o !== st && o.id !== st.id));
      this.structures(smp, concrete, concreteDark);
      if (portal >= 0) this.portal(st, portal, tunnel, concrete);
    }

    // The painted gores at the noses, where the roads part or come together.
    for (const g of jv.gores ?? []) this.gore(g, asphalt, marks);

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

  /**
   * A painted gore: road surface in the wedge between two roads from the nose, white stripes
   * across it slanting back to the nose, so the place where they part (or join) reads at a glance.
   */
  private gore(g: SceneGore, fill: Acc, marks: Acc) {
    const n = g.main.length;
    if (n < 2) return;
    const at = (arr: XY[], d: number): number[] => {
      const t = clamp(d / 2, 0, n - 1);
      const i = Math.min(Math.floor(t), n - 2);
      const f = t - i;
      const hh = lerp(g.h[i], g.h[i + 1], f);
      return W(lerp(arr[i][0], arr[i + 1][0], f), lerp(arr[i][1], arr[i + 1][1], f), hh);
    };
    const lift = (v: number[], k: number) => [v[0], v[1] + k, v[2]];
    for (let i = 0; i + 1 < n; i++) {
      fill.quad(lift(W(g.main[i][0], g.main[i][1], g.h[i]), 0.005), lift(W(g.other[i][0], g.other[i][1], g.h[i]), 0.005), lift(W(g.other[i + 1][0], g.other[i + 1][1], g.h[i + 1]), 0.005), lift(W(g.main[i + 1][0], g.main[i + 1][1], g.h[i + 1]), 0.005));
    }
    const len = (n - 1) * 2;
    // The two edges in solid white, and the stripes every 3 m.
    for (const e of [g.main, g.other]) {
      for (let i = 0; i + 1 < n; i++) {
        const a = W(e[i][0], e[i][1], g.h[i] + 0.035);
        const b = W(e[i + 1][0], e[i + 1][1], g.h[i + 1] + 0.035);
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const l = Math.hypot(dx, dz) || 1;
        const ox = (-dz / l) * 0.12;
        const oz = (dx / l) * 0.12;
        marks.quad([a[0] - ox, a[1], a[2] - oz], [a[0] + ox, a[1], a[2] + oz], [b[0] + ox, b[1], b[2] + oz], [b[0] - ox, b[1], b[2] - oz]);
      }
    }
    for (let d = 4; d + 0.6 <= len; d += 3) {
      const back = Math.max(0, d - 2.6);
      marks.quad(lift(at(g.main, d), 0.035), lift(at(g.main, d + 0.6), 0.035), lift(at(g.other, back + 0.6), 0.035), lift(at(g.other, back), 0.035));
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
    // Panels only for signs with something on them, and no gantry when none has.
    const signs = jv.signs.filter(signHasText).sort((a, b) => a.order - b.order);
    if (!signs.length || jv.kind === 'merge') return;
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
    this.arrowFrom = this.camDist();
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
    const start = sOf(-this.arrowFrom + 16);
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
