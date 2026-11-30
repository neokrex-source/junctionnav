/** Tilted close-up of the real map at the junction (the "zoomed map" junction view). */
import { PUCK_SVG } from '../map/mapView';
import { themeFor } from '../theme/palette';
import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { clamp, LocalFrame, smoothstep, type LngLat } from '../geo/geo';
import type { Route } from '../routing/types';
import { formatSplitDistance } from '../routing/instructions';
import type { JunctionCandidate } from './detect';
import type { JunctionScene } from './scene';
import { JunctionLayer3D } from './zoom3d';
import { motionOk } from './pulse';
import { aheadWeight, splitWeight } from './framing';
import { splitsOf } from './render3d';

/**
 * Where the map camera looks for a car `ahead` metres before the splits it aims at, from 300 m
 * out (when the view comes up) in to the split: centred a little before the splits, turned to the
 * way the car goes, closing in as it comes nearer (the car itself comes into view in the last
 * stretch). How far ahead of the car the view is centred, and the zoom.
 */
export function followCamera(ahead: number): { lead: number; zoom: number } {
  return { lead: clamp(0.75 * ahead, 25, 230), zoom: clamp(18.1 - 0.0035 * ahead, 16.9, 18.1) };
}

/**
 * The impulses on the flat route line from the car ahead (three streaks crossing `range` metres
 * in about 2.4 s, each fading in and out), kept off the stretch the 3D ribbon covers (it has its own).
 */
export function zoomPulses(line: Route['line'], s: number, covered: [number, number] | null, t: number): FeatureCollection {
  const left = line.length - s;
  const out: FeatureCollection = { type: 'FeatureCollection', features: [] };
  if (left < 30) return out;
  const range = Math.min(450, left);
  const len = 26;
  const speed = range / 2.4;
  for (let k = 0; k < 3; k++) {
    const d = (t * speed + (k * range) / 3) % range;
    let from = s + d;
    let to = Math.min(line.length, from + len);
    if (covered && from < covered[1] && to > covered[0]) {
      if (from >= covered[0] && to <= covered[1]) continue;
      if (from < covered[0]) to = covered[0];
      else from = covered[1];
    }
    if (to - from < 2) continue;
    const coordinates = line.slice(from, to);
    if (coordinates.length < 2) continue;
    out.features.push({ type: 'Feature', properties: { a: Math.pow(Math.sin((Math.PI * d) / range), 0.7) }, geometry: { type: 'LineString', coordinates } });
  }
  return out;
}

export class ZoomMap {
  private map: maplibregl.Map | null = null;
  private marker: maplibregl.Marker | null = null;
  private data: FeatureCollection = { type: 'FeatureCollection', features: [] };
  private style: string | StyleSpecification;
  /** Flyovers, ramps and underpasses of the current junction, standing up on the map. */
  private layer3d = new JunctionLayer3D();
  private night = false;
  /** For the impulses: the route, the stretch the 3D ribbon covers, and where the car is on it. */
  private route: Route | null = null;
  private covered: [number, number] | null = null;
  private carS: number | null = null;
  private fromS = 0;
  private pulseRaf = 0;
  private pulseLast = 0;
  /** The junction shown, its scene, and a pin on each of its splits with the distance to it. */
  private cand: JunctionCandidate | null = null;
  private scene: JunctionScene | null = null;
  private pins: { marker: maplibregl.Marker; el: HTMLElement; s: number; route: boolean }[] = [];
  /** How a distance to a split is written on its pin. */
  pinLabel: (metres: number) => string = (m) => formatSplitDistance(m);

  constructor(
    private slot: HTMLElement,
    style: string | StyleSpecification,
  ) {
    this.style = style;
  }

