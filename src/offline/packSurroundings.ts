/**
 * The surroundings of a junction (buildings, land use, water, rivers, railways, notable places)
 * read from the map tiles of the offline packs, for the 3D junction view without Overpass.
 *
 * The packs' tiles are Protomaps vector tiles. At zoom 15 (most packs) they hold every OSM
 * building with its height where it is mapped; at zoom 14 (the big countries) buildings are
 * merged into blocks, which still read as built-up streets. What the tiles do not carry (a
 * building's type, the crop of a plantation) is left to the usual defaults, except that a small
 * footprint with no height is taken for a house rather than a block.
 *
 * The features are given in the shape Overpass answers in (OSM tags, lat/lon rings), so the 3D
 * view treats both the same (`surroundScene` in src/junction/surroundings.ts).
 */
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import type { LngLat } from '../geo/geo';
import { AREA_RADIUS, BUILDING_RADIUS, type SurroundData, type SurroundingsProvider } from '../junction/surroundings';

type Tags = Record<string, string>;
type Pt = { x: number; y: number };
type Geom = { lat: number; lon: number }[];

/** One pack tile, decompressed (an empty buffer where the packs have none). */
export type PackTileGetter = (z: number, x: number, y: number, signal?: AbortSignal) => Promise<ArrayBuffer>;

/** The deepest zoom the packs read here go to: 15 holds every building, 14 merged blocks. */
const MAX_READ_ZOOM = 15;
/** A footprint this small (m²) with no height is a house, not a block. */
const HOUSE_AREA = 180;

/** Protomaps land use kinds, as the OSM tags the 3D view knows. */
const LANDUSE: Record<string, Tags> = {
  residential: { landuse: 'residential' },
  commercial: { landuse: 'commercial' },
  retail: { landuse: 'retail' },
  industrial: { landuse: 'industrial' },
  farmland: { landuse: 'farmland' },
  orchard: { landuse: 'orchard' },
  forest: { landuse: 'forest' },
  wood: { natural: 'wood' },
  nature_reserve: { leisure: 'nature_reserve' },
  park: { leisure: 'park' },
  garden: { leisure: 'garden' },
  golf_course: { leisure: 'golf_course' },
  pitch: { leisure: 'pitch' },
  recreation_ground: { leisure: 'park' },
  grass: { landuse: 'grass' },
  meadow: { landuse: 'meadow' },
  cemetery: { landuse: 'cemetery' },
  scrub: { natural: 'scrub' },
  grassland: { natural: 'grassland' },
  wetland: { natural: 'wetland' },
};

/** Point kinds worth a label, as OSM tags (the same set the Overpass query asks for). */
const POI: Record<string, Tags> = {
  fuel: { amenity: 'fuel' },
  charging_station: { amenity: 'charging_station' },
  hospital: { amenity: 'hospital' },
  university: { amenity: 'university' },
  college: { amenity: 'college' },
  school: { amenity: 'school' },
  place_of_worship: { amenity: 'place_of_worship' },
  marketplace: { amenity: 'marketplace' },
  services: { highway: 'services' },
  rest_area: { highway: 'rest_area' },
  mall: { shop: 'mall' },
};
const NAMED_POI: Record<string, Tags> = { attraction: { tourism: 'attraction' }, hotel: { tourism: 'hotel' }, museum: { tourism: 'museum' } };
const PLACES = new Set(['city', 'town', 'suburb', 'village', 'neighbourhood', 'quarter', 'hamlet']);
const RAIL = new Set(['rail', 'light_rail', 'subway', 'monorail', 'narrow_gauge']);
const WATER_LINES: Record<string, string> = { river: 'river', canal: 'canal', stream: 'stream', drain: 'drain', ditch: 'drain' };

/** The tiles at zoom z that cover a box (lon/lat). */
export function tilesOver(box: [number, number, number, number], z: number): [number, number][] {
  const n = 2 ** z;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const out: [number, number][] = [];
  for (let x = tx(box[0]); x <= tx(box[2]); x++) for (let y = ty(box[3]); y <= ty(box[1]); y++) out.push([x, y]);
  return out;
}

/** Signed area of a ring in tile units (positive: an outer ring, as vector tiles wind them). */
function signedArea(r: Pt[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x - r[i].x) * (r[i].y + r[j].y);
  return a / 2;
}

/** The outer rings of a polygon feature (holes dropped: the 3D view fills whole outlines). */
function outerRings(rings: Pt[][]): Pt[][] {
  if (!rings.length) return [];
  const first = Math.sign(signedArea(rings[0])) || 1;
  return rings.filter((r) => r.length >= 3 && Math.sign(signedArea(r)) === first);
}

/**
 * Cut a ring to the tile's own square (Sutherland-Hodgman), so a building or field split across
 * two tiles is drawn once, not twice where the tiles overlap.
 */
