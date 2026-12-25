/**
 * Map tiles for the demo pack used by the browser checks: a PMTiles archive of zoom-15 Protomaps
 * tiles over the demo network with land, rows of buildings (heights from 6 to 42 m), a park, a
 * petrol station and a town label, so the 3D junction views can be drawn from the pack alone.
 */
import { zxyToTileId } from 'pmtiles';
import vtpbf from 'vt-pbf';
import type { LngLat } from '../src/geo/geo';

const Z = 15;
const EXT = 4096;
const n = 2 ** Z;
const fx = (lon: number) => ((lon + 180) / 360) * n;
const fy = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
};

type Feat = { type: number; properties: Record<string, unknown>; geom: { x: number; y: number }[][] };

function encode(layers: Record<string, Feat[]>): Uint8Array {
  const L: Record<string, unknown> = {};
  for (const [name, feats] of Object.entries(layers))
    if (feats.length) L[name] = { name, version: 2, extent: EXT, length: feats.length, feature: (i: number) => ({ type: feats[i].type, properties: feats[i].properties, loadGeometry: () => feats[i].geom }) };
  return new Uint8Array(vtpbf.fromVectorTileJs({ layers: L }));
}

function varints(out: number[], v: number) {
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
}

/** A PMTiles v3 archive (no compression, one root directory) of the given tiles. */
export function pmtilesOf(tiles: { z: number; x: number; y: number; data: Uint8Array }[], bbox: [number, number, number, number]): Uint8Array {
  const entries = tiles.map((t) => ({ id: zxyToTileId(t.z, t.x, t.y), data: t.data })).sort((a, b) => a.id - b.id);
  const dir: number[] = [];
  varints(dir, entries.length);
  let last = 0;
  for (const e of entries) {
    varints(dir, e.id - last);
    last = e.id;
  }
  for (let i = 0; i < entries.length; i++) varints(dir, 1);
  for (const e of entries) varints(dir, e.data.length);
  for (let i = 0; i < entries.length; i++) varints(dir, i === 0 ? 1 : 0);
  const root = Uint8Array.from(dir);
  const meta = new TextEncoder().encode(JSON.stringify({ vector_layers: [{ id: 'buildings' }, { id: 'landuse' }, { id: 'earth' }, { id: 'pois' }, { id: 'places' }] }));
  const dataLen = entries.reduce((s, e) => s + e.data.length, 0);
  const h = new DataView(new ArrayBuffer(127));
  const head = new Uint8Array(h.buffer);
  head.set(new TextEncoder().encode('PMTiles'), 0);
  h.setUint8(7, 3);
  const u64 = (at: number, v: number) => h.setBigUint64(at, BigInt(v), true);
  u64(8, 127);
  u64(16, root.length);
  u64(24, 127 + root.length);
  u64(32, meta.length);
  u64(40, 127 + root.length + meta.length);
  u64(48, 0);
  u64(56, 127 + root.length + meta.length);
  u64(64, dataLen);
  u64(72, entries.length);
  u64(80, entries.length);
  u64(88, entries.length);
  h.setUint8(96, 1); // clustered
  h.setUint8(97, 1); // internal compression: none
  h.setUint8(98, 1); // tile compression: none
  h.setUint8(99, 1); // vector tiles
  h.setUint8(100, 0);
  h.setUint8(101, Z);
  h.setInt32(102, Math.round(bbox[0] * 1e7), true);
  h.setInt32(106, Math.round(bbox[1] * 1e7), true);
  h.setInt32(110, Math.round(bbox[2] * 1e7), true);
  h.setInt32(114, Math.round(bbox[3] * 1e7), true);
  h.setUint8(118, Z);
  h.setInt32(119, Math.round(((bbox[0] + bbox[2]) / 2) * 1e7), true);
  h.setInt32(123, Math.round(((bbox[1] + bbox[3]) / 2) * 1e7), true);
  const out = new Uint8Array(127 + root.length + meta.length + dataLen);
  out.set(head, 0);
  out.set(root, 127);
  out.set(meta, 127 + root.length);
  let off = 127 + root.length + meta.length;
  for (const e of entries) {
    out.set(e.data, off);
    off += e.data.length;
  }
  return out;
}