  private ensure() {
    if (this.map) return this.map;
    const map = new maplibregl.Map({
      container: this.slot,
      style: this.style,
      interactive: false,
      attributionControl: false,
      center: [0, 0],
      zoom: 16,
      pitch: 58,
      maxPitch: 72,
      fadeDuration: 0,
    });
    map.on('style.load', () => {
      map.addSource('jv-route', { type: 'geojson', data: this.data });
      map.addLayer({
        id: 'jv-route-casing',
        type: 'line',
        source: 'jv-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': themeFor(this.night).junctionCasing, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 26] },
      });
      map.addLayer({
        id: 'jv-route',
        type: 'line',
        source: 'jv-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': themeFor(this.night).junction, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 6, 18, 18] },
      });
      // Impulses running along the route ahead of the car.
      map.addSource('jv-pulse', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'jv-pulse',
        type: 'line',
        source: 'jv-pulse',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-opacity': ['*', 0.9, ['get', 'a']], 'line-blur': 1, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.5, 18, 7] },
      });
      map.addLayer(this.layer3d);
    });
    const el = document.createElement('div');
    el.className = 'puck';
    el.innerHTML = PUCK_SVG;
    this.marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    this.map = map;
    return map;
  }

  setStyle(style: string | StyleSpecification) {
    this.style = style;
    this.map?.setStyle(style);
  }

  /**
   * Shows the junction. With a scene, its roads stand up in 3D (elevated decks, sloping ramps,
   * underpasses) and the route rides on them; the flat route line is then kept away from them.
   */
  show(route: Route, cand: JunctionCandidate, scene: JunctionScene | null = null, night = false) {
    const map = this.ensure();
    const line = route.line;
    const from = Math.max(0, cand.s - 900);
    const to = Math.min(line.length, cand.s + 500);
    const covered: [number, number] | null = scene ? [cand.s + scene.route.s[0] + 6, cand.s + scene.route.s[scene.route.s.length - 1] - 6] : null;
    this.route = route;
    this.covered = covered;
    this.fromS = from;
    this.carS = null;
    const parts = covered
      ? [line.slice(from, Math.max(from, covered[0])), line.slice(Math.min(to, covered[1]), to)].filter((c) => c.length > 1)
      : [line.slice(from, to)];
    this.data = {
      type: 'FeatureCollection',
      features: parts.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })),
    };
    (map.getSource('jv-route') as GeoJSONSource | undefined)?.setData(this.data);
    if (night !== this.night) {
      this.night = night;
      const t = themeFor(night);
      if (map.getLayer('jv-route')) {
        map.setPaintProperty('jv-route', 'line-color', t.junction);
        map.setPaintProperty('jv-route-casing', 'line-color', t.junctionCasing);
      }
    }
    this.layer3d.setScene(scene, night);
    this.startPulse();
    map.resize();
    this.cand = cand;
    this.scene = scene;
    this.placePins(map, cand, scene, night);
    // From where the car is (where the view came up, until the first fix comes in).
    this.follow(this.carS ?? cand.showFromS, false);
  }

  /** A pin on every split of the junction, at the point where the roads part. */
  private placePins(map: maplibregl.Map, cand: JunctionCandidate, scene: JunctionScene | null, night: boolean) {
    for (const p of this.pins) p.marker.remove();
    this.pins = [];
    if (!scene) return;
    const frame = new LocalFrame(scene.origin);
    const t = themeFor(night);
    for (const sp of splitsOf(scene)) {
      const el = document.createElement('div');
      el.className = `jv-pin jv-map-pin ${sp.route ? 'is-route' : 'is-other'} is-up`;
      el.style.setProperty('--pin', sp.route ? t.junction : '#7486e0');
      el.append(document.createElement('span'));
      const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(frame.toLngLat(sp.p[0], sp.p[1])).addTo(map);
      this.pins.push({ marker, el, s: cand.s + sp.s, route: sp.route });
    }
  }

  /**
   * The camera follows the car: the map turned to the way ahead and tilted, the car near the
   * bottom and the splits still ahead in the upper part, closing in on them as the car comes nearer.
   * Each pin says how far its split is; one the car has passed goes.
   */
  private follow(carS: number, animate = true) {
    const map = this.map;
    const cand = this.cand;
    const route = this.route;
    if (!map || !cand || !route) return;
    const line = route.line;
    let sw = 0;
    let acc = 0;
    for (const p of this.pins) {
      const later = p.s > cand.s + 1 ? smoothstep(40, 140, cand.s - carS) : 1;
      const w = splitWeight(p.s - carS, Math.abs(p.s - cand.s) < 1) * aheadWeight(p.s - carS + 30) * later * (p.route ? 1.5 : 1);
      sw += w;
      acc += w * p.s;
    }
    const aimS = sw > 1e-3 ? acc / sw : cand.s;
    const cam = followCamera(Math.max(0, aimS - carS));
    const centerS = clamp(carS + cam.lead, 0, line.length);
    let bearing = line.bearingAt(Math.max(0, carS), Math.max(40, centerS - carS));
    // A ramp up or down is seen a little from the side, so its deck edges, pillars and walls show.
    const sc = this.scene;
    if (sc && Math.abs(sc.profile.peak.h) >= 2.5) bearing += 14 * (Math.sign(sc.signs.find((x) => x.taken)?.lateral ?? 1) || 1);
    const opts = { center: line.pointAt(centerS), bearing, zoom: cam.zoom, pitch: 58 };
    if (animate && motionOk()) map.easeTo({ ...opts, duration: 900, easing: (x) => x });
    else map.jumpTo(opts);
    for (const p of this.pins) {
      const ahead = p.s - carS;
      p.el.hidden = ahead < 12;
      p.el.firstElementChild!.textContent = this.pinLabel(Math.max(0, ahead));
    }
  }

  /** Runs the impulses while the map is on screen (stops by itself when it is not). */
  private startPulse() {
    if (this.pulseRaf || !this.map || !motionOk()) return;
    this.pulseRaf = requestAnimationFrame(this.pulseFrame);
  }

  private pulseFrame = (now: number) => {
    this.pulseRaf = 0;
    const map = this.map;
    if (!map || !this.route || !this.slot.isConnected || this.slot.offsetParent === null) return;
    this.pulseRaf = requestAnimationFrame(this.pulseFrame);
    if (document.hidden || now - this.pulseLast < 40) return;
    this.pulseLast = now;
    const t = now / 1000;
    (map.getSource('jv-pulse') as GeoJSONSource | undefined)?.setData(zoomPulses(this.route.line, this.carS ?? this.fromS, this.covered, t));
    if (this.layer3d.pulse(t)) map.triggerRepaint();
  };

  /** Moves the car (at `s` metres along the route, when known); true when it rides on the 3D route. */
  updatePuck(p: LngLat, heading: number, s?: number): boolean {
    if (!this.map || !this.marker) return false;
    if (s != null) {
      this.carS = s;
      this.follow(s);
    }
    this.startPulse();
    // Near the junction the car rides on the 3D route at its real height.
    if (this.layer3d.active && this.layer3d.setCar(p, heading)) {
      this.marker.remove();
      return true;
    }
    this.marker.setLngLat(p).setRotation(heading);
    if (!this.marker.getElement().isConnected) this.marker.addTo(this.map);
    return false;
  }

  resize() {
    this.map?.resize();
  }
}