function clipRing(ring: Pt[], ext: number): Pt[] {
  let out = ring;
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p.x >= 0, (a, b) => ({ x: 0, y: a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x) })],
    [(p) => p.x <= ext, (a, b) => ({ x: ext, y: a.y + ((b.y - a.y) * (ext - a.x)) / (b.x - a.x) })],
    [(p) => p.y >= 0, (a, b) => ({ x: a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y), y: 0 })],
    [(p) => p.y <= ext, (a, b) => ({ x: a.x + ((b.x - a.x) * (ext - a.y)) / (b.y - a.y), y: ext })],
  ];
  for (const [inside, cut] of edges) {
    if (!out.length) break;
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length];
      const b = src[i];
      if (inside(b)) {
        if (!inside(a)) out.push(cut(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cut(a, b));
    }
  }
  return out;
}

function str(v: unknown): string | undefined {
  return v == null || v === '' ? undefined : String(v);
}

/** Names (name, name:ms, name:ja, ...) of a feature, as OSM tags. */
function names(props: Record<string, unknown>): Tags {
  const t: Tags = {};
  for (const [k, v] of Object.entries(props)) if ((k === 'name' || k.startsWith('name:')) && typeof v === 'string' && v) t[k] = v;
  return t;
}

/** Area of a ring in square metres (a local flat projection around `at`). */
function areaM2(g: Geom, at: LngLat, cosLat: number): number {
  let a = 0;
  for (let i = 0, j = g.length - 1; i < g.length; j = i++) {
    const xi = (g[i].lon - at[0]) * cosLat * 111_320;
    const yi = (g[i].lat - at[1]) * 110_574;
    const xj = (g[j].lon - at[0]) * cosLat * 111_320;
    const yj = (g[j].lat - at[1]) * 110_574;
    a += xj * yi - xi * yj;
  }
  return Math.abs(a) / 2;
}

const truthy = (v: unknown) => v === true || v === 'true' || v === 'yes' || v === 1;

/** A tile read: its features as Overpass-shaped surroundings, kept to what lies near `at`. */
export function surroundFromTile(buf: ArrayBuffer | Uint8Array, z: number, x: number, y: number, at: LngLat, out: SurroundData, ids = { n: 1 }) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!bytes.byteLength) return;
  const vt = new VectorTile(new Pbf(bytes));
  const n = 2 ** z;
  const cosLat = Math.cos((at[1] * Math.PI) / 180);
  /** Metres east and north of `at`. */
  const dist = (lon: number, lat: number) => Math.hypot((lon - at[0]) * cosLat * 111_320, (lat - at[1]) * 110_574);

  const each = (name: string, fn: (f: VectorTileFeature, ext: number, toGeom: (r: Pt[]) => Geom) => void) => {
    const layer = vt.layers[name];
    if (!layer) return;
    const ext = layer.extent;
    const toGeom = (r: Pt[]) =>
      r.map((p) => {
        const lon = ((x + p.x / ext) / n) * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / ext)) / n))) * 180) / Math.PI;
        return { lat, lon };
      });
    for (let i = 0; i < layer.length; i++) fn(layer.feature(i), ext, toGeom);
  };
  /** Closed outlines of a polygon feature, cut to its tile, near enough to matter. */
  const polygons = (f: VectorTileFeature, ext: number, toGeom: (r: Pt[]) => Geom, radius: number): Geom[] => {
    if (f.type !== 3) return [];
    const res: Geom[] = [];
    for (const r of outerRings(f.loadGeometry())) {
      const c = clipRing(r, ext);
      if (c.length < 3) continue;
      const g = toGeom(c);
      // Near if any corner is, or the ring surrounds the junction (a big park or the sea).
      let lo = Infinity;
      let w = Infinity;
      let s = Infinity;
      let e = -Infinity;
      let nn = -Infinity;
      for (const q of g) {
        lo = Math.min(lo, dist(q.lon, q.lat));
        w = Math.min(w, q.lon);
        e = Math.max(e, q.lon);
        s = Math.min(s, q.lat);
        nn = Math.max(nn, q.lat);
      }
      if (lo > radius && !(at[0] >= w && at[0] <= e && at[1] >= s && at[1] <= nn)) continue;
      g.push(g[0]);
      res.push(g);
    }
    return res;
  };
  const lines = (f: VectorTileFeature, toGeom: (r: Pt[]) => Geom): Geom[] =>
    f.type !== 2 ? [] : f.loadGeometry().filter((l) => l.length >= 2).map(toGeom).filter((g) => g.some((q) => dist(q.lon, q.lat) < AREA_RADIUS));

  each('buildings', (f, ext, toGeom) => {
    const p = f.properties as Record<string, unknown>;
    // Building parts double their building (Overpass is asked for buildings only); address points are not buildings.
    if (p.kind !== 'building' && p.kind != null) return;
    for (const g of polygons(f, ext, toGeom, BUILDING_RADIUS + 60)) {
      const tags: Tags = { building: 'yes', ...names(p) };
      const h = Number(p.height);
      if (Number.isFinite(h) && h > 0) tags.height = String(h);
      else if (areaM2(g, at, cosLat) < HOUSE_AREA) tags.building = 'house';
      out.ways.push({ id: ids.n++, tags, geometry: g });
    }
  });
  each('landuse', (f, ext, toGeom) => {
    const tags = LANDUSE[String(f.properties.kind)];
    if (!tags) return;
    for (const g of polygons(f, ext, toGeom, AREA_RADIUS)) out.ways.push({ id: ids.n++, tags: { ...tags }, geometry: g });
  });
  each('water', (f, ext, toGeom) => {
    const p = f.properties as Record<string, unknown>;
    if (f.type === 3) {
      for (const g of polygons(f, ext, toGeom, AREA_RADIUS)) out.ways.push({ id: ids.n++, tags: { natural: 'water' }, geometry: g });
      return;
    }
    const ww = WATER_LINES[String(p.kind_detail ?? '')];
    if (!ww || truthy(p.tunnel) || (str(p.tunnel) && p.tunnel !== 'no')) return;
    for (const g of lines(f, toGeom)) out.ways.push({ id: ids.n++, tags: { waterway: ww }, geometry: g });
  });
  each('roads', (f, _ext, toGeom) => {
    const p = f.properties as Record<string, unknown>;
    if (p.kind !== 'rail') return;
    const detail = str(p.kind_detail) ?? 'rail';
    if (!RAIL.has(detail)) return;
    const tags: Tags = { railway: detail };
    if (truthy(p.is_tunnel)) tags.tunnel = 'yes';
    for (const g of lines(f, toGeom)) out.ways.push({ id: ids.n++, tags, geometry: g });
  });
  const point = (f: VectorTileFeature, toGeom: (r: Pt[]) => Geom) => (f.type === 1 ? toGeom(f.loadGeometry()[0] ?? [])[0] : undefined);
  each('pois', (f, _ext, toGeom) => {
    const p = f.properties as Record<string, unknown>;
    const kind = String(p.kind ?? '');
    const nm = names(p);
    const base = POI[kind] ?? (nm.name ? NAMED_POI[kind] : undefined);
    if (!base) return;
    const q = point(f, toGeom);
    if (!q || dist(q.lon, q.lat) > BUILDING_RADIUS) return;
    out.pois.push({ id: `pack/${ids.n++}`, tags: { ...base, ...nm }, lat: q.lat, lon: q.lon });
  });
  each('places', (f, _ext, toGeom) => {
    const p = f.properties as Record<string, unknown>;
    const place = [str(p.kind_detail), str(p.kind)].find((k) => k && PLACES.has(k));
    if (!place) return;
    const q = point(f, toGeom);
    if (!q || dist(q.lon, q.lat) > AREA_RADIUS) return;
    out.pois.push({ id: `pack/${ids.n++}`, tags: { place, ...names(p) }, lat: q.lat, lon: q.lon });
  });
}