/** The demo pack's tiles: everything within `pad` metres of the demo network's bounds, buildings 40 m clear of its roads. */
export function demoTiles(bounds: [LngLat, LngLat], start: LngLat, roads: LngLat[][] = [], pad = 800): Uint8Array {
  const cos = Math.cos((bounds[0][1] * Math.PI) / 180);
  /** Metres from a point to the nearest road (buildings stand back from them, as real ones do). */
  const xy = (p: LngLat): [number, number] => [(p[0] - start[0]) * 111_320 * cos, (p[1] - start[1]) * 110_574];
  const segs = roads.flatMap((r) => r.slice(1).map((p, i) => [xy(r[i]), xy(p)] as const));
  const toRoad = (p: LngLat) => {
    const [x, y] = xy(p);
    let best = Infinity;
    for (const [a, b] of segs) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
    }
    return best;
  };
  const dLon = pad / (111_320 * cos);
  const dLat = pad / 110_574;
  const box: [number, number, number, number] = [bounds[0][0] - dLon, bounds[0][1] - dLat, bounds[1][0] + dLon, bounds[1][1] + dLat];
  const tiles: { z: number; x: number; y: number; data: Uint8Array }[] = [];
  /** A square of side s metres at lon/lat c, in tile (x, y) units, wound as an outer ring. */
  const sq = (x: number, y: number, c: LngLat, s: number) => {
    const hx = s / 2 / (111_320 * cos);
    const hy = s / 2 / 110_574;
    const p = (lon: number, lat: number) => ({ x: Math.round((fx(lon) - x) * EXT), y: Math.round((fy(lat) - y) * EXT) });
    return [p(c[0] - hx, c[1] + hy), p(c[0] + hx, c[1] + hy), p(c[0] + hx, c[1] - hy), p(c[0] - hx, c[1] - hy), p(c[0] - hx, c[1] + hy)];
  };
  const inTile = (x: number, y: number, c: LngLat) => Math.floor(fx(c[0])) === x && Math.floor(fy(c[1])) === y;
  // Buildings every 55 m, 24 m across, in rows (the 3D view drops any that sit on a road).
  const step = 55;
  const sLon = step / (111_320 * cos);
  const sLat = step / 110_574;
  const centres: { c: LngLat; h: number }[] = [];
  let k = 0;
  for (let lat = box[1]; lat <= box[3]; lat += sLat)
    for (let lon = box[0]; lon <= box[2]; lon += sLon, k++) {
      // Every fifth one left out, so the rows read as streets, and the heights vary.
      if (k % 5 === 2 || toRoad([lon, lat]) < 40) continue;
      centres.push({ c: [lon, lat], h: 6 + ((k * 7919) % 37) });
    }
  const park: LngLat = [start[0] + 260 / (111_320 * cos), start[1] + 380 / 110_574];
  const fuel: LngLat = [start[0] + 120 / (111_320 * cos), start[1] + 200 / 110_574];
  const town: LngLat = [start[0] - 200 / (111_320 * cos), start[1] + 500 / 110_574];
  for (let x = Math.floor(fx(box[0])); x <= Math.floor(fx(box[2])); x++)
    for (let y = Math.floor(fy(box[3])); y <= Math.floor(fy(box[1])); y++) {
      const buildings = centres.filter((b) => inTile(x, y, b.c)).map((b) => ({ type: 3, properties: { kind: 'building', height: b.h }, geom: [sq(x, y, b.c, 24)] }));
      const earth = [{ type: 3, properties: { kind: 'earth' }, geom: [[{ x: -64, y: -64 }, { x: EXT + 64, y: -64 }, { x: EXT + 64, y: EXT + 64 }, { x: -64, y: EXT + 64 }, { x: -64, y: -64 }]] }];
      const landuse = inTile(x, y, park) ? [{ type: 3, properties: { kind: 'park' }, geom: [sq(x, y, park, 220)] }] : [];
      const pt = (c: LngLat) => [[{ x: Math.round((fx(c[0]) - x) * EXT), y: Math.round((fy(c[1]) - y) * EXT) }]];
      const pois = inTile(x, y, fuel) ? [{ type: 1, properties: { kind: 'fuel', name: 'Petronas Demo' }, geom: pt(fuel) }] : [];
      const places = inTile(x, y, town) ? [{ type: 1, properties: { kind: 'locality', kind_detail: 'town', name: 'Pekan Demo' }, geom: pt(town) }] : [];
      tiles.push({ z: Z, x, y, data: encode({ earth, landuse, buildings, pois, places }) });
    }
  return pmtilesOf(tiles, box);
}