/** Points seen in two tiles (a label at a tile edge) are kept once. */
function dedupePois(pois: SurroundData['pois']): SurroundData['pois'] {
  const seen = new Set<string>();
  return pois.filter((p) => {
    const k = `${p.tags.name ?? ''}|${p.lat.toFixed(5)}|${p.lon.toFixed(5)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The surroundings of a junction from the offline packs' map tiles. */
export class PackSurroundProvider implements SurroundingsProvider {
  constructor(
    private tile: PackTileGetter,
    /** The deepest zoom of the packs that cover a point (null: none does). */
    private zoomAt: (p: LngLat) => number | null,
  ) {}

  covers(p: LngLat): boolean {
    return this.zoomAt(p) != null;
  }

  async fetch(p: LngLat, signal?: AbortSignal): Promise<SurroundData> {
    const out: SurroundData = { ways: [], rels: [], pois: [] };
    const zoom = this.zoomAt(p);
    if (zoom == null) return out;
    const z = Math.min(MAX_READ_ZOOM, zoom);
    const dLat = AREA_RADIUS / 110_574;
    const dLon = AREA_RADIUS / (111_320 * Math.cos((p[1] * Math.PI) / 180));
    const tiles = tilesOver([p[0] - dLon, p[1] - dLat, p[0] + dLon, p[1] + dLat], z);
    const bufs = await Promise.all(tiles.map(([x, y]) => this.tile(z, x, y, signal)));
    const ids = { n: 1 };
    tiles.forEach(([x, y], i) => surroundFromTile(bufs[i], z, x, y, p, out, ids));
    // Nearest buildings first: the 3D view keeps a few thousand.
    const cosLat = Math.cos((p[1] * Math.PI) / 180);
    const d = (g: Geom) => Math.hypot((g[0].lon - p[0]) * cosLat, g[0].lat - p[1]);
    out.ways.sort((a, b) => (a.tags.building ? 0 : 1) - (b.tags.building ? 0 : 1) || (a.tags.building ? d(a.geometry) - d(b.geometry) : 0));
    out.pois = dedupePois(out.pois);
    return out;
  }
}
